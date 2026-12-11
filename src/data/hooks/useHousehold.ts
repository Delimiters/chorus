/**
 * Household queries and mutations.
 *
 * `useBootstrapHousehold` is the piece that decides whether a signed-in user goes
 * to onboarding or to the app, and it is the only place `activeHouseholdId` gets
 * set from server data.
 */

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Localization from 'expo-localization';
import { useEffect } from 'react';

import { useActiveHouseholdId, useSessionStore, useUserId } from '@/stores/sessionStore';
import {
  createHousehold,
  getHousehold,
  listMembers,
  listMyHouseholds,
  setPlanGroupOrder,
  setPushEnabled,
  updateHousehold,
  type Household,
  type Member,
  type PlanGroupOrder,
} from '../api/households';
import { createInvite, getActiveInvite, redeemInvite } from '../api/invites';
import { qk } from '../queryKeys';

/**
 * The device's timezone and week start, used as defaults when creating a
 * household so nobody has to configure them up front.
 *
 * `firstDay` is 1-based with Monday as 1 in the Intl/ICU convention; our schema
 * uses 0 = Sunday to match `Date#getDay`. `firstDay` of 7 means Sunday.
 */
export function deviceCalendarDefaults(): { timeZone: string; weekStartsOn: number } {
  const calendar = Localization.getCalendars()[0];
  const firstDay = calendar?.firstWeekday ?? 7;
  return {
    timeZone: calendar?.timeZone ?? 'UTC',
    weekStartsOn: firstDay === 7 ? 0 : firstDay,
  };
}

export function useMyHouseholds() {
  const userId = useUserId();
  return useQuery({
    queryKey: qk.myHouseholds(),
    queryFn: listMyHouseholds,
    enabled: userId !== null,
  });
}

/**
 * The active household.
 *
 * `skipToken` rather than `enabled: false` with a placeholder key. `enabled`
 * stops the fetch but NOT the cache read, and the placeholder key used here was
 * `qk.myHouseholds()` — the key `useMyHouseholds` populates. So with no active
 * household this returned a `Household[]` while its type said
 * `Household | null`, and TypeScript could not see it. `skipToken` disables the
 * query without borrowing somebody else's cache entry.
 */
export function useHousehold() {
  const householdId = useActiveHouseholdId();
  return useQuery({
    queryKey: qk.householdRow(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => getHousehold(householdId),
  });
}

export function useMembers() {
  const householdId = useActiveHouseholdId();
  return useQuery({
    queryKey: qk.members(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listMembers(householdId),
  });
}

/**
 * Selects a household once the user's list has loaded.
 *
 * Called from the authenticated layout. Picks the first household when there is
 * exactly one, which is the case for everybody in v1 — multi-household is a
 * roadmap item, and this is where a picker would go.
 *
 * Returns whether the decision has been made, so the router can hold rendering
 * rather than flashing onboarding at someone who does have a household.
 */
export function useBootstrapHousehold(): { resolved: boolean; hasHousehold: boolean } {
  const { data, isSuccess } = useMyHouseholds();
  const activeHouseholdId = useActiveHouseholdId();
  const setActiveHousehold = useSessionStore((s) => s.setActiveHousehold);

  useEffect(() => {
    if (!isSuccess) return;
    const first = data?.[0];

    if (first === undefined) {
      if (activeHouseholdId !== null) setActiveHousehold(null);
      return;
    }
    // Also handles the case where the active household was deleted or left.
    if (activeHouseholdId === null || !data.some((h) => h.id === activeHouseholdId)) {
      setActiveHousehold(first.id);
    }
  }, [isSuccess, data, activeHouseholdId, setActiveHousehold]);

  return {
    resolved: isSuccess,
    hasHousehold: isSuccess && (data?.length ?? 0) > 0,
  };
}

export function useCreateHousehold() {
  const queryClient = useQueryClient();
  const setActiveHousehold = useSessionStore((s) => s.setActiveHousehold);

  return useMutation({
    mutationFn: async (name: string) => {
      const defaults = deviceCalendarDefaults();
      return createHousehold({ name: name.trim(), ...defaults });
    },
    onSuccess: async (householdId) => {
      setActiveHousehold(householdId);
      await queryClient.invalidateQueries({ queryKey: qk.myHouseholds() });
    },
  });
}

export function useJoinHousehold() {
  const queryClient = useQueryClient();
  const setActiveHousehold = useSessionStore((s) => s.setActiveHousehold);

  return useMutation({
    mutationFn: (code: string) => redeemInvite(code),
    onSuccess: async (householdId) => {
      setActiveHousehold(householdId);
      await queryClient.invalidateQueries({ queryKey: qk.myHouseholds() });
    },
  });
}

/**
 * The household's current invite code, if there is one.
 *
 * There was no caller for this until now, which meant the app had no way to
 * *show* an invite — `createInvite` and `getActiveInvite` were written, covered
 * by the API tests, and wired to nothing. So a second person could never join,
 * which is the entire point of a shared chore list. A retrospective found it;
 * no test could have, because every test that touches invites goes through the
 * data layer the UI was missing.
 */
export function useActiveInvite() {
  const householdId = useActiveHouseholdId();
  return useQuery({
    queryKey: qk.invites(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => getActiveInvite(householdId),
  });
}

export function useCreateInvite() {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => {
      if (householdId === null) throw new Error('Please sign in again.');
      return createInvite(householdId);
    },
    onSuccess: async () => {
      if (householdId === null) return;
      await queryClient.invalidateQueries({ queryKey: qk.invites(householdId) });
    },
  });
}

export function useUpdateHousehold() {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (patch: Parameters<typeof updateHousehold>[1]) =>
      updateHousehold(householdId as string, patch),
    onSuccess: async () => {
      if (householdId === null) return;
      await queryClient.invalidateQueries({ queryKey: qk.household(householdId) });
      await queryClient.invalidateQueries({ queryKey: qk.myHouseholds() });
    },
  });
}

