# What the xhigh review found

A deep review of the web/desktop work, run after it was already deployed. Every
finding below was verified against the source before anything was changed; all
fifteen were real. This records the ones whose *fix* was a decision rather than
a correction, and the two that were red in CI while every other check was green.

## The coverage job was red and nothing said so

`src/core/chore/` was at 92.5% branch coverage against a 95% gate, so
`npm run test:coverage` exited non-zero — while `format:check`, `typecheck`,
`lint`, the `core` project and the `app` project were all green. `npm run
verify` does not run coverage, so the pipeline that gets run by hand said yes
and the pipeline that runs in CI said no.

The three missing branches were all in `sortChores`: two uncategorised chores
compared against each other (the ordinary case — the existing test used exactly
one null row), the mirror of that comparison, and a title-sort tie.

**Decision: `verify` still does not run coverage.** Coverage takes minutes and
`verify` is the fast loop. The actual fix is that a coverage entry lands in the
same commit as the code it guards, which is already the rule in `jest.config.js`
— this was a gate that existed and a test that was never written.

## A branch no test could distinguish, removed rather than covered

Chasing the last `sortChores` branch turned up `by === 'title' ? 0 :
compareText(a.title, b.title)`. When `by` is `'title'`, `left` and `right` *are*
the titles, so reaching that line means they already compared equal and the
tie-break returns 0 anyway. Mutation testing found it: deleting the special
case left the suite green.

**Decision: delete the branch, do not write a test for it.** A test that cannot
fail is the thing this codebase keeps getting bitten by. Covering an
unobservable branch would have bought the number and none of the guarantee.

## The ink name that rendered as a colour

`member.accent` is an `InkName` — `'blue' | 'pink' | 'ochre' | 'slate'` and so
on. The phone list has always converted it with `inkColor(name, isDark)`. The
desktop table was handed it raw, straight into `borderLeftColor`.

Two of the eight names happen to be CSS colour keywords, so the browser
accepted them and drew the wrong colour: Emily's stripe was `pink` = #FFC0CB, a
pastel nearly indistinguishable from no stripe, instead of the curated #C2185B.
The rest are not colours, so the declaration was dropped. There was no dark
variant at all, which `inks.ts` says is the one thing that cannot be skipped.

It survived review and a test because `ChoresTable.test.tsx`'s fixture passed
**hexes**. The harness was shaped unlike the only real caller, so the stripe
test was green against a value the app never produced.

**Decision: the fixture goes through `inkColor` too**, and the assertion pins
the *shape* (`/^#[0-9a-f]{6}$/`) rather than one hex, so any bare ink name
reaching `borderLeftColor` fails whichever ink it is. A second file,
`ChoresScreenDesktop.test.tsx`, mocks `useIsDesktop` so the screen's own
desktop wiring is tested rather than declared untestable.

## The breakpoint was wrong for the third time

`DESKTOP_MIN = RAIL_WIDTH + CONTENT_MIN` = 240 + 720 = 960. The arithmetic was
right and the terms were wrong: 720 described the width of the *window* beside
the rail, not the width available to the columns. Between the two sit 151pt of
screen padding, row padding, ink stripe and checkbox target. At the breakpoint
the Schedule column came out around 148pt against the ~176 that "Once on
September 23, 2026" needs — so the column the comment named as load-bearing
ellipsised at the breakpoint and for 150pt above it.

**Decision: derive every term, including the chrome, from the real tokens.**
`TABLE_CHROME` is written as `2 * space.lg + 2 * space.md + INK_STRIPE +
MIN_TARGET + 4 * space.md`, with a test asserting exactly that expression, so
raising `space.lg` moves the breakpoint instead of silently squeezing the
columns. `DESKTOP_MIN` is now 1084.

A 1024pt window therefore gets the phone layout. That is the right answer: an
iPad in landscape is a touch device, and the phone layout is better there.

## The guard, one level up

Last round's fix extracted `isDesktop(platform, width)` so the
"this cannot reach the phones" argument was testable. The hook that the app
actually calls still was not — `breakpoints.test.ts` asserted
`expect(Platform.OS).not.toBe('web')`, which states that the hook is untestable
rather than testing it. Reading `height` instead of `width`, or hard-coding
1440, would have kept every test green.

Testing it needed one correction of its own: `jest.spyOn` on the `react-native`
namespace *looks* like it works — a direct call through the namespace returns
the stub — and `breakpoints.ts` still sees the real function, because of how the
preset compiles the named import. That produced a test passing for the wrong
reason, which is worse than no test. The working version mocks the module with
a `Proxy` that passes everything else through.

