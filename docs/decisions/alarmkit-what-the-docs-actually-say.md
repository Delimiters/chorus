# AlarmKit: what Apple's docs actually say

Read 23 December 2026 from Apple's documentation JSON, because
`docs/decisions/nagging-reminders.md` scoped AlarmKit in October from a summary
and **two of its assumptions turn out to be wrong in our favour**. Written down
so the next pass starts from the API rather than re-deriving it.

## How to read these docs at all

`developer.apple.com/documentation/...` renders client-side, so fetching it
returns a page title and nothing else — which is exactly what happened on the
first attempt. The content is behind a JSON endpoint:

```bash
curl -sS https://developer.apple.com/tutorials/data/documentation/alarmkit.json
curl -sS https://developer.apple.com/tutorials/data/documentation/alarmkit/alarmmanager.json
```

Any `documentation/<path>` maps to `tutorials/data/documentation/<path>.json`.
Worth knowing for every Apple API this project touches.

## Availability

**iOS 26.0, iPadOS 26.0, Mac Catalyst 26.0.** Both phones here are on 26.6.

**No Apple-granted entitlement.** The only requirement is a usage description,
which is the unusual part and the reason this is reachable at all:

> If the `NSAlarmKitUsageDescription` key is missing or its value is an empty
> string, apps can't schedule alarms with AlarmKit.

## The two corrections

### 1. A widget extension is required only for *countdowns*

`nagging-reminders.md` says AlarmKit "needs … a widget extension". The guide is
narrower:

> **AlarmKit expects a widget extension if an app supports a countdown
> presentation.** Otherwise, the system may unexpectedly dismiss alarms and fail
> to alert.

Chorus wants "alert at 07:00", which is an alert-only alarm with no countdown —
and `AlarmConfiguration.alarm(schedule:attributes:…)` exists precisely for that
shape, alongside the `init(countdownDuration:…)` and `.timer(duration:…)` forms.
So the extension is not required by our use case, **and we already have one**, so
even the cautious reading costs nothing.

That removes the largest piece of the October estimate.

### 2. A daily routine item is **one** standing alarm, not one per day

```swift
let time = Alarm.Schedule.Relative.Time(hour: hour, minute: minute)
return .relative(.init(
    time: time,
    repeats: weekdays.isEmpty ? .never : .weekly(Array(weekdays))
))
```

`.weekly([Locale.Weekday])` means a daily item is a single alarm repeating across
all seven weekdays — not one scheduled per day, per horizon.

**This sidesteps the notification budget completely.** Every hard decision in
`core/notify/` — the 60-slot cap, `ROUTINE_HORIZON_DAYS`, the three-ladder
ration, `relentless` planning two days instead of three — exists because iOS
holds 64 pending *notifications*. Alarms are a different system with a different
lifecycle, so a timed routine item costs one standing alarm regardless of
horizon.

## The API, as it is actually spelled

```swift
AlarmManager.shared                                   // singleton

// Authorization
func requestAuthorization() async throws -> AlarmManager.AuthorizationState
var authorizationState: AlarmManager.AuthorizationState
var authorizationUpdates: some AsyncSequence<AuthorizationState, Never>

// Scheduling
func schedule<Metadata>(id: Alarm.ID,
                        configuration: AlarmManager.AlarmConfiguration<Metadata>)
    async throws -> Alarm

static func alarm(schedule: Alarm.Schedule?,
                  attributes: AlarmAttributes<Metadata>,
                  stopIntent: (any LiveActivityIntent)?,
                  secondaryIntent: (any LiveActivityIntent)?,
                  sound: AlertConfiguration.AlertSound)
    -> AlarmManager.AlarmConfiguration<Metadata>

// State
var alarms: [Alarm]                                   // currently scheduled
var alarmUpdates: some AsyncSequence<[Alarm], Never>
func cancel(id: Alarm.ID) throws
func stop(id: Alarm.ID) throws
func pause(id: Alarm.ID) throws                       // countdown only
func resume(id: Alarm.ID) throws
func countdown(id: Alarm.ID) throws
```

`Alarm.id` is a `UUID`. Our ids must therefore be **derived deterministically
from the routine item**, or a rescan duplicates every alarm — a UUIDv5-style hash
of the item id, not `UUID()`.

> An `Alarm` that's not included in the `alarmUpdates` asynchronous stream is no
> longer scheduled with AlarmKit.

So `alarms` is the reconcile source of truth, and unlike the notification queue
it **can** be read back — which means the diffing problem that
`core/notify/reconcile.ts` had to solve by remembering what it wrote does not
arise here.

### The alert UI

```swift
let alertContent = AlarmPresentation.Alert(
    title: label,
    stopButton: .stopButton,
    secondaryButton: secondaryButton,
    secondaryButtonBehavior: secondaryButtonBehavior)

let attributes = AlarmAttributes(presentation: AlarmPresentation(alert: alertContent),
                                 metadata: SomeMetadata(),
                                 tintColor: Color.blue)
```

`secondaryButtonBehavior` is `.countdown` (a **Repeat** button that re-triggers
after an interval) or `.custom` (an **Open** button that launches the app).
`.custom` is the one we want: the whole point is that it cannot be dismissed
without opening the app and ticking the item off.

Both buttons accept App Intents via `stopIntent:` and `secondaryIntent:`, which
is how a tick would be written — the same shape as `TickIntent` in the widget.

The tint colour "differentiates them from other apps' alarms", so it should be
the owner's ink.

## What is still unknown

- **Any concurrent-alarm limit.** `AlarmError` is linked from `AlarmManager` but
  `alarmkit/alarmerror.json` returns 404, so the error cases are not readable at
  that path. October's note — "the concurrent-alarm limit is undocumented; one
  shipping app caps at 30 and says how many it dropped" — is still the best
  information we have, and it is hearsay. **Treat it as unknown and cap
  conservatively**, reporting what was dropped rather than silently omitting.
- Whether a fired alarm must not be cancelled, which October's note asserts.
- Behaviour when the app is uninstalled or the authorization is revoked.

## What this means for the shape of the work

Nine of the twenty-nine items in the routine this was measured against carry a
specific time; twenty name only a part of the day. An alarm suits a moment, not
a two-hour window, so:

- **Timed items only.** `Alarm.Schedule.Relative.Time` takes an hour and a
  minute; there is nothing to give it for "sometime this morning".
- **One standing alarm per timed item**, keyed deterministically, reconciled
  against `alarms`.
- **It is its own setting**, not a notch on the insistence dial — asked for that
  way, and right: an alarm is a different kind of thing from a reminder, and
  somebody may well want every reminder the dial offers and no alarms at all.
