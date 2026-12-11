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

---

## What the review found, including that the central rationale was wrong

Seven findings. The first was a blocker of my own making and the third said the
argument this whole design rests on did not hold.

### 1. A committed `node_modules` symlink pointing at itself (HIGH, blocker)

The branch was built in a `git worktree`, and the worktree needed the real
install, so a symlink was made to it — and committed, because **`.gitignore`
had `node_modules/` with a trailing slash, which does not ignore a *symlink* of
that name.** Checking the branch out in the main clone then replaced the real
install with a link pointing at itself: `npm`, `node`, `jest` and `tsc` all
failed with "Too many levels of symbolic links".

Untracked, deleted, reinstalled, and `.gitignore` now carries both spellings
with a note saying why.

### 2. The drain did not wait for the chore queries (HIGH)

The gate covered the household, the roster and the routine day. It did not cover
`useOccurrences`, whose agenda is where the drain looks up a linked item's chore
occurrence — and the routine side is two reads against the chore side's five, so
**the routines routinely resolve first**.

In that window a tick on a linked item found no agenda, passed `chore: null`,
wrote the routine completion, and then *acknowledged the key*. The chore half of
`tick_routine` was lost for good: nothing queued, nothing logged, and the chore
simply not ticked.

The file's own header says the gate exists to prevent exactly this. The tests
could not see it because the harness hard-coded `isLoading: false`.

### 3. `reloadTimelines()` reloaded every widget, so the two-file split saved nothing

The sharpest finding, because it says a dozen comments were justifying a cost
they did not avoid.

`WidgetCenter.shared.reloadAllTimelines()` is what the bridge called — from both
publishes and all four App Intents. So a chore tick *did* ask the routine widget
to redraw a file it had not touched, which is the precise thing the separate
files, the separate hooks and the whole "roughly 40–70 reloads a day" argument
were for. With both widgets placed, the budget went twice as fast.

The bridge now takes a kind: `reloadTimelines(ofKind:)`. The kind strings moved
to `src/core/widget/kinds.ts` — they are a cross-process contract like the
snapshot field names — and `contract.test.ts` pins that the two literals in
TypeScript match the two `StaticConfiguration(kind:)` literals in Swift, and
that nothing anywhere calls `reloadAllTimelines` again. A mismatch there has no
symptom on either side alone: WidgetKit is asked to reload a kind nothing is
registered under, does nothing, and the widget never updates.

### 4. The routine window had no look-back, and replays recorded the wrong day

`useRoutineDay` fetched the viewed week and one forward, which is right for a
screen that pages within a week without refetching. The drain needs history: a
tap made on the last day of a week and replayed after the day rolled over found
no matching occurrence, and an unmatched key is **acknowledged and dropped** —
the tap silently gone, which is the failure the two-call protocol exists to
prevent. The chore drain takes two weeks back for this reason; the hook now
accepts `weeksBack` and the widget passes 2.

Separately, the replay passed `on: today` as `completed_on`. A tap at eleven on
Sunday night replayed on Monday happened on *Sunday*, and recording Monday left
`completed_on` and `due_on` disagreeing about one event — which the stats
screen reads as expected-versus-actual. It now passes `occurrence.dueOn`.

### 5. A comment called an inert flag a privacy guard (LOW)

`showOthers: false` was described here as one of two guards on a housemate's
routine. It is not: it shapes `day.summary`, which this hook never reads, while
`day.occurrences` carries every member's items regardless. The owner filter in
`routineWidgetSnapshot` is the only one. Describing an inert flag as a guard is
how the real one later gets deleted as redundant.

### 6. The error gate was over-strict on flags (LOW)

Folding `isError` into both widget gates was right for the plan and wrong for
the flags, and the asymmetry is the point:

- The **plan** decides *which rows exist*. Publishing without it shows an empty
  day, so an errored plan has to block.
- The **flags** decide only the *order* of rows that exist. Blocking on them
  meant a persistent flag failure froze the widget on a stale day **and** stopped
  `syncCard` running at all, so a Live Activity card raised earlier could never
  be ended.

So flags are waited for but not held hostage: a fresh day in imperfect order
beats yesterday's day in perfect order. `useFlagsUnavailable` is gone again and
`useFlagsLoading` is back, with the reasoning written where the gate is.

### 7. A comment still named the function this PR renamed (LOW)

`visibleRows` → `rowsThatFit` in `RowFit.swift`; the chore widget's copy of the
twin comment was missed.

## Verification, round one of the widget

2,457 tests, `npm run verify` 0, coverage gate 0, `npm run swift:typecheck` OK.

Mutation-tested, each confirmed red when reverted: an unscoped reload in the
bridge (1 test), a wrong kind string in core (1), dropping the chore gate from
the drain (2), recording the completion against today (1).
