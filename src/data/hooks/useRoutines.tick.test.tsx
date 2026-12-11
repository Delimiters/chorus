/**
 * Ticking a routine item without waiting for Supabase.
 *
 * This mutation had no optimistic path at all for the whole of the routines
 * feature: `onSuccess: invalidate` and nothing else, so the box filled a round
 * trip plus a household-wide refetch after the tap. Jake reported it as *"it
 * seems like it waits for the server and it makes the whole thing really
 * slow"*.
 *
 * ## Why every test here holds the write open
 *
 * The RPC is mocked with a promise that **never settles** unless the test
 * settles it. That is the whole point: a mock that resolves immediately cannot
 * distinguish an optimistic patch from a fast refetch, so a suite written that
 * way would have passed against the version that had no patch in it. Holding
 * the write open makes "before the server answers" a real, checkable moment.
 *
 * `cancelQueries` is awaited inside `onMutate`, so the patch lands a microtask
 * after `mutate()` rather than synchronously — hence `waitFor` rather than a
 * bare assertion. It is still before anything leaves the device.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React from 'react';

import { civilDate } from '@/core/civil/date';
import type { CompletionInput } from '@/core/occurrence/types';
import type { RoutineCompletionInput, RoutineOccurrence } from '@/core/routines/project';
import { qk } from '@/data/queryKeys';
import { useToggleRoutine } from './useRoutines';

const HOUSEHOLD = 'house-1';
const ME = 'me';
const THEM = 'them';
const FROM = civilDate('2026-03-15');
const TO = civilDate('2026-03-21');
const TODAY = civilDate('2026-03-16');

/**
 * A deferred the test settles itself, and remembers that it has.
 *
 * `settled` is what the assertions read. `result.current.isPending` would be
 * the obvious thing to check and it does not work: TanStack Query notifies
 * observers through `notifyManager`, which schedules with `setTimeout(cb, 0)`,
 * so a mutation can be inspected through the rendered hook before React has
 * ever been told it started. Asserting on the promise instead asks the question
 * that actually matters — did the cache change before the write came back —
 * and asks it of something this file controls.
 */
function deferred() {
  let settle!: (error?: Error) => void;
  const state = { settled: false };
  const promise = new Promise<void>((resolve, reject) => {
    settle = (error) => {
      state.settled = true;
      if (error === undefined) resolve();
      else reject(error);
    };
  });
  return {
    promise,
    settle,
    get settled() {
      return state.settled;
    },
  };
}

let pending = deferred();
const mockComplete = jest.fn((_input: unknown) => pending.promise);
const mockUncomplete = jest.fn((_input: unknown) => pending.promise);

jest.mock('@/data/api/routines', () => ({
  completeRoutine: (input: unknown) => mockComplete(input),
  uncompleteRoutine: (input: unknown) => mockUncomplete(input),
}));

jest.mock('@/stores/sessionStore', () => ({
  useActiveHouseholdId: () => 'house-1',
  useUserId: () => 'me',
}));

const occurrence = (itemId: string): RoutineOccurrence =>
  ({
    itemId,
    occurrenceKey: `${itemId}:2026-03-16`,
    dueOn: TODAY,
    title: itemId,
    ownerId: ME,
    status: 'due',
  }) as RoutineOccurrence;