## Crossing the breakpoint threw away your work

The layout returned a bare `<Stack>` below the breakpoint and
`<View><Sidebar/><Stack/></View>` above it. React reconciles by type and
position, so crossing the breakpoint unmounted the navigator and mounted a fresh
one at the initial route. Dragging a 1200pt window to 900 — or opening devtools,
or going split-screen — discarded a half-typed chore with no warning.

**Decision: the wrapper is always the root on web, and only the rail comes and
goes.** Phones keep the exact tree they have always had (`if (!web) return
stack`), because there is no breakpoint to cross on a phone and nothing to gain
by adding a wrapper there.

That also fixed a second thing. `useNoteBadge()` had been hoisted above the
household guards, where `useUnseenNotes.ts` records in a comment that it must
not run — "a load-bearing invariant two files away with nothing recording it".
A hook cannot be called after an early return, so the badge call moved into
`WebShell`, a child rendered *below* the guards. On iOS that component never
mounts, so the phones no longer subscribe to the notes query to compute a badge
nothing displays.

## A one-way bulk action, and a silent one

Three separate defects in the same bar:

- **`anyArchived` used `some`**, and drove both the label and the argument. One
  already-archived row caught in a selection of nine active ones flipped the
  whole action to Restore: the one got un-archived, the nine were no-opped, and
  the selection cleared. Archived rows are dimmed and carry no badge, so
  catching one is easy. Now `every` — Restore is offered only when everything
  selected is archived.
- **`disabled={busy}` was unreachable.** The selection is cleared in the same
  handler, so `actionable.length` was 0 on the next render and the whole bar
  unmounted before `busy` could be observed. 286 writes take several seconds,
  during which the selection vanished and nothing else changed. The bar now
  stays up reading "Writing 286…" with the controls withdrawn.
- **Deselect-all wiped hidden selections.** The select arm unioned only the
  visible ids; the deselect arm replaced the whole set.

## The batching loop, and the index that was better removed

`useArchiveChores` — a hand-rolled batching loop, a `Promise.allSettled` and an
index-aligned failure pass — had no test anywhere. It exists *because* the loop
of `mutate()` it replaced lost every error but the last, so an untested
replacement is not much of a trade.

It moved to `src/core/lib/batch.ts` (`core/chore` at first, which was where the
extraction happened rather than where it belonged), pure and taking the write
as a callback,
with twelve tests: the non-multiple-of-batch-size tail, concurrency actually
being concurrent, concurrency actually being bounded, every failure reported
rather than the last.

**Decision: remove the index correspondence rather than test it.** Each write
now resolves to its own outcome (`null`, or the title), so `settled[n]` and
`batch[n]` cannot drift. The old shape had no symptom when wrong — the banner
would name chores that were written fine and stay quiet about the ones that
were not, while everything else looked correct. The `catch` also covers a write
that throws synchronously, which `allSettled` over a bare `map` would not.

## Things that could not be done on a laptop at all

Both affordances sat below the desktop early return:

- **A Someday chore could be created and never completed.** It produces no
  occurrences, so Today has nothing to tick, and the editor has no checkbox.
  The tick now lives in the Schedule cell, which is free on an unscheduled
  chore — rather than a fifth column, because a trailing 44pt control plus its
  gap is 56pt off every row at every width, and `DESKTOP_MIN` is derived from
  that chrome.
- **There was no way to add a chore**, on the screen whose entire purpose is
  managing the library. `/chore/new` was reachable only from Today or by typing
  the URL.

## The rail went dark on routines

`OWNS` listed `/note/`, `/chore/` and `/category/` and left out `/routine/`,
which exists and is reachable from Today. The table of test cases left out the
same route, so the test agreed with the bug.

**Decision: the test reads the route files off disk** rather than carrying a
second hand-written list. Two lists that have to match are one list. A new
pushed route with a detail screen now fails until somebody decides which rail
row owns it. (Today owns routines: they live behind a segmented control on it.)

## The widget undo, defeated by the app

`candidates(_:)` goes to the trouble of keeping the held row visible during the
ten-second hold. `widgetSnapshot` sinks finished rows to the end of the list.
Those two are fine separately and wrong together on the flow people actually
use: tap a row on the widget, then open the app. The app drains the tick, writes
the chore, republishes the snapshot with that row sunk, and
`reloadTimelines()` rebuilds while the hold is still running — so the row under
your finger lands in "+2 more", unreachable, which is the whole thing the hold
exists for.

