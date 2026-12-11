/**
 * Routine reads and writes, and the day the screen is showing.
 *
 * The same composition as `useOccurrences`: fetch the stored things — items and
 * completions — and run the pure projector over them in a `useMemo`. There is
 * deliberately no query key for occurrences, because occurrences are not server
 * state and there is nothing to fetch.
 *
 * The one thing worth copying carefully from that file: **both derived values
 * come from the projector's output, never one from the other.** Deriving the
 * sections from an already-transformed list is how the chore agenda's collapse
 * rule ended up inert in the running app while its unit tests passed.
 */

import { safeDayStart } from '@/core/civil/daybreak';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import type { CivilDate, DateWindow } from '@/core/civil/types';
import { bucketSections, type DaySummary } from '@/core/routines/agenda';
import {
  projectRoutineOccurrences,
  type RoutineCompletionInput,
  type RoutineOccurrence,
} from '@/core/routines/project';
import type { CompletionInput } from '@/core/occurrence/types';
import { useActiveHouseholdId, useUserId } from '@/stores/sessionStore';
import {
  archiveRoutineItem,
  completeRoutine,
  createRoutineItem,
  deleteRoutineItem,
  listRoutineCompletions,
  listRoutineItems,
  setShareRoutine,
  uncompleteRoutine,
  reorderRoutineItems,
  updateRoutineItem,
  type LinkedChoreTick,
  type RoutineDraft,
  type RoutineItem,
  type RoutineListResult,
} from '../api/routines';
import { qk } from '../queryKeys';
import { useHousehold } from './useHousehold';
import { quantiseWindow } from './useOccurrences';
import { useToday } from '../today';

const EMPTY: readonly RoutineItem[] = [];

export function useRoutineItems(options: { includeArchived?: boolean } = {}) {
  const householdId = useActiveHouseholdId();
  const includeArchived = options.includeArchived ?? false;

  return useQuery({
    queryKey: qk.routineList(householdId ?? '__none__', { archived: includeArchived }),
    queryFn:
      householdId === null ? skipToken : () => listRoutineItems(householdId, { includeArchived }),
  });
}

/**
 * One routine item, read from whichever list already has it.
 *
 * `isPending` is returned rather than inferred from `item === undefined`,
 * because the two states differ: an item that has not loaded deserves a
 * spinner, and one that has loaded and is absent — deleted, archived, or never
 * yours — deserves to be said out loud instead of spinning for ever.
 */
export function useRoutineItem(itemId: string | null): {
  item: RoutineItem | undefined;
  isPending: boolean;
} {
  const list = useRoutineItems({ includeArchived: true });
  if (itemId === null) return { item: undefined, isPending: false };
  return { item: list.data?.items.find((i) => i.id === itemId), isPending: list.isPending };
}

function useInvalidateHousehold() {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();
  return useCallback(async () => {
    if (householdId === null) return;
    await queryClient.invalidateQueries({ queryKey: qk.household(householdId) });
  }, [householdId, queryClient]);
}

export interface RoutineDay {
  readonly summary: DaySummary;
  /** Every occurrence in the window, for anything that needs more than one day. */
  readonly occurrences: readonly RoutineOccurrence[];
  readonly isLoading: boolean;
  readonly error: Error | null;
  readonly unreadable: readonly string[];
}

/**
 * The routine for one day.
 *
 * The *window* is a whole quantised week around that day, not the day itself —
 * so paging back and forth within a week costs no refetch and the query key
 * does not churn. The projector is given the window; `bucketSections` narrows
 * to the day.
 */
