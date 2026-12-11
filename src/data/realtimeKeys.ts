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
   * The household row: name, time zone, day break, week start, auto-plan.
   *
   * **Filtered on `id`, not `household_id`**, because this is the one
   * subscribed table that *is* the household rather than belonging to one. The
   * loop used to apply `household_id=eq.…` to everything, which is why `column`
   * is required on every entry below rather than defaulting: a filter naming a
   * column the table does not have is a subscription that matches nothing, and
   * it reports nothing.
   *
   * It was published to realtime from the first migration and subscribed by
   * nobody, so a day-break change reached the other phone only when some
   * *other* table's event happened to trigger the whole-household
   * invalidation. `qk.householdRow` exists so this can be refreshed on its own
   * now that the invalidation is precise.
   */
  households: { column: 'id', keys: (id: string) => [qk.householdRow(id)] },

  /**
   * The chore list, and the unwindowed one-time list beside it.
   *
   * Both, because `listOneTimeChores` is a second read of the same table that
   * no window contains — a chore created today with no recurrence is only in
   * that one.
   */
  chores: { column: 'household_id', keys: (id: string) => [qk.chores(id), qk.oneTimeChores(id)] },

  chore_flags: { column: 'household_id', keys: (id: string) => [qk.flags(id)] },

  plan_entries: { column: 'household_id', keys: (id: string) => [qk.planAll(id)] },

  /**
   * What was taken off a plan on purpose. Its own key, because the dismissal
   * mutation must not invalidate the entries it just finished rewriting.
   */
  plan_dismissals: { column: 'household_id', keys: (id: string) => [qk.planDismissalsAll(id)] },

  chore_completions: { column: 'household_id', keys: (id: string) => [qk.completionsAll(id)] },

  chore_exceptions: { column: 'household_id', keys: (id: string) => [qk.exceptionsAll(id)] },

  chore_turns: { column: 'household_id', keys: (id: string) => [qk.turns(id)] },

  household_notes: { column: 'household_id', keys: (id: string) => [qk.notes(id)] },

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
  household_members: {
    column: 'household_id',
    keys: (id: string) => [qk.members(id), qk.routineListAll(id), qk.invites(id)],
  },

  routine_items: { column: 'household_id', keys: (id: string) => [qk.routineListAll(id)] },

  routine_completions: {
    column: 'household_id',
    keys: (id: string) => [qk.routineCompletionsAll(id)],
  },

  /**
   * Steps and their ticks share one prefix, because the sheet's
   * single-occurrence query and the lists' batched one both hold a tick and
   * leaving either stale would make two views of one step disagree on screen.
   */
  chore_subtasks: { column: 'household_id', keys: (id: string) => [qk.subtasks(id)] },
  chore_subtask_ticks: { column: 'household_id', keys: (id: string) => [qk.subtasks(id)] },
} as const satisfies Record<
  string,
  { readonly column: string; readonly keys: (householdId: string) => readonly QueryKey[] }
>;

export type RealtimeTable = keyof typeof REALTIME_KEYS;

/** Every table the household channel subscribes to. */
export const TABLES = Object.keys(REALTIME_KEYS) as readonly RealtimeTable[];

/**
 * Which column scopes a table's events to this household.
 *
 * `household_id` for everything that belongs to a household, `id` for the
 * household itself. Declared per entry rather than defaulted because the
 * default was silently wrong for the one table that differs, and a Postgres
 * filter naming an absent column matches nothing and says nothing.
 */
export function filterFor(table: RealtimeTable, householdId: string): string {
  return `${REALTIME_KEYS[table].column}=eq.${householdId}`;
}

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
    for (const key of REALTIME_KEYS[table].keys(householdId)) {
      seen.set(JSON.stringify(key), key);
    }
  }
  return [...seen.values()];
}