**Decision: when the held row does not fit, it takes the last visible slot.**
It costs ten seconds of one outstanding chore's visibility, which is the right
way round — the outstanding row comes back on its own, and an accidental tick
that cannot be undone is the complaint this started from. The "+N more" count is
unchanged, because it is one row in and one row out.

## Hit areas, again

`tapTargets.test.ts` states plainly what it cannot see: a control sized by
padding alone, or by nothing. Both were in the two newest files — the bulk
Archive and Clear controls wrapped bare `Text` with no padding at roughly 18pt,
the sort headers were 11pt labels at roughly 14, "Show archived" was ~29 and the
rail rows ~31.

**Decision: fix all of them with `minHeight: MIN_TARGET`, and add tests that
read the resolved style off the rendered control**, which is the only way to
check a control the source scan is blind to. A count-based source guard was
tried and discarded: the counts matched by coincidence, which is exactly the
false confidence the existing guard was written to avoid.

## The browser tab had no name

The web export emits `<title></title>`, so every tab and bookmark read as a bare
URL. There was no `+html.tsx`. Added one, with the title, a description and
`theme-color` for both grounds — and `shrink-to-fit=no` *without*
`user-scalable=no`, because this is the build that exists for somebody whose
hands hurt and who may well want the text bigger.

---

# Round two: what the re-review of the fixes found

`docs/decisions` records this separately because the point is the pattern, not
the list. Fifteen fixes produced fifteen new findings, and four of them were
defects the fixes themselves introduced. This is the third time on this project
that a fix for round one has been worse than what it replaced, which is why the
rule is to re-review the fixes rather than the PR.

## The fix that was worse than the bug

Round one replaced "clear the selection on press, so `disabled={busy}` is
unreachable" with an `inFlight` count cleared on a `busy` → **false
transition**. That has its own trap: react-query notifies observers through
`notifyManager`'s `setTimeout(cb, 0)`, so a mutation that resolves before that
macrotask — every write throwing synchronously, which is what an expired
session does — is never observed as pending. The transition never happens, the
count is never cleared, and the bulk bar stays mounted for ever reading
"0 selected" with a live Archive button that calls `onArchive([], true)`.

**The fix is to need no edge at all: hold the selection until the writes
land.** `disabled={busy}` then works as originally written, `inFlight` and its
effect disappear, and a partial failure has somewhere to go — the rows that
succeeded leave `rows` on the refetch and drop out of the selection by
themselves, so what stays selected is exactly what failed, ready to press
again. Before this, the banner named two chores and you had to go and find them
by hand in a table of 286.

## A comment that promised what the code did not do

The Someday tick's cell carries a comment saying it reads *"Done 3 Dec"*. It
read `Done 2026-03-15`, because `doneOn` is a branded `CivilDate` and it was
interpolated raw. The phone row three hundred lines away calls `formatDayShort`
on the same value. So the same fact rendered two ways depending on the width of
the window — and the comment, which is the documentation of record here, was
the thing asserting it did not.

## The guard that reintroduced the failure it guarded against

`writeInBatches` got `Math.max(1, Math.floor(concurrency))` to stop a
concurrency of zero looping for ever. `Math.floor(NaN)` is `NaN`,
`Math.max(1, NaN)` is `NaN`, `slice(0, NaN)` is empty, and `i += NaN` ends the
loop on the first pass — so a `NaN` size writes **nothing** and returns
`{ failed: [] }`: a silent total loss reported as complete success, in the
module whose entire reason for existing is that the previous one lost errors
quietly. `Number.isFinite` first.

The same module also threw the error away — `catch { return item.title }` — so
an expired session read as a wall of 286 chore names with no cause and no
suggestion, and pressing the button again produced the same wall. It now
carries the first error, because when a bulk action fails wholesale it fails
for one reason.

## Three comments the fixes made false

Worth its own section because in a codebase whose comments are the
documentation of record, a confident false statement is what makes the next
pass re-litigate or restore the wrong thing.

- Two files justified their 44pt targets with "an iPad in Safari reports
  `Platform.OS === 'web'` at 1024pt landscape, so it lands squarely in the
  desktop layout" — written *before* the same change set moved `DESKTOP_MIN` to
  1084, which means a 1024pt iPad now gets the phone layout. The targets are
  right; the reason was not.
