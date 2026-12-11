# A widget for your routine

Jake, on build 85: *"Can we make an iOS widget for routines?"* — and, a moment
later, *"Both of these I'm talking about are on the phone"*.

A routine is the part of this app you touch most and at the worst moments for
unlocking a phone: stretching, meds, the thing before bed. The chore widget
already proved the shape works; this is the same shape over the other list.

## Two widgets, not one widget with a switch

A second `StaticConfiguration` in the same extension, so either or both can be
placed. WidgetKit routes a placed widget to its configuration by `kind`, which
is why `contract.test.ts` now asserts the two `kind` strings differ: sharing one
would leave whichever the bundle resolved second rendering the other's content,
with nothing logged.

**Separate snapshot files in the same App Group.** `routine-snapshot.json` beside
`plan-snapshot.json`, and this is the operative decision rather than a tidy one.
`WidgetCenter.reloadAllTimelines()` is the only reload the bridge has, and iOS
budgets roughly 40–70 reloads a day across *all* of an app's widgets. One file
holding both projections would mean every chore tick rewrote the routine's bytes
— so the publish fingerprint would differ, so a reload would be spent redrawing
a widget whose content had not moved. Spending the budget on no-ops is how a
widget ends up stale all evening, which is a complaint this project has already
had.

**Separate tick queues, and that one is about correctness.** The app replays a
chore tick through `useToggleCompletion` and a routine tick through
`useToggleRoutine` — which may also complete a linked chore in the same
transaction. A shared queue would make the app decide what each key named by
looking it up in a list that may not have loaded yet, and that is precisely how
the chore drain's first version threw away every tick made before the app was
opened. Four distinct `UserDefaults` keys, asserted distinct by a test, because
a routine key landing in `pendingTicks` is replayed against chore occurrences,
matches nothing, and is **acknowledged as archived**: the tap is discarded
silently.

The contract test guards that from both ends — the literals are distinct, *and*
each intent file reaches only for its own `TapQueue` / `TapHold` instance.
`RoutineTickIntent` was written from `TickIntent`, so a surviving
`TapQueue.plan` in it is the single most likely mistake in this whole feature.

## Three ways the snapshot differs from the chore one

**The ink is on the snapshot, not the rows.** A chore can belong to either
person or to nobody, so its colour travels per row. A routine item has exactly
one owner by construction — this is *your* routine — so one pair of hexes
describes the file. It is drawn once, as a dot beside the word ROUTINE in the
header, which is also the app's own rule: ink never appears alone.

**Each row carries its bucket as a finished label.** "Morning", not `"morning"`.
Swift cannot call `describeBucket`, and a `Record<TimeBucket, String>`
reimplemented in the extension is the drift `docs/POSTMORTEM-SWIFT.md` is about.
The label is shown trailing, in the space the row's `Spacer` was already
holding, so it costs no row height and no layout arithmetic — and it is dropped
on `.systemSmall`, where the title has about thirteen characters to work with
and context loses to legibility.

**There is no ink stripe and no flag precedence**, because a routine has no
rotation, no assignment and no flags. The ordering is the day's own: bucket
order, then the order inside a bucket that the *screen* uses.

That last part reuses the comparator rather than the result.
`agenda.ts` now exports `compareRoutineOrder`, and
`core/widget/routineSnapshot.ts` sorts the projector's own output with it. It
deliberately does **not** read `bucketSections`' output, which would be deriving
one view from another — the `useOccurrences.ts:152` mistake, where a derived
view was computed from another derived view and the rule it implemented went
inert in the running app while type-checking perfectly.

## What the widget shows

`ROUTINE · 3 of 7`, then what is **left**, in day order, as many rows as
actually fit.

Finished rows are not shown. Jake, about the chore widget: *"once you check
something it just stays on there indefinitely rather than being eventually
replaced by another task"* — and the first answer to that, sinking them to the
bottom, only replaced them once there was enough outstanding work to push them
off. A routine is longer than a day's chores and gets ticked in bursts, so on a
three-row widget that would be most of the face, most of the morning. The header
still says "3 of 7", so nothing about the day is hidden.

The exception is the row under your finger, for ten seconds. `TapHold` holds it
in place and `getTimeline` returns **two** entries — one now with the hold, one
at the moment it expires without — so the row steps aside with no reload spent,
because WidgetKit pre-renders future entries.

**The undo is there from the first version.** The chore widget shipped without
it, on the reasoning that a filled box which does nothing is a lie. True, and it
left an accidental tick with no way back except tapping at it again, which hit
the rows either side. Emily, on build 79: *"on the widget it's too easy to
accidentally check a row, and then when she tried to uncheck that one she was
accidentally checking other things"*. A routine is tapped more often than a
chore list, so the same mistake would be made more often.

Three states, three different sentences, because they are three different
things:

| | |
|---|---|
| no file | "Open Chorus / to set up your routine here" |
| empty day | "Nothing in your routine today." |
| all ticked | "Routine done." |

Collapsing the first into the second is the bug that made the chore widget say
"Nothing left today." on every cold start — a confident lie. `load()` returns
nil rather than an empty snapshot for exactly that reason.

## What is shared rather than copied

