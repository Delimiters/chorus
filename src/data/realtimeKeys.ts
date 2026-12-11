/**
 * Which queries a realtime event actually invalidates.
 *
 * ## This reverses a deliberate decision, so here is the reasoning
 *
 * `useRealtime` used to invalidate `qk.household(id)` — the whole prefix — for
 * every event on every table, and `queryKeys.ts` said so on purpose:
 * *"a two-person household's entire dataset is a few kilobytes, and surgical
 * patching is where realtime bugs live. Correctness over cleverness."*
 *
 * That argument is about **patching**, which this still does not do. Nothing
 * here writes a row into a cache; every entry names query keys to *refetch*.
 * A wrong entry makes a screen stale until the next foreground, not wrong.
 *
 * What the broad version actually cost: on the Today tab roughly fifteen
 * queries sit under that prefix and are active at once, and `invalidateQueries`
 * refetches every active match. So one tick of one checkbox was fifteen
 * PostgREST round trips — then fifteen more when the realtime echo of your own
 * write arrived 250ms later — and each resolution re-ran the whole projection
 * pipeline on the phone's main thread. Jake: *"It seems like it waits for the
 * server and it makes the whole thing really slow."* A chore completion needs
 * exactly one of those queries.
 *
 * ## The rule for adding an entry
 *
 * Name the queries whose **stored rows** this table supplies. Do not name
 * queries that merely *derive* from it: the occurrence list, the plan, the
 * widget snapshot and the reminder queue are all computed client-side from
 * these caches, so they re-render for free when one of them changes. Adding a
 * derived key here would be the "second scheduler" mistake in cache form.
 *
 * `refetchOnWindowFocus` is the backstop for anything missed: every stale
 * active query refetches when the app comes forward, so the worst a missing
 * entry can do is leave one screen behind until the app is backgrounded and
 * opened again.
 */

import type { QueryKey } from '@tanstack/react-query';

import { qk } from './queryKeys';

/**
 * Every table worth listening to, and what each one feeds.
 *
 * `TABLES` is derived from this object's keys rather than declared beside it,
 * so a table cannot be subscribed with no mapping — which would have been a
 * silent subscription that invalidated nothing at all, strictly worse than not
 * subscribing. The two were separate lists for one draft and that is exactly
 * what happened.
 */
export const REALTIME_KEYS = {
  /**
   * The chore list, and the unwindowed one-time list beside it.
   *
   * Both, because `listOneTimeChores` is a second read of the same table that
   * no window contains — a chore created today with no recurrence is only in
   * that one.
   */
  chores: (id: string) => [qk.chores(id), qk.oneTimeChores(id)],

  chore_flags: (id: string) => [qk.flags(id)],

  plan_entries: (id: string) => [qk.planAll(id)],

  /**
   * What was taken off a plan on purpose. Its own key, because the dismissal
   * mutation must not invalidate the entries it just finished rewriting.
   */
  plan_dismissals: (id: string) => [qk.planDismissalsAll(id)],

  chore_completions: (id: string) => [qk.completionsAll(id)],

  chore_exceptions: (id: string) => [qk.exceptionsAll(id)],

  chore_turns: (id: string) => [qk.turns(id)],

  household_notes: (id: string) => [qk.notes(id)],

  /**
   * Three, and the two beyond `members` are the ones a per-table map is easy
   * to get wrong on.
   *
   * `share_routine` lives on this table, so flipping it changes which of your
   * housemate's routine items RLS will return — the rows change without
   * `routine_items` being touched. And joining a household consumes an invite,
   * so the pending-invite list is settled by an insert here.
   *
   * `routineListAll`, not `routines`: the latter is the prefix over items *and*
   * their completions, so it would refetch a week of ticks because somebody's
   * display name changed. A test caught that, which is the argument for the
   * extra key existing at all.
   */
  household_members: (id: string) => [qk.members(id), qk.routineListAll(id), qk.invites(id)],

  routine_items: (id: string) => [qk.routineListAll(id)],

  routine_completions: (id: string) => [qk.routineCompletionsAll(id)],

  /**
   * Steps and their ticks share one prefix, because the sheet's
   * single-occurrence query and the lists' batched one both hold a tick and
   * leaving either stale would make two views of one step disagree on screen.
   */
  chore_subtasks: (id: string) => [qk.subtasks(id)],
  chore_subtask_ticks: (id: string) => [qk.subtasks(id)],
} as const satisfies Record<string, (householdId: string) => readonly QueryKey[]>;

export type RealtimeTable = keyof typeof REALTIME_KEYS;

/** Every table the household channel subscribes to. */
export const TABLES = Object.keys(REALTIME_KEYS) as readonly RealtimeTable[];

/**
 * The keys to invalidate for a burst of events, de-duplicated.
 *
 * A burst rather than one event, because the channel debounces: completing a
 * chore emits an insert on `chore_completions` and — for a linked routine item
 * — one on `routine_completions` within milliseconds, and both should be one
 * refetch pass.
 *
 * De-duplicated by serialised key so two tables feeding one prefix (steps and
 * their ticks) cost one invalidation rather than two.
 */
export function keysForTables(
  tables: Iterable<RealtimeTable>,
  householdId: string,
): readonly QueryKey[] {
  const seen = new Map<string, QueryKey>();
  for (const table of tables) {
    for (const key of REALTIME_KEYS[table](householdId)) {
      seen.set(JSON.stringify(key), key);
    }
  }
  return [...seen.values()];
}