- `(app)/_layout.tsx` claimed that moving `useNoteBadge` into `WebShell` meant
  "iOS no longer subscribes to the notes query". `(tabs)/_layout.tsx` calls it
  on every platform and always has, because the tab bar needs the same number.
  What moving it fixed was the ordering against the household guards, not the
  subscription.

## Two copies of one number, again

The round-one fix for `SIDEBAR_WIDTH` / `RAIL_WIDTH` introduced
`SCHEDULE_FLEX_SHARE = 2.6 / 10` in `breakpoints.ts` while `ChoresTable` kept
its own `{ flex: 2.6 }`, and `INK_STRIPE = 3` was exported while the component
went on writing `borderLeftWidth: 3`. Rebalancing the columns would have
silently stopped `CONTENT_MIN` guaranteeing the Schedule column its width — the
breakpoint wrong a fourth time, by exactly the mechanism just fixed.

**The column weights now live in `design/breakpoints` and `ChoresTable` imports
them.** Odd-looking, and correct: the breakpoint is *derived* from the share
Schedule gets, so either they live together or the derivation is a lie.

## Things the fixes did not reach

- **`FORM_MAX` was applied to the sign-in screen and nowhere else.** That is
  the screen used twice ever. The chore editor — used every day — went on
  running its single column of labelled fields 1040pt wide, which is the exact
  complaint `FORM_MAX` was introduced for. The eight editor routes now declare
  it.
- **A finished one-time chore rendered identically to an outstanding one** on
  the desktop table, at full opacity with no strike, while the header counts
  excluded it: three finished chores meant a header reading seven over ten
  rows. The phone has a whole section and a comment about this.
- **The Someday tick made its row a third taller than its neighbours**, because
  `TARGET` offsets its 44pt hit area with a negative margin and the new tick
  did not.

## Nested controls nobody could reach

The table row is `accessibilityRole="button"`, and ARIA treats a button's
contents as presentational — so the selection checkbox and the new Someday tick
were announced by nothing. The tick is the only way to complete an unscheduled
chore on a laptop, so being correctly labelled and 44pt was not much use.

**The row is now an unannounced container and the title is the labelled link.**
Clicking anywhere on the row still opens the chore, which is worth having with
a trackpad. That needs `stopPropagation` on the title: React Native's responder
system would have stopped at the inner press, but react-native-web dispatches a
DOM click that bubbles, so without it the title pushed the same screen twice
and left two presses of Back to get out.

## One finding that was already answered

The review flagged the `vercel.json` rewrite destinations — `/chore/[id]`
rather than `/chore/[id].html` — as unverifiable and a 404 risk for every
shared deep link. Fair as a reading of the repo, and already settled in
practice: all four dynamic routes have been curled against the live deployment
on every deploy since, and return 200. `cleanUrls` does apply to rewrite
destinations.

---

# Round three: the fixes for round two

Fifteen more findings. Three were defects introduced by round two's fixes, and
one of those — the Restore path — was a trap worse than the bug it replaced.
This is the pattern the re-review rule exists for, and it has now held on three
consecutive rounds.

## The bulk bar, wrong three different ways

Worth writing down in full, because each fix was a reasonable response to the
previous failure and two of them were worse.

1. **Clear the selection on press.** `disabled={busy}` is unreachable — the bar
   unmounts before `busy` can be observed — so a bulk archive of 286 runs for
   several seconds with no feedback at all.
2. **Keep an `inFlight` count, cleared on a `busy` → false transition.** A
   mutation that resolves before react-query's `notifyManager` macrotask is
   never observed as pending, so the transition never happens and the bar stays
   mounted for ever reading "0 selected" with a live Archive button.
3. **Hold the selection until the writes land.** Breaks on Restore, which
   requires "Show archived" — the restored rows stay in `rows`, stay selected,
   `allArchived` flips to false, and an **Archive** button appears in the exact
   pixel the Restore button occupied. One more click re-archives everything you
   just restored.

**What works is clearing on press and rendering the bar from `busy ||
actionable.length > 0`.** Both are plain props; nothing watches for an edge. If
`busy` is never observed, the bar simply does not appear — a missing spinner
rather than a trap. The retry-after-partial-failure that version 3 was reaching
for is a real want, but not at the price of an action that flips under your
finger.

## A fix that made every row's hit area overlap its neighbour's

