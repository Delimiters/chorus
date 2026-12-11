# A tick that does not wait for the server

Jake, on build 85:

> "can we make it so the checking of a chore is smoother. It seems like it waits
> for the server and it makes the whole thing really slow. I think we should
> optimistically assume it went through on the server and let the UI happen nice
> and snappy and then just undo it and show some sort of error message if we fail
> to save to the server"

> "Both of these I'm talking about are on the phone but the second might apply to
> the website as well"

That last line turned out to be the useful hint. Three separate things were slow
and only two of them exist on the website.

## 1. The routine tick had no optimistic path at all

`useToggleCompletion` — the chore checkbox — has patched the cache in `onMutate`
since Phase 4. `useToggleRoutine` was written much later for the routines
feature and simply never got one: `onSuccess: invalidate`, nothing else. So
ticking a routine item sat unticked for a round trip to Supabase **and then** for
a refetch of every active query in the household before the box filled.

This is exactly what Jake described, and it is the plainest of the three. Fixed
by giving it the patch its twin already had, plus the one thing its twin does not
need:

**The linked chore's completion is patched too, and un-ticking is asymmetric.**
`tick_routine` inserts the chore completion `on conflict do nothing`, so ticking
something Emily already did is a no-op rather than an error. `untick_routine`
deletes it **only** `where completed_by = auth.uid()` — undoing her tick from
Jake's private routine screen, with no indication he did it, is the wrong
default. The optimistic patch has to carry the same condition, or the row
vanishes from the agenda, the RPC leaves it alone, and the next refetch brings it
back: a chore that un-ticks itself and then changes its mind.

Rollback and the error message were already most of the way there — `RoutinesView`
renders `toggle.error` — and now there is a cache snapshot to roll back to.

## 2. One tick refetched the whole household. Twice.

`onSettled` was `invalidateQueries({ queryKey: qk.household(householdId) })`, and
the realtime channel did the same thing for every event on every table.

About **fifteen** queries sit under that prefix and are active at once on the
Today tab — chores, one-time chores, two completion queries, two exception
queries, turns, flags, plan, dismissals, subtasks, subtask ticks, members, notes,
routines. `invalidateQueries` refetches every active match. So:

- tap the checkbox
- the mutation settles → **15 PostgREST round trips**
- your own write echoes back off the realtime channel 250ms later → **15 more**

and each one of those thirty resolutions re-runs the whole projection pipeline on
the phone's main thread. Nothing was ever *wrong*. It was just slow, which is the
kind of defect a test suite built around correctness does not notice.

A completion writes **one row in one table**. Everything else the tick changes on
screen — the agenda, the plan, the widget snapshot, the reminder queue — is
computed from that cache and re-renders for free.

### This reverses a written-down decision

`queryKeys.ts` said the broad invalidation was deliberate: *"a two-person
household's entire dataset is a few kilobytes, and surgical patching is where
realtime bugs live. Correctness over cleverness."*

That argument is about **patching**, and nothing here patches. `src/data/realtimeKeys.ts`
names query keys to *refetch*. A wrong entry makes a screen stale until the next
foreground; it cannot make it wrong. `refetchOnWindowFocus` is the backstop.

What it cost: two new ways to be wrong, both guarded.

- **A table with no mapping** would be a subscription that invalidates nothing —
  strictly worse than not subscribing. `TABLES` is now *derived* from the map's
  keys, so this is structurally impossible rather than tested. The two were
  separate lists for one draft and that is exactly what happened.
- **A query key nobody classified.** `realtimeKeys.test.ts` enumerates `qk` at
  runtime and requires every factory to be either covered by some table or listed
  in `NOT_REALTIME` with a reason. Adding a key fails the test until somebody
  decides. A hand-written list is precisely what would not have contained the one
  nobody thought about.

The test caught a real over-reach while being written: `household_members` mapped
to `qk.routines`, which is the prefix over routine items **and** their
completions — so changing a display name refetched a week of ticks. That is why
`qk.routineListAll` now exists.

The whole-household invalidation survives in exactly two places, where it is the
honest answer: coming back to the app, and re-joining a channel that dropped.
Realtime replays nothing that happened while the socket was down, so "anything
may have changed" is literally true there.

## 3. Every tick rewrote the entire notification queue

The phone-only one, and the biggest single stall.

