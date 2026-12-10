# The laptop is a different tool

> "Yeah we need to make the website more powerful."

The web build shipped as the phone app rendered in a browser. It worked, and
it was not *easier* — a 390pt layout stretched across 1440pt, with a chore's
title at the far left and its category and age at the far right.

## What the numbers said

The screenshot taken to prove the web build worked is also what set the scope.
Today showed **"2 of 32"** and "Emily has 40 of 45 left". Opening the chore
library showed the real figure: **286 chores**, 77 of them active.

That is not a layout problem. A phone list is fine for ten chores, and 286 is
why managing them hurts — hands aside. Widening the cards would have done
nothing about it.

So the three things a pointer and a keyboard allow and a thumb does not:

1. **Search.** Finding one chore is typing, not scrolling. Word-wise, so
   "kitchen clean" finds "Clean Kitchen" — people type the distinctive word
   first, and a plain substring match reports "no such chore", which is a lie
   about the data rather than about the typing. It searches category and
   assignee too, so "kitchen" also finds "Clean oven", which is filed under
   Kitchen.
2. **Sortable columns.** "What is uncategorised" and "what is Emily's" become
   one click rather than a read-through of 286 rows.
3. **Selecting many and acting once.** Archiving six old chores is one action
   rather than six trips through a detail screen.

Deliberately *not* fuzzy matching. At household scale an edit-distance match
surfaces three things you did not mean for every one you did.

## How the phones are kept safe

Jake, earlier: *"I'm also kind of afraid of having you possibly break things
trying to improve them."* Fair, and the base rate in this project supports it.

Everything desktop is behind `useIsDesktop()`, which is
`Platform.OS === 'web' && width >= 900`. On both phones that is constant
false, so iOS cannot reach the rail, the table, or the content column — and
the branches they guard are `if` statements a reader can check in a line,
rather than a parallel `.web.tsx` tree that would drift.

The width half is not redundant with the platform half: a browser window
dragged narrow should become the phone layout, because at that width the phone
layout is the better one. The question is how much room there is, not what
hardware is underneath.

**Bulk archive issues one mutation per chore** rather than a new bulk endpoint.
`useArchiveChore` is the path the phones have used since Phase 3 — it
invalidates the right queries, respects RLS, and is covered. A bulk RPC would
be a second way to do the same write, and the two would drift. Six round trips
for six chores is cheap against that, and it is still one action for the
person.

## The rail that disappeared

First attempt made the rail the tab bar itself, via React Navigation's
`tabBarPosition: 'left'`. Tidy — it changed nothing about routing.

It was also wrong, and only on the screen that matters most. Chores, the
chart, Categories, Stats and Settings are pushed routes *outside* the tab
group, so opening one covered the tab navigator and took the rail with it.
Clicking "All chores" made the navigation vanish.

The rail lives above the `Stack` now and reads the path for its active state.
A navigation element that disappears when you navigate is not a navigation
element.

## Two things the tests caught that review would have had to

**A sort that marched the blanks to the top.** Nulls were ordered by returning
`1`, then multiplied by the sort direction along with everything else — so
reversing the sort moved every uncategorised chore to the front, pushing the
rows being read off the screen. The test asserts *both* directions, which is
the only reason it failed.

**A spread that was silently overwritten.** `...(desktop ? { tabBarStyle: …` was
placed *before* the literal `tabBarStyle`, so it did nothing and the bottom bar
would have stayed visible under the rail. Not an error — just a no-op.

And one the mutation pass caught: the select-all test pressed Archive and
checked it received one id, which passed even when select-all grabbed every
row, because the bulk action intersects with the visible set anyway. It was
testing the intersection twice and reporting it as select-all coverage.
Clearing the search afterwards is what tells the two apart.

## The rule worth keeping

**A bulk action only ever touches rows that are on screen.** Selection is kept
by id so it survives sorting and searching — which means a chore selected
before you typed is still selected after, while no longer being visible.
Acting on it would archive something the person cannot see and did not
reconsider. So the action intersects the selection with what is visible, and a
test asserts exactly that.

## Still to come

Bulk *recategorise* and *reassign* — the same selection, more verbs. Inline
editing, so changing a title does not need a screen. Keyboard navigation,
which is the specific thing that spares the hands and the reason a laptop was
the right answer over an iPad.