export function useRoutineDay(
  on: CivilDate,
  options: {
    readonly showOthers: boolean;
    /**
     * Whole weeks of history to fetch as well as the viewed week.
     *
     * Zero for a screen, which only renders one day and pages within a week
     * without refetching. The home-screen widget needs more: it replays taps
     * made before the app was last opened, and a tap made on the last day of a
     * week and replayed after the day rolled over would find no matching
     * occurrence — at which point the drain acknowledges the key and the tap is
     * gone. The chore drain takes two weeks back for the same reason.
     */
    readonly weeksBack?: number;
  },
): RoutineDay {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const household = useHousehold();
  const weekStartsOn = (household.data?.weekStartsOn ?? 0) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  // The household's today, from its own time zone — the same one the chore
  // screens use, so a routine and a chore never disagree about what day it is.
  const today = useToday(
    household.data?.timeZone ?? 'UTC',
    safeDayStart(household.data?.dayStartsAtHour),
  );

  const weeksBack = options.weeksBack ?? 0;
  const window: DateWindow = useMemo(
    () => quantiseWindow(on, weekStartsOn, weeksBack, 1),
    [on, weekStartsOn, weeksBack],
  );

  const items = useRoutineItems();
  const completions = useQuery({
    queryKey: qk.routineCompletions(householdId ?? '__none__', window.start, window.end),
    queryFn:
      householdId === null
        ? skipToken
        : () => listRoutineCompletions(householdId, window.start, window.end),
  });

  const occurrences = useMemo(
    () =>
      projectRoutineOccurrences(
        {
          items: items.data?.items ?? [],
          completions: completions.data ?? [],
          // The real today, not `on`. Status is what makes a past day worth
          // looking at: with the viewed day here, yesterday's un-done items
          // read as still-due and nothing is ever missed.
          today,
        },
        { weekStartsOn },
        window,
      ),
    [items.data, completions.data, today, weekStartsOn, window],
  );

  // From `occurrences`, not from anything already derived from it.
  const summary = useMemo(
    () => bucketSections(occurrences, userId ?? '', { showOthers: options.showOthers, on }),
    [occurrences, userId, options.showOthers, on],
  );

  return {
    summary,
    occurrences,
    isLoading: items.isPending || completions.isPending,
    error: (items.error as Error | null) ?? (completions.error as Error | null),
    unreadable: items.data?.unreadable ?? [],
  };
}

/** The items you own, for the reminder planner and the management list. */
export function useMyRoutineItems(): readonly RoutineItem[] {
  const userId = useUserId();
  const list = useRoutineItems();
  return useMemo(
    () => (list.data?.items ?? EMPTY).filter((i) => i.ownerId === userId),
    [list.data, userId],
  );
}

export function useCreateRoutineItem() {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const invalidate = useInvalidateHousehold();

  return useMutation({
    mutationFn: (draft: RoutineDraft) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      return createRoutineItem(householdId, userId, draft);
    },
    onSuccess: invalidate,
  });
}

export function useUpdateRoutineItem() {
  const invalidate = useInvalidateHousehold();
  return useMutation({
    mutationFn: ({ itemId, draft }: { itemId: string; draft: RoutineDraft }) =>
      updateRoutineItem(itemId, draft),
    onSuccess: invalidate,
  });
}

export function useArchiveRoutineItem() {
  const invalidate = useInvalidateHousehold();
  return useMutation({
    mutationFn: ({ itemId, archived }: { itemId: string; archived: boolean }) =>
      archiveRoutineItem(itemId, archived),
    onSuccess: invalidate,
  });
}

export function useDeleteRoutineItem() {
  const invalidate = useInvalidateHousehold();
  return useMutation({
    mutationFn: ({ itemId }: { itemId: string }) => deleteRoutineItem(itemId),
    onSuccess: invalidate,
  });
}

/**
 * Drag-to-reorder, written for the whole bucket at once.
 *
 * Optimistic, and it has to be. The list renders from the query cache, so
 * without this the dropped row re-rendered in its old place the instant the
 * gesture ended, then moved again when the refetch landed — the item visibly
 * jumping back and forth before settling. The cache is patched to the new
 * order first, so the row simply stays where it was put.
 *
 * Every routine list query is patched, archived or not: the same item appears
 * in both, and leaving one stale would make the editor disagree with the
 * screen you dragged on.
 */