`localTransport.reconcile` was blunt on purpose, and `notifications.ts` said so:
*"cancel everything, schedule the plan. Diffing pending notifications against a
plan is a page of code whose failure mode is a reminder that fires for something
already done, and the whole queue is at most sixty entries."*

The argument held right up to the point where somebody ticked a chore. Every tick
changes the plan — the completed chore's ladder leaves it — so every tick was one
`cancelAllScheduledNotificationsAsync()` followed by up to sixty
`scheduleNotificationAsync` calls, **each awaited in sequence**. On a phone that
is several hundred milliseconds to a second of unbroken bridge traffic on the JS
thread, starting 750ms after the tap and lasting longer than the tap felt like it
should have.

Ticking one chore needs **one cancellation and no writes**.

### Why it diffs against the last plan, not against the OS

The obvious version asks iOS what is pending and compares. That is the version
whose failure mode the old comment describes, and the reason is specific: on iOS
a date trigger comes back through `expo-notifications` reshaped as a *calendar*
trigger with date components, not as the `Date` it went in as. So the comparison
is against a reshaped value, "unchanged" becomes a judgement call, and a wrong
judgement leaves a reminder queued for something already done.

So nothing reads the queue. `useReminders` remembers the plan it last wrote and
`core/notify/reconcile.ts` — pure, `Date`-free, sixteen tests — says what
changed. That is an exact comparison of two values this codebase produced.

The cost is that the record can drift from the queue, and the answer to that is
`null` for "I do not know what is out there", which produces a full rewrite:

- every cold start, so drift is bounded to one app session
- any write that was **overtaken part-way through**, which is why
  `apply` returns a boolean. The old code recorded its fingerprint regardless;
  on a cancel-and-rewrite that cost one stale skip, but against a diff it would
  mean never repairing a half-written queue.

A reminder whose *content* changed is scheduled and **not** cancelled first:
writing under an existing identifier replaces it, so cancelling would be a second
native call and a window in which the reminder does not exist.

## What is now true per tick

| | before | after |
|---|---|---|
| chore tick, cache patched | immediately | immediately |
| routine tick, cache patched | after the round trip **and** a 15-query refetch | immediately |
| queries refetched by the mutation | ~15 | 1 (2 for a linked routine tick) |
| queries refetched by the realtime echo | ~15 | 1 |
| notification calls | 1 clear + up to 60 writes | ~1 cancellation |

## Verification

`npm run verify` 0, coverage gate 0, 2,365 tests across `core` and `app`, the app
project run three times for flakes.

Mutation-tested, each one confirmed to go red when reverted:

- remove `onMutate` from `useToggleRoutine` → six tests
- restore the household-wide `onSettled` on either tick → five tests
- drop the `completedBy === userId` term from the linked-chore patch → one test,
  the housemate one
- drop `body` from the reminder comparison key → one test
- make `clearFirst` always true → three
- cancel nothing → five

Two tests in this change were written and then fixed because they were wrong
rather than because the code was:

- `expect(result.current.isPending).toBe(true)` passed alone and failed under the
  full suite. `notifyManager` schedules observer notifications with
  `setTimeout(cb, 0)`, so a mutation can be inspected through a rendered hook
  before React has been told it started — the flake this project has a standing
  rule about. The assertions now read a deferred this file controls.
- `household_members → qk.routines` over-reached, as above.

## Not changed

**Item CRUD still invalidates broadly.** Creating, editing and archiving a chore
or a routine item are save-button actions where a pause is expected and the blast
radius is genuinely wide. Reordering a routine was narrowed, because a drag
releases as fast as a finger lifts.

**`SETTLE_MS` stays at 750.** With the diff in place the reconcile is cheap
enough that the debounce is no longer load-bearing for cost, only for
coalescing a burst of taps.

---

## Round two: what the review of this change found

Six findings, all real, all verified against the code before acting. Three of
them were introduced *by* the fixes above, which is the fourth time in this
project's history that a fix round has needed its own review.

### 1. A cold start wiped the entire notification queue (HIGH)

The worst defect of the three "improvements", and it was created by the diff.

