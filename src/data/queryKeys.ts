/**
 * Query keys, in one place so invalidation is auditable.
 *
 * Keys nest by household, which means a single broad invalidation —
 * `invalidateQueries({ queryKey: qk.household(id) })` — refreshes everything
 * scoped to that household. Item CRUD still uses it, where the blast radius is
 * genuinely wide and a save-button pause is expected.
 *
 * **The ticks and the realtime handler do not.** About fifteen queries under
 * that prefix are active at once on the Today tab and `invalidateQueries`
 * refetches every active match, so one checkbox was thirty round trips.
 * `src/data/realtimeKeys.ts` maps each table to the keys it feeds; a mutation
 * invalidates the keys holding rows it wrote. Add a key here and that file's
 * test will require you to classify it. See docs/ARCHITECTURE.md.
 *
 * **There is deliberately no `occurrences` key.** Occurrences are not server
 * state; there is nothing to fetch. `useOccurrences` composes the chores,
 * completions and exceptions queries and runs the pure projector over them. The
 * consequence worth having: editing a chore re-renders the whole agenda with no
 * network round trip.
 */

import type { CivilDate } from '@/core/civil/types';

export const qk = {
  all: ['chorus'] as const,

  /** The signed-in user's own profile. */
  me: () => [...qk.all, 'me'] as const,
  /** Every household the user belongs to. */
  myHouseholds: () => [...qk.all, 'my-households'] as const,

  /**
   * The prefix everything about one household hangs from.
   *
   * **Not a query key.** The household *row* is `householdRow` below, one
   * segment deeper, so that a realtime event on `households` can refresh the
   * settings without invalidating every chore, completion and note under the
   * same prefix. It was the query key, which made the two indistinguishable.
   */
  household: (householdId: string) => [...qk.all, 'household', householdId] as const,

  /**
   * The household row itself: name, time zone, day break, week start, auto-plan.
   *
   * Small and read by nearly every screen — `useToday` is derived from the time
   * zone and the day break, so this value decides which civil date everything
   * else buckets into. Worth its own key for exactly that reason: it has to be
   * refreshable on its own.
   */
  householdRow: (householdId: string) => [...qk.household(householdId), 'row'] as const,

  members: (householdId: string) => [...qk.household(householdId), 'members'] as const,
  categories: (householdId: string) => [...qk.household(householdId), 'categories'] as const,

  /**
   * Routines nest under the household key like everything else, even though
   * most rows in them are private to one person — RLS decides what arrives, not
   * the key.
   *
   * They are reached by `routine_items` and `routine_completions` in
   * `realtimeKeys.ts`, and by `household_members`, because `share_routine` is a
   * column on that table: flipping it changes which of your housemate's items
   * come back without `routine_items` being written at all.
   */
  /** Every subtask in the household; the screens filter by chore themselves. */
  flags: (householdId: string) => [...qk.household(householdId), 'flags'] as const,
  plan: (householdId: string, from: string, to: string) =>
    [...qk.household(householdId), 'plan', from, to] as const,
  planAll: (householdId: string) => [...qk.household(householdId), 'plan'] as const,
  /**
   * What has been taken off a plan on purpose.
   *
   * Its own key rather than folded into `plan`, because the two are written by
   * different mutations and a removal must not invalidate the entries it just
   * finished rewriting.
   */
  /** Every dismissals query, whatever its window. For invalidation by prefix. */
  planDismissalsAll: (householdId: string) =>
    [...qk.household(householdId), 'plan-dismissals'] as const,
  planDismissals: (householdId: string, from: string, to: string) =>
    [...qk.planDismissalsAll(householdId), from, to] as const,
  subtasks: (householdId: string) => [...qk.household(householdId), 'subtasks'] as const,
  /**
   * Every "ticks for these occurrences" query, whatever list it was keyed by.
   *
   * The optimistic tick cannot know which lists are on screen, so it patches
   * them by prefix rather than by exact key.
   */
  subtaskTicksForAll: (householdId: string) =>
    [...qk.household(householdId), 'subtasks', 'ticks-for'] as const,
  /** Ticks for everything on screen, sorted so the key is stable. */
  subtaskTicksFor: (householdId: string, occurrenceKeys: readonly string[]) =>
    [...qk.subtasks(householdId), 'ticks-for', [...occurrenceKeys].sort()] as const,
  routines: (householdId: string) => [...qk.household(householdId), 'routines'] as const,
  /**
   * Every routine-item list, whatever it is filtered by.
   *
   * Distinct from `qk.routines`, which is the prefix over items *and* their
   * completions — invalidating that to refresh the item list drags the
   * completions with it, which is how a membership change ended up refetching
   * a week of ticks.
   */
  routineListAll: (householdId: string) => [...qk.routines(householdId), 'list'] as const,
  routineList: (householdId: string, filters: Record<string, unknown>) =>
    [...qk.routineListAll(householdId), filters] as const,
  routineCompletionsAll: (householdId: string) =>
    [...qk.routines(householdId), 'completions'] as const,
  /** Windows are quantised to whole weeks, so paging a day does not refetch. */
  routineCompletions: (householdId: string, from: CivilDate, to: CivilDate) =>
    [...qk.routineCompletionsAll(householdId), from, to] as const,
  invites: (householdId: string) => [...qk.household(householdId), 'invites'] as const,
  chores: (householdId: string) => [...qk.household(householdId), 'chores'] as const,
  chore: (householdId: string, choreId: string) => [...qk.chores(householdId), choreId] as const,
  /** Chores filtered client-side — archived, and any other list variants. */
  choreList: (householdId: string, filters: Record<string, unknown>) =>
    [...qk.chores(householdId), 'list', filters] as const,
  /**
   * One-time chores, fetched without a date bound because no window contains
   * them. See `listOneTimeChores`.
   */
  oneTimeChores: (householdId: string) => [...qk.household(householdId), 'one-time'] as const,
  completionsForChores: (householdId: string, choreIds: readonly string[]) =>
    [...qk.completionsAll(householdId), 'for-chores', [...choreIds].sort()] as const,
  exceptionsForChores: (householdId: string, choreIds: readonly string[]) =>
    [...qk.exceptionsAll(householdId), 'for-chores', [...choreIds].sort()] as const,

  /**
   * Every completions query, whatever its window.
   *
   * Exists so an optimistic patch can target completions **and nothing else**.
   * Patching the whole `household` prefix instead was a real bug: `members` is
   * also an array under that prefix, so an `Array.isArray` guard let a
   * completion row be appended to the member list, and the House tab then read
   * `displayName` off it and threw mid-render.
   */
  completionsAll: (householdId: string) => [...qk.household(householdId), 'completions'] as const,
  /**
   * Windows are quantized to whole weeks by the caller, so the key does not
   * churn on every render and trigger a refetch storm.
   */
  completions: (householdId: string, from: CivilDate, to: CivilDate) =>
    [...qk.completionsAll(householdId), from, to] as const,

  exceptionsAll: (householdId: string) => [...qk.household(householdId), 'exceptions'] as const,
  /**
   * Turn overrides, unbounded by date.
   *
   * One row per occurrence somebody has taken, which a household accumulates
   * at the rate it taps a button — not at the rate chores recur. A windowed
   * key would need `due_on` on the table, duplicating what the occurrence key
   * already encodes.
   */
  turns: (householdId: string) => [...qk.household(householdId), 'turns'] as const,

  /** The shared note board. One list, newest edit first. */
  notes: (householdId: string) => [...qk.household(householdId), 'notes'] as const,

  exceptions: (householdId: string, from: CivilDate, to: CivilDate) =>
    [...qk.exceptionsAll(householdId), from, to] as const,
} as const;
