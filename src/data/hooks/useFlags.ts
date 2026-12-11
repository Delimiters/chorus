/**
 * Flags, and toggling one.
 *
 * The engine decides what "live" means (see `core/chore/flag.ts`); this layer
 * fetches every row and hands them over. Toggling is optimistic, because the
 * whole value of a flag is that raising one costs nothing — a marker that
 * waits on a round trip before appearing is a marker you stop reaching for.
 */

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { liveFlagsByChore, toggleFlag } from '@/core/chore/flag';
import type { CivilDate } from '@/core/civil/types';
import { listFlags, lowerFlag, raiseFlag, type ChoreFlagRow } from '../api/flags';
import { qk } from '../queryKeys';
import { useActiveHouseholdId, useUserId } from '@/stores/sessionStore';

const EMPTY: readonly ChoreFlagRow[] = [];

export function useFlags(): readonly ChoreFlagRow[] {
  const householdId = useActiveHouseholdId();
  const query = useQuery({
    queryKey: qk.flags(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listFlags(householdId),
  });
  return query.data ?? EMPTY;
}

/**
 * Whether the flags are unknown rather than absent.
 *
 * `useFlags` returns `EMPTY` while loading, for a failed fetch and for a
 * household with nothing flagged alike — fine for rendering a row, and wrong
 * for anything that makes a *decision*. The lock-screen card chooses which
 * chore to name partly by flag, so an unresolved query would make it name the
 * wrong one and then correct itself a tick later.
 *
 * A second `useQuery` on the same key rather than a new fetch: TanStack shares
 * the cache entry, so this is the same subscription read a different way. Same
 * shape as `usePlanLoading`.
 */
export function useFlagsLoading(): boolean {
  const householdId = useActiveHouseholdId();
  const query = useQuery({
    queryKey: qk.flags(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listFlags(householdId),
  });
  return query.isLoading;
}

/**
 * Whether the flags are unknown rather than absent.
 *
 * Same distinction as `usePlanUnavailable`, and the same reason to have it:
 * `useQuery` sets `isLoading` false once a query *fails*, leaving `data`
 * undefined — so `useFlagsLoading` reports "loaded" for a failed fetch and the
 * flag set reads as empty. Anything that makes a *claim* out of that is
 * claiming nothing is flagged because it never managed to ask.
 *
 * The widget is the caller that matters: the flagged-first ordering is the
 * whole reason it looks at flags, and publishing an unflagged ordering on a
 * failed read would reorder somebody's home screen silently.
 */
export function useFlagsUnavailable(): boolean {
  const householdId = useActiveHouseholdId();
  const query = useQuery({
    queryKey: qk.flags(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listFlags(householdId),
  });
  return query.isLoading || query.isError;
}

/** Everyone's flags, by chore — so a row can show that *somebody* cares. */
export function useFlagsByChore(): ReadonlyMap<string, readonly string[]> {
  const flags = useFlags();
  return useMemo(() => liveFlagsByChore(flags), [flags]);
}

/**
 * Toggling, with the decision made *before* anything is written.
 *
 * The first version read the cache inside `mutationFn` to work out whether to
 * raise or lower. That is wrong in a way that is invisible to types and to the
 * UI: TanStack runs `onMutate` first, so by the time `mutationFn` looks, the
 * cache already holds the optimistic *result* — and re-deriving from it yields
 * the opposite instruction. Every flag therefore wrote its own inverse:
 * flagging deleted, unflagging inserted, and the row flashed on and reverted as
 * soon as the invalidate landed.
 *
 * So the decision is taken once, from the cache as it stands before the
 * mutation starts, and carried through as an argument. `mutationFn` no longer
 * reads any state at all, which is the property that makes it correct rather
 * than merely fixed.
 */
export function useToggleFlag(on: CivilDate) {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async ({ choreId, next }: { choreId: string; next: CivilDate | null }) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      if (next === null) await lowerFlag(choreId);
      else await raiseFlag({ householdId, choreId, userId, flaggedOn: next });
    },

    onMutate: async ({ choreId, next }) => {
      if (householdId === null || userId === null) return;
      const key = qk.flags(householdId);
      await queryClient.cancelQueries({ queryKey: key });
      const snapshot = queryClient.getQueryData<readonly ChoreFlagRow[]>(key);

      queryClient.setQueryData<readonly ChoreFlagRow[]>(key, (existing = []) => {
        /*
         * Lowering drops every row on the chore, matching what the write does.
         * Filtering to your own left your housemate's row in the cache, so the
         * "!!" stayed on the row until the refetch landed and the tap looked
         * like it had failed.
         */
        const without = existing.filter((f) => f.choreId !== choreId);
        return next === null ? without : [...without, { choreId, userId, flaggedOn: next }];
      });

      return { snapshot };
    },

    onError: (_error, _input, context) => {
      if (householdId === null || context?.snapshot === undefined) return;
      queryClient.setQueryData(qk.flags(householdId), context.snapshot);
    },

    onSettled: () => {
      if (householdId === null) return;
      void queryClient.invalidateQueries({ queryKey: qk.flags(householdId) });
    },
  });

  const decide = (choreId: string): CivilDate | null => {
    if (householdId === null || userId === null) return null;
    /*
     * Anyone's flag on this chore, not just mine. A flag is the household's, so
     * tapping a chore your housemate flagged means "lower it" — the old
     * per-person lookup offered "Flag it" on something already showing "!!"
     * and quietly added a second row.
     */
    const existing = (
      queryClient.getQueryData<readonly ChoreFlagRow[]>(qk.flags(householdId)) ?? []
    ).find((f) => f.choreId === choreId);
    return toggleFlag(
      existing === undefined ? undefined : { choreId, userId, flaggedOn: existing.flaggedOn },
      on,
    );
  };

  return {
    ...mutation,
    /** Reads the cache, decides, then mutates. The order is the whole fix. */
    mutate: (choreId: string) => mutation.mutate({ choreId, next: decide(choreId) }),
  };
}