On mount the occurrence queries have not resolved, so the plan is `[]`. The
record of what is queued is `null` for "unknown". `reminderDelta(null, [])`
correctly asks for the whole queue to be **cleared and nothing written back** —
which is right for a person with no reminders and a catastrophe for one who has
simply not finished loading. Launch the app offline, or swipe it away a second
after opening it, and every pending reminder was gone with nothing to restore it
until a launch that actually loaded.

The blunt reconcile it replaced was immune **by accident**: `written` started as
the empty string, and so did the fingerprint of an empty plan, so the effect
returned early and never touched the OS.

Fixed with the same readiness gate `useWidgetSync` already carries, for the same
reason: *an empty result and an unloaded query are indistinguishable unless you
ask*. `useReminders` had no test file at all, which is how this shipped; it has
eleven now.

### 2. The documented repair for a half-applied delta could never run

`apply` returns false when a newer settle overtook it mid-loop, and
`written.current = applied ? plan : null` was meant to put the record back to
"unknown". It sat **after** `if (mine !== generation.current) return;` — and
`apply` only ever returns false *because* the generation moved, so the early
return always won. The record then claimed a reminder was queued that had already
been cancelled, the next delta was computed from that baseline, and the reminder
was never rescheduled for the rest of the session.

The fix is blunter than a return value: **while a write is in flight, the
queue's contents are unknown.** The record is cleared before the first native
call and restored only when the whole delta landed, which is correct under every
interleaving — an overtaking run reads `null` and rewrites. It also fixes a
second thing the reviewer spotted: the delta used to be computed during render
and applied 750ms later, by which time the baseline could have moved.

**The first two attempts to test this were vacuous**, and both are worth
recording:

- A second `render` instead of `rerender`. A fresh mount gets a fresh ref, which
  is `null`, so a remount asks for a rewrite whether the bug is present or not.
- A mock `apply` that simply *returned* false. That models a run reporting itself
  abandoned with nothing having overtaken it — a state in which the buggy and
  fixed code behave identically. The mutation test stayed green twice before the
  harness held the write open so a newer settle could genuinely overtake it.

### 3. A completion changes two tables, not one

`chore_completions_clear_flags` is an `after insert` trigger that deletes every
flag on the completed chore. So "a completion writes exactly one row in one
table" — the sentence justifying the narrowing — was false, and the `!!` stayed
on the row until the flag's own DELETE echoed back over realtime. In a file that
already carries the bug report for realtime going quiet.

Both ticks now invalidate `qk.flags` as well, **on the complete side only**: the
trigger is `after insert`, and un-ticking deliberately does not bring a cleared
flag back.

The rule this produced, now written on both call sites: **the blast radius is
decided by which tables changed, not by how little the mutation sent.**

### 4. The household row was left refreshed by nothing

`public.households` has been published to realtime since the first migration and
was subscribed by **nobody**. So a day-break, time-zone or week-start change
reached the other phone only when some *other* table's event happened to trigger
the whole-household invalidation. Narrowing that took the accident away and left
nothing in its place — and the time zone and day break decide which civil date
every chore and routine buckets into.

Two things had to change to map it:

- `qk.household(id)` was both the prefix over everything *and* the key the
  household row was stored at, so mapping the table to it would have restored
  the broad invalidation under a new name. The row is now `qk.householdRow(id)`,
  one segment deeper.
- The channel applied `household_id=eq.…` to every table. `households` has
  `id`. A Postgres filter naming a column the table does not have matches
  nothing and reports nothing, so `column` is now **required** on every entry in
  the map rather than defaulted.

### 5. Three docstrings still asserted the removed behaviour

`useRealtime.ts`, and two places in `queryKeys.ts`, still said the handler
invalidates the whole household key for every change. `realtimeKeys.ts` was
careful to record why that was reversed; leaving the old confident sentences in
place is how the next pass talks itself back into the old shape. This project has
a whole file about that failure.

### 6. The tick side could leave two completions for one occurrence

`tick_routine` inserts `on conflict (chore_id, occurrence_key) do nothing` —
uniqueness on the **occurrence**, not the person. When Emily had already
completed the linked chore the RPC wrote nothing, but the patch filtered out
only rows where `completedBy === userId`, kept hers, and appended one attributed
to Jake. Two rows for one occurrence until the refetch landed: briefly credited
to the wrong person, and double-counted by anything counting completions — which
is exactly what the stats screen's actual-versus-expected is.