Three pieces, each extracted because a second copy would have been a second
chance at a bug it already had:

- **`RowFit.swift`** — `rowsThatFit(in:total:)`, the arithmetic that replaced
  `family == .systemLarge ? 7 : 3`. It had two separate off-by-one bugs while it
  lived inside the chore widget.
- **`TapQueues.swift`** — `TapHold` and `TapQueue`, one type each with two named
  instances. The enqueue logic withdraws a key from the opposite queue, so a tap
  and an untap between launches leave the later intention rather than one of
  each; that is load-bearing and tested, and worth having once.
- **`core/routines/link.ts`** — `linkedChoreTarget`, lifted out of
  `RoutinesView` because the drain needs the same answer. It has already been
  wrong once: it read from the *outstanding* lists rather than everything due,
  so your tick removed the occurrence from the list the un-tick then searched —
  the un-tick passed no chore to the RPC and the chore stayed completed with
  nothing on screen saying so. A chore on a floating schedule never ticked in
  either direction.

The linked chore is looked up **at replay time**, not carried in the queue. The
widget queued an occurrence key for the routine item and nothing else; which
chore occurrence that implies is a question only the engine can answer, on the
day the replay happens, which may not be the day of the tap.

## Privacy

A shared routine is readable in the app. It has no business on your home screen,
which is a file on disk the system renders without asking anybody anything.

Two guards, deliberately: `useRoutineWidgetSync` passes `showOthers: false`, and
`routineWidgetSnapshot` filters by owner regardless. The projection test's
fixture is a housemate's item that is *otherwise identical and sorts first* —
a fixture containing only your own items would pass against an implementation
with no owner filter at all, which is the vacuous-flagship shape AGENTS.md
describes.

Their progress is not in your count either, for the same reason the screen's
count excludes it.

## Verification

2,441 tests across `core` and `app`, `npm run verify` 0, coverage gate 0.

Mutation-tested, each confirmed to go red when reverted:

| reverted | tests that fail |
|---|---|
| the readiness gate in the sync hook | 4 |
| acknowledging before the write lands | 2 |
| un-ticks before ticks | 1 |
| the publish fingerprint | 1 |
| the routine queue reusing the chore keys | 2 |
| both widgets sharing one `kind` | 1 |
| the routine snapshot reusing `plan-snapshot.json` | 2 |
| `RoutineWidget()` missing from the bundle | 1 |
| a renamed field in the row shape | 1 |

There is **no Swift test harness in this repo**, so everything about the
extension's *behaviour* is pinned by `contract.test.ts` reading the source. That
is weak and it is the available mechanism: the failure mode on the other side of
that file is `try? JSONDecoder().decode(…)` returning nil, after which the
widget shows its "never been told" state for ever with nothing logged in either
process.

What did not exist at all, and now does, is a check that the Swift **compiles**:

```bash
npm run swift:typecheck   # seconds
```

`scripts/swift-typecheck.sh` runs `swiftc -typecheck` over `targets/plan/*.swift`
against the iOS SDK at the extension's own deployment target. Before this, the
only thing that could catch a Swift mistake was a full `xcodebuild` — a
prebuild, a pod install and about twenty minutes — so in practice they were
found by building a release. It will not catch anything about the Xcode project,
the profiles or the asset catalogue (`Color("$paper")` is a runtime lookup), but
it catches every syntax and type error in the files, which is the class of
mistake that actually happens when a second widget is written from the first.

Not wired into CI: it needs the iOS SDK, so it needs a macOS runner, and this
project's CI is Linux.

### The gate the review of #165 found, applied to both widgets

The reminder sync's readiness gate tested `isLoading` on its projections, and
**`useQuery` sets that false once a query fails** — leaving `data` undefined and
the projection `[]`. So a transient 5xx reached exactly the believed-empty state
the gate existed to prevent.

Both widget syncs had the identical gate and the identical hole. A failed read
published `totalCount: 0`, which the chore widget renders as "Nothing left
today." and the routine one as "Nothing in your routine today." — a confident
lie either way, and the routine widget's drain would then see every queued key
as unknown and **acknowledge the taps away**.

The project already had the right concept for this, written down with its own
reasoning: `usePlanUnavailable`, *"whether the plan is unknown rather than
empty"*. The chore widget was using `usePlanLoading` instead. So:

- `useWidgetSync` now reads `usePlanUnavailable`, a new `useFlagsUnavailable`,
  and `useOccurrences`' `error`.
- `useRoutineWidgetSync` requires `day.error === null`.

**An empty result, an unloaded query and a failed one are three different
things**, and only the first is worth publishing.

Two of those three tests were vacuous when first written, and both are worth
recording because the shape recurs:

- `await waitFor(() => expect(result.current).toBe(true))` passes on the very
  first render, while the query is *loading* — where every implementation
  returns true. The mutation test stayed green. They now wait on the query's own
  status reaching `'error'` before asserting.
- The widget suites mock these hooks wholesale, so deleting the `isError` term
  from either left the entire `app` project green. That was checked, not
  assumed, which is why `usePlan.test.tsx` and `useFlags.test.tsx` now test them
  directly.

The layout and the tap targets can only be checked on the phone.