Round two gave the Someday tick the same negative margin `TARGET` uses, so the
44pt hit area would not inflate a 38pt row. That is right for one control and
wrong for a row of them: 44 − 38 = **6pt of overlap between every pair of
neighbours**, with the later sibling winning hit testing. Clicking the bottom
few points of a row opened the chore *below* it, and in the Schedule column
ticked the row below off. The title spans four of the row's ten flex units, so
the mis-targeting band was most of the width.

**The row is simply tall enough now** — `paddingVertical: space.md` makes it
46pt — and both negative margins are gone. A hit area that fits inside its row
cannot overlap anything.

## Dead code with a confident comment

Round two added `stopPropagation` to the chore title on the theory that
react-native-web dispatches a bubbling DOM click, so the title would push the
same screen twice. It does not: RNW negotiates the press through the responder
system and stops at the innermost Pressable. The proof was already in the app —
the selection checkbox has been nested the same way since the table was written
and has never navigated — and it was checked against the deployed site, where a
title click adds exactly one history entry.

So the cast was dead code explained by a paragraph asserting something false,
which in a codebase nobody reads the source of is worse than no code at all.
Both are gone, and three tests now pin the behaviour it was guessing about: the
tick ticks without navigating, the checkbox selects without navigating, and the
title opens the chore exactly once.

## A guard with a hole the shape of the thing it guards

Round two's `Number.isFinite(concurrency) ? … : fallback` closed the `NaN`
silent-loss hole and opened it again, because `fallback` was a new parameter
and nothing validated *it*: `writeInBatches(items, write, NaN, 0)` loops for
ever, and `(…, NaN, NaN)` writes nothing and reports success. Nothing in the
repo passed a fourth argument. The parameter is gone and the constant is used
directly.

## The second hand-written list, one round after the first

Round two applied the editor width with eight `<Stack.Screen>` declarations and
a hand-written `EDITOR_ROUTES` — a second copy of something the filesystem
already says, which is precisely the defect the rail's route table had and which
`Sidebar.test.tsx` fixed by reading the directory. It also had two problems of
its own: expo-router hoists declared screens to the front of the route list, so
`chore/new` became the stack's initial route (a reset or `popToTop` would land
on the new-chore form), and the style was keyed off `desktop` rather than `web`,
so it did nothing between 640 and 1083pt — a half-screen browser window, which
is inside the range the bug was about.

**A `FormColumn` component the editor routes opt into replaces all of it.** No
router semantics touched, keyed off `useIsWeb()`, and the list is now the
directory: `FormColumn.test.tsx` reads `src/app/(app)/{chore,note,category,
routine}` and fails for any route file that does not use it.

## Everything else

`columnContentStyle` — introduced to kill three drifting copies — had no test
and a return type cast to `{ backgroundColor: string }`, so deleting `maxWidth`
would have typechecked and uncapped every form. It has a real interface and
three tests. The DONE header segment was fixed with no test. The table's router
mock returned a fresh `jest.fn()` per render, so no test in that file could
observe navigation. `firstError` is first-by-*time*, not by index — the test
asserting `'no: id-0'` passed only because the fixture rejected synchronously,
and was stating a guarantee the code does not make. The Swift `!visible.isEmpty`
guard was an always-true term compiled into the binary; it is an `assert` now.
And two comments corrected in round two survived uncorrected in the test files
beside them.

---

# The thing none of the three rounds found: CI was red the whole time

`npm run verify` returned 0 before every commit on this branch. GitHub's
**Typecheck & lint** job failed on every one of them, and the PR could not be
merged. Nobody looked, including three review rounds — because every round
started from the diff and the local commands, and "is the build green" is not
visible from either.

The cause is a generated file that is git-ignored **by Expo's own
instruction**. `expo-env.d.ts` contains one line:

```
/// <reference types="expo/types" />
```

and `expo/types/react-native-web.d.ts` is what adds `hovered` to
`PressableStateCallbackType` — the hover affordance the side rail and the chore
table are built on. The file exists on every machine that has ever run the app
and on no CI runner, so `tsc` was reading a different set of types in the two
places. Reproducing it locally took one `mv`.

**The reference now lives in `types/expo-web.d.ts`, which is committed**, and a
test asserts it is there, because the failure is invisible from the machine
that causes it.

Two rules out of this, both more general than the bug:

- **A green local `verify` is not a green build.** Check the actual CI run
  before claiming a change is done. Local toolchains differ from clean ones by
  construction, and this project's `.gitignore` guarantees at least one such
  difference.
- **A generated file that is git-ignored is a difference between machines, not
  a convenience.** When something in it is load-bearing for a type check or a
  build, the load-bearing part belongs in a tracked file.