function setup(seed: {
  routines?: readonly RoutineCompletionInput[];
  chores?: readonly CompletionInput[];
}) {
  /*
   * `gcTime: Infinity` so no garbage-collection timer is armed. With the
   * default five minutes, every query in here left a live `setTimeout` behind
   * and Jest force-exited the worker — "tests leaking due to improper
   * teardown", which is true and is this.
   */
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  clients.push(client);
  client.setQueryData(qk.routineCompletions(HOUSEHOLD, FROM, TO), seed.routines ?? []);
  client.setQueryData(qk.completions(HOUSEHOLD, FROM, TO), seed.chores ?? []);
  /*
   * A query under the same household prefix that no tick touches. Every
   * assertion about narrowing is made against this one: it is the stand-in for
   * the fourteen others the old whole-household invalidation refetched.
   */
  client.setQueryData(qk.notes(HOUSEHOLD), ['a note']);

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

const routinesIn = (client: QueryClient) =>
  client.getQueryData<readonly RoutineCompletionInput[]>(
    qk.routineCompletions(HOUSEHOLD, FROM, TO),
  ) ?? [];

const choresIn = (client: QueryClient) =>
  client.getQueryData<readonly CompletionInput[]>(qk.completions(HOUSEHOLD, FROM, TO)) ?? [];

beforeEach(() => {
  pending = deferred();
  mockComplete.mockClear();
  mockUncomplete.mockClear();
});

const clients: QueryClient[] = [];

afterEach(async () => {
  /*
   * Nothing is left hanging between tests. An unsettled mutation holds its own
   * continuation open, which Jest reports as "did not exit one second after the
   * test run" and which leaks into the next test's `waitFor`.
   */
  pending.settle();
  await pending.promise.catch(() => {});
  for (const client of clients.splice(0)) client.clear();
});

describe('ticking a routine item', () => {
  it('records the completion before the server answers', async () => {
    const { client, wrapper } = setup({});
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({ occurrence: occurrence('stretch'), complete: true, on: TODAY });
    });

    await waitFor(() => {
      expect(routinesIn(client)).toEqual([
        { routineItemId: 'stretch', occurrenceKey: 'stretch:2026-03-16', completedOn: TODAY },
      ]);
    });
    // Still in flight: the box filled on nothing but the tap.
    expect(mockComplete).toHaveBeenCalledTimes(1);
    expect(pending.settled).toBe(false);
  });

  it('removes it before the server answers when taking a tick back', async () => {
    const { client, wrapper } = setup({
      routines: [
        { routineItemId: 'stretch', occurrenceKey: 'stretch:2026-03-16', completedOn: TODAY },
      ],
    });
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({ occurrence: occurrence('stretch'), complete: false, on: TODAY });
    });

    await waitFor(() => expect(routinesIn(client)).toEqual([]));
    expect(mockUncomplete).toHaveBeenCalledTimes(1);
    expect(pending.settled).toBe(false);
  });

  it('puts it back, and says why, when the write fails', async () => {
    const { client, wrapper } = setup({});
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({ occurrence: occurrence('stretch'), complete: true, on: TODAY });
    });
    await waitFor(() => expect(routinesIn(client)).toHaveLength(1));

    await act(async () => {
      pending.settle(new Error('Could not reach the server.'));
    });

    await waitFor(() => expect(routinesIn(client)).toEqual([]));
    /*
     * `waitFor`, not a bare read. `notifyManager` schedules observer
     * notifications with `setTimeout(cb, 0)`, so the rendered hook can still be
     * holding the pre-error snapshot at this point — and it was, intermittently,
     * only under the load of the full suite. A bare assertion here passed in
     * isolation and failed in `--selectProjects app`, which is the shape of
     * flake this project has a standing rule about.
     */
    await waitFor(() =>
      expect((result.current.error as Error | null)?.message).toBe('Could not reach the server.'),
    );
  });

  it('leaves the rest of the household alone', async () => {
    const { client, wrapper } = setup({});
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({ occurrence: occurrence('stretch'), complete: true, on: TODAY });
      pending.settle();
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    /*
     * `invalidateQueries` marks a match stale even when it cannot refetch it,
     * so staleness is the observable consequence of being in the blast radius
     * — and the one that costs a round trip on the next render.
     */
    expect(client.getQueryState(qk.notes(HOUSEHOLD))?.isInvalidated).toBeFalsy();
    expect(client.getQueryState(qk.routineCompletions(HOUSEHOLD, FROM, TO))?.isInvalidated).toBe(
      true,
    );
  });

  it('does not invalidate chore completions when nothing was linked', async () => {
    const { client, wrapper } = setup({});
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({ occurrence: occurrence('stretch'), complete: true, on: TODAY });
      pending.settle();
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryState(qk.completions(HOUSEHOLD, FROM, TO))?.isInvalidated).toBeFalsy();
  });
});