export function useReorderRoutine() {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ orderedIds }: { orderedIds: readonly string[] }) =>
      reorderRoutineItems(orderedIds),

    onMutate: async ({ orderedIds }) => {
      if (householdId === null) return;
      const prefix = qk.routines(householdId);
      // Cancel first, or a refetch already in flight lands after the patch and
      // puts the old order straight back.
      await queryClient.cancelQueries({ queryKey: prefix });
      const snapshot = queryClient.getQueriesData({ queryKey: prefix });

      const rank = new Map(orderedIds.map((id, index) => [id, index]));
      queryClient.setQueriesData<RoutineListResult>({ queryKey: prefix }, (existing) => {
        if (existing === undefined || !Array.isArray(existing.items)) return existing;
        return {
          ...existing,
          items: existing.items.map((item) =>
            rank.has(item.id) ? { ...item, position: rank.get(item.id) as number } : item,
          ),
        };
      });

      return { snapshot };
    },

    onError: (_error, _input, context) => {
      for (const [key, data] of context?.snapshot ?? []) queryClient.setQueryData(key, data);
    },

    /*
     * The routines prefix, which is the one this patched — not the whole
     * household. A drag releases as fast as a finger lifts, and refetching
     * every active query under the household on each release is what made
     * reordering feel like it was asking permission.
     */
    onSettled: () => {
      if (householdId === null) return;
      void queryClient.invalidateQueries({ queryKey: qk.routines(householdId) });
    },
  });
}

export function useSetShareRoutine() {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const invalidate = useInvalidateHousehold();

  return useMutation({
    mutationFn: ({ shared }: { shared: boolean }) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      return setShareRoutine(householdId, userId, shared);
    },
    onSuccess: invalidate,
  });
}

/**
 * Ticking a routine item on or off, and the linked chore with it.
 *
 * The caller supplies the linked chore's occurrence, because it is the caller
 * that knows what is due today — the RPC is a two-row transaction and
 * deliberately does not expand recurrence, which would be a second
 * implementation of the engine.
 *
 * When nothing of that chore is due today, `chore` is null and the tick is a
 * routine tick alone. That is the right answer rather than a missing feature: a
 * completion invented for a day the chore was never due would distort the
 * expected-versus-actual figure the stats screen is built on.
 */
interface ToggleRoutineInput {
  readonly occurrence: RoutineOccurrence;
  readonly complete: boolean;
  readonly on: CivilDate;
  readonly chore?: LinkedChoreTick | null;
}

