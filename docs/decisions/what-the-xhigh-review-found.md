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

It moved to `src/core/chore/batch.ts`, pure and taking the write as a callback,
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