Now the complete side is faithful to the RPC: already done by anybody means the
RPC writes nothing, so neither does the patch. The un-tick side keeps the
`completed_by` condition it already had.

## Verification, round two

`npm run verify` 0, coverage gate 0, 1,314 app tests and the full core suite.

Each fix mutation-tested and confirmed red when reverted:

| reverted | tests that fail |
|---|---|
| the readiness gate | 3 |
| the clear-before-write discipline | 1 (after two vacuous attempts) |
| the flag invalidation | 1 |
| the `households` mapping | 4 |
| the `on conflict` fidelity | 1 |

---

## Round three: what the review of the fixes found

Three findings. Two were introduced by round two's fixes, which is the pattern
this project now expects rather than hopes against.

### 1. A rewrite that lands in the past was skipped and never withdrawn (MEDIUM)

The sharpest one, and it is specific to the incremental path.

`reminderDelta` puts a reminder whose *content* changed under the same id into
`schedule` and deliberately **not** into `cancel`, because writing under an
existing identifier replaces it. The transport then drops any write whose time
has already passed, which is right on its own terms — scheduling it would fire
immediately, which reads as a bug.

Together: nothing replaces the queued notification and nothing withdraws it.

Concretely. Reminders are at 19:00, so today's are in the queue. At 15:00 the
person moves their reminder time to 09:00. A single-time chore's identifier is
its occurrence key, independent of the hour, so this is **one id whose content
moved** — the delta asks for a rewrite at 09:00 today, the rewrite is past and
is skipped, and the 19:00 notification they had just moved away from goes off
that evening anyway. `useReminders` then records the plan as written.

The blunt cancel-and-rewrite transport could not have this failure: the queue
was empty before its loop ran. Fixed by withdrawing the id instead of silently
skipping it — on the `clearFirst` path the queue is already empty, so the cancel
is a harmless no-op.

### 2. The readiness gate covered loading but not failure (MEDIUM)

Round two's fix for the cold-start wipe. `ready` tested `isLoading` on both
projections — and **TanStack sets `isLoading` false once a query fails**,
leaving `data` undefined and the projection `[]`. Which is exactly the
believed-empty plan the gate was added to prevent, arriving by a different door.

Reachable on any flaky connection: the household row loads, one of the five
reads behind `useOccurrences` returns a 5xx after `retry: 2`, `isLoading` goes
false, `ready` flips true, `reminderDelta(null, [])` asks for a clear, and the
whole queue goes — repaired only by a later focus or reconnect refetch.

`ready` now also requires both `error`s to be null. **An empty result, an
unloaded query and a failed one are three different things**, and the first
version of the gate only distinguished two of them.

### 3. A test was named for a mapping it did not check (LOW)

`it('refreshes members, and the routine list that depends on sharing')` asserted
`['members']`. The routine list was never seeded in the harness and was not in
the roster the assertion read, so the `household_members → qk.routineListAll`
entry — the one the write-up above calls the easiest to get wrong — was not
exercised, and the test would have passed with it deleted.

A test that documents the shape of a guarantee without checking it is worse than
no test, because it buys false confidence. AGENTS.md says so in those words.

## Verification, round three

Each fix mutation-tested and confirmed red when reverted: skipping a past
rewrite without withdrawing it (1 test), dropping the error terms from the gate
(2), dropping `routineListAll` from the membership mapping (2).

## Where the review was right to find nothing

Recorded because it is the useful half of a review that comes back mostly clean,
and because each of these is a thing a later pass might re-derive:

- Every table in the old subscription list survives in `REALTIME_KEYS`, all
  fourteen are in the `supabase_realtime` publication, and the refactor left
  `qk.planDismissals` and `qk.routineList` byte-identical — so no cache was
  orphaned under a changed key.
- `qk.household(id)` is never read as data anywhere, so moving the household row
  down to `qk.householdRow` breaks no caller, and the broad prefix invalidation
  that item CRUD still uses continues to cover it.
- The narrowed `onSettled` sets are complete against the schema: the only
  triggers on a completion write are the flag clear (covered, and correctly only
  on the complete side), the name snapshot and the notify trigger. Nothing
  writes `plan_entries`, `chore_turns` or subtask ticks on a tick.
- `reminderDelta`'s comparison key covers every field the OS is told, and the
  chore, routine and bucket reminder id namespaces cannot collide.