describe('a routine item linked to a chore', () => {
  const chore = { choreId: 'dishes', occurrenceKey: 'dishes:2026-03-16', dueOn: TODAY };

  it('ticks the chore optimistically too', async () => {
    const { client, wrapper } = setup({});
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({
        occurrence: occurrence('wash-up'),
        complete: true,
        on: TODAY,
        chore,
      });
    });

    await waitFor(() => {
      expect(choresIn(client)).toEqual([
        {
          choreId: 'dishes',
          occurrenceKey: 'dishes:2026-03-16',
          completedOn: TODAY,
          completedBy: ME,
        },
      ]);
    });
    expect(mockComplete).toHaveBeenCalledTimes(1);
    expect(pending.settled).toBe(false);
  });

  it('un-ticking removes your own chore completion', async () => {
    const { client, wrapper } = setup({
      chores: [
        {
          choreId: 'dishes',
          occurrenceKey: 'dishes:2026-03-16',
          completedOn: TODAY,
          completedBy: ME,
        },
      ],
    });
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({
        occurrence: occurrence('wash-up'),
        complete: false,
        on: TODAY,
        chore,
      });
    });

    await waitFor(() => expect(choresIn(client)).toEqual([]));
  });

  /**
   * `on conflict do nothing` is a uniqueness on the *occurrence*, not the person.
   *
   * When Emily has already completed the linked chore, `tick_routine` writes
   * nothing — so neither should the patch. Appending a row attributed to Jake
   * beside hers left **two completions for one occurrence** until the refetch
   * landed: the row was briefly credited to the wrong person, and anything
   * counting completions double-counted it. The stats screen's
   * actual-versus-expected figure is exactly that count.
   *
   * The fixture is the discriminating one: the only existing row is somebody
   * else's, so a patch that filtered on `completedBy === userId` keeps it and
   * appends.
   */
  it('does not add a second completion when your housemate already did it', async () => {
    const theirs: CompletionInput = {
      choreId: 'dishes',
      occurrenceKey: 'dishes:2026-03-16',
      completedOn: TODAY,
      completedBy: THEM,
    };
    const { client, wrapper } = setup({ chores: [theirs] });
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({
        occurrence: occurrence('wash-up'),
        complete: true,
        on: TODAY,
        chore,
      });
    });

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1));
    expect(choresIn(client)).toEqual([theirs]);
  });

  it('still records your own routine completion in that case', async () => {
    /*
     * The chore half is a no-op; the routine half is not. Without this the
     * test above would pass against a patch that did nothing at all.
     */
    const { client, wrapper } = setup({
      chores: [
        {
          choreId: 'dishes',
          occurrenceKey: 'dishes:2026-03-16',
          completedOn: TODAY,
          completedBy: THEM,
        },
      ],
    });
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({
        occurrence: occurrence('wash-up'),
        complete: true,
        on: TODAY,
        chore,
      });
    });

    await waitFor(() => expect(routinesIn(client)).toHaveLength(1));
  });

  /**
   * The asymmetry that a naive patch gets wrong.
   *
   * `untick_routine` deletes the chore completion only `where completed_by =
   * auth.uid()`, so taking back your routine tick cannot undo your housemate's
   * work. A patch that dropped the row regardless would empty the checkbox,
   * leave the database untouched, and have the next refetch fill it back in —
   * a chore that un-ticks itself and then changes its mind.
   *
   * Drop the `row.completedBy === userId` term in `onMutate` and this is the
   * test that goes red.
   */
  it("un-ticking leaves your housemate's chore completion where it is", async () => {
    const theirs: CompletionInput = {
      choreId: 'dishes',
      occurrenceKey: 'dishes:2026-03-16',
      completedOn: TODAY,
      completedBy: THEM,
    };
    const { client, wrapper } = setup({ chores: [theirs] });
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({
        occurrence: occurrence('wash-up'),
        complete: false,
        on: TODAY,
        chore,
      });
    });

    await waitFor(() => expect(mockUncomplete).toHaveBeenCalledTimes(1));
    expect(choresIn(client)).toEqual([theirs]);
  });

  it('restores both caches when the write fails', async () => {
    const { client, wrapper } = setup({
      routines: [
        { routineItemId: 'wash-up', occurrenceKey: 'wash-up:2026-03-16', completedOn: TODAY },
      ],
    });
    const { result } = renderHook(() => useToggleRoutine(), { wrapper });

    await act(async () => {
      result.current.mutate({
        occurrence: occurrence('wash-up'),
        complete: false,
        on: TODAY,
        chore,
      });
    });
    await waitFor(() => expect(routinesIn(client)).toEqual([]));

    await act(async () => {
      pending.settle(new Error('nope'));
    });

    await waitFor(() => expect(routinesIn(client)).toHaveLength(1));
    expect(client.getQueryData(qk.notes(HOUSEHOLD))).toEqual(['a note']);
  });
});