/**
 * Flips which group leads your daily plan.
 *
 * Optimistic, because the control is on the screen it reorders: a tap that took
 * a network round trip to visibly do anything reads as a tap that missed.
 *
 * `onMutate` runs **before** `mutationFn` — the recurring mistake in this
 * codebase — so the snapshot taken here is the pre-write state, which is what
 * `onError` needs to put back.
 */
export function useSetPlanGroupOrder() {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();
  const userId = useSessionStore((s) => s.userId);

  const key = qk.members(householdId ?? '__none__');

  return useMutation({
    /*
     * The id comes from the session store rather than a `getUser()` round trip
     * inside the write. The policy is `id = auth.uid()` on both USING and WITH
     * CHECK, so the database decides the row regardless of what is passed —
     * the argument only narrows the filter, and a network call to learn a value
     * already in hand doubled the latency of every flip.
     */
    mutationFn: (order: PlanGroupOrder) => {
      if (userId === null) throw new Error('You are signed out.');
      return setPlanGroupOrder(order, userId);
    },

    onMutate: async (order) => {
      // Cancel first, or a refetch already in flight lands after this write and
      // restores the old order — the same shape as the plan-reorder bug.
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Member[]>(key);

      if (previous !== undefined && userId !== null) {
        queryClient.setQueryData<Member[]>(
          key,
          previous.map((m) => (m.userId === userId ? { ...m, planGroupOrder: order } : m)),
        );
      }
      return { previous };
    },

    onError: (_error, _order, context) => {
      if (context?.previous !== undefined) queryClient.setQueryData(key, context.previous);
    },

    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

export type { Household, Member, PlanGroupOrder };

/**
 * Whether you hear about what your housemate does.
 *
 * Deliberately not optimistic. The others in this file patch the members cache
 * because a toggle that lags reads as broken — but this one is read by a
 * database trigger rather than by the screen, so an optimistic flip would only
 * be pretending. What matters is that the write landed, and the mutation's own
 * pending state says that.
 */
export function useSetPushEnabled() {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();
  const userId = useSessionStore((s) => s.userId);

  return useMutation({
    mutationFn: (enabled: boolean) => {
      if (householdId === null || userId === null) throw new Error('You are signed out.');
      return setPushEnabled(householdId, userId, enabled);
    },
    onSettled: async () => {
      if (householdId === null) return;
      await queryClient.invalidateQueries({ queryKey: qk.members(householdId) });
    },
  });
}
