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