export function useToggleRoutine() {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ occurrence, complete, on, chore }: ToggleRoutineInput) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      if (complete) {
        await completeRoutine({
          routineItemId: occurrence.itemId,
          occurrenceKey: occurrence.occurrenceKey,
          dueOn: occurrence.dueOn,
          completedOn: on,
          chore: chore ?? null,
        });
      } else {
        await uncompleteRoutine({
          routineItemId: occurrence.itemId,
          occurrenceKey: occurrence.occurrenceKey,
          chore: chore ?? null,
        });
      }
    },

    /**
     * The box fills now, not when the server says so.
     *
     * This mutation had **no optimistic path at all** — `onSuccess: invalidate`
     * and nothing else — so a routine tick sat unticked for a round trip to
     * Supabase and then for a refetch of every active query under the household
     * prefix. Jake: *"It seems like it waits for the server and it makes the
     * whole thing really slow."* The chore checkbox had been optimistic since
     * Phase 4; its twin was written later and the patch was simply never added.
     *
     * Safe for the same reason the chore one is: `unique (routine_item_id,
     * occurrence_key)` makes the write idempotent, so a replay, a double tap
     * and a retry all land on one row.
     */
    onMutate: async ({ occurrence, complete, on, chore }) => {
      if (householdId === null || userId === null) return;

      const routinePrefix = qk.routineCompletionsAll(householdId);
      const chorePrefix = qk.completionsAll(householdId);

      /*
       * Cancel first, or a refetch already in flight resolves after the patch
       * and puts the server's older answer back — which looks exactly like the
       * tick being rejected.
       */
      await queryClient.cancelQueries({ queryKey: routinePrefix });
      if (chore != null) await queryClient.cancelQueries({ queryKey: chorePrefix });

      const snapshot = [
        ...queryClient.getQueriesData({ queryKey: routinePrefix }),
        ...(chore == null ? [] : queryClient.getQueriesData({ queryKey: chorePrefix })),
      ];

      queryClient.setQueriesData<readonly RoutineCompletionInput[]>(
        { queryKey: routinePrefix },
        (existing) => {
          if (!Array.isArray(existing)) return existing;
          const without = existing.filter(
            (row) =>
              !(
                row.routineItemId === occurrence.itemId &&
                row.occurrenceKey === occurrence.occurrenceKey
              ),
          );
          if (!complete) return without;
          return [
            ...without,
            {
              routineItemId: occurrence.itemId,
              occurrenceKey: occurrence.occurrenceKey,
              // The day the write will use, so the optimistic drawing and the
              // settled one agree.
              completedOn: on,
            },
          ];
        },
      );

      /**
       * The linked chore, patched the same way — with one asymmetry.
       *
       * `tick_routine` inserts the chore completion `on conflict do nothing`,
       * so ticking something your housemate already did is a no-op rather than
       * an error. `untick_routine` deletes it **only** `where completed_by =
       * auth.uid()`, deliberately: undoing their tick from your private routine
       * screen, with no indication you did it, is the wrong default.
       *
       * So the un-tick patch has to carry the same condition. Without it the
       * row vanished from the agenda the moment you un-ticked your routine
       * item, the RPC left it alone, and the next refetch brought it back —
       * a chore that un-ticked itself and then changed its mind.
       */
      if (chore != null) {
        queryClient.setQueriesData<readonly CompletionInput[]>(
          { queryKey: chorePrefix },
          (existing) => {
            if (!Array.isArray(existing)) return existing;

            if (!complete) {
              // Only yours, per the `completed_by` condition above.
              return existing.filter(
                (row) => !(row.occurrenceKey === chore.occurrenceKey && row.completedBy === userId),
              );
            }

            /*
             * Already done by *anybody* means the RPC writes nothing, so
             * neither does this.
             *
             * `on conflict (chore_id, occurrence_key) do nothing` is a
             * uniqueness on the occurrence, not on the person — so appending a
             * row attributed to you beside your housemate's left two
             * completions for one occurrence until the refetch landed. The row
             * was briefly credited to the wrong person, and anything counting
             * completions double-counted it: the stats screen's
             * actual-versus-expected is exactly that count.
             */
            if (existing.some((row) => row.occurrenceKey === chore.occurrenceKey)) return existing;

            return [
              ...existing,
              {
                choreId: chore.choreId,
                occurrenceKey: chore.occurrenceKey,
                completedOn: on,
                completedBy: userId,
              },
            ];
          },
        );
      }

      return { snapshot };
    },

    onError: (_error, _input, context) => {
      for (const [key, data] of context?.snapshot ?? []) queryClient.setQueryData(key, data);
    },

    /**
     * The completion prefixes, and the flags a chore completion clears.
     *
     * Not awaited and not the household prefix — see the same note on
     * `useToggleCompletion`. The chore keys only when a chore was actually
     * ticked: a routine item with no link due today writes one row in one
     * table.
     *
     * `qk.flags` because `chore_completions_clear_flags` is an `after insert`
     * trigger that deletes every flag on the completed chore. The server
     * changes a second table without being asked, so the client has to know
     * about it; without this the "!!" sits on the row until the flag's own
     * DELETE arrives over realtime.
     */
    onSettled: (_data, _error, { chore, complete }) => {
      if (householdId === null) return;
      void queryClient.invalidateQueries({ queryKey: qk.routineCompletionsAll(householdId) });
      if (chore != null) {
        void queryClient.invalidateQueries({ queryKey: qk.completionsAll(householdId) });
        // Only on completing: the trigger is `after insert`, and un-ticking
        // does not bring a cleared flag back.
        if (complete) void queryClient.invalidateQueries({ queryKey: qk.flags(householdId) });
      }
    },
  });
}
