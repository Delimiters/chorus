/**
 * Publishing the routine to the home screen, and replaying what was tapped
 * there.
 *
 * The projection itself is tested in `core/widget/routineSnapshot.test.ts`.
 * What is left for this layer is the part that has gone wrong on the chore
 * widget, twice, and in ways no projection test could see:
 *
 * - **An unloaded query is not an empty day.** The chore widget gated on
 *   `household.data` — one fast query — while the lists it projected returned
 *   `[]` for several round trips after that. Every cold start published a
 *   `totalCount: 0` snapshot, which the widget renders as the confident lie
 *   "Nothing left today."
 * - **A drain that runs too early discards taps.** The first version drained on
 *   the first render, where every queued key looked unknown, and silently threw
 *   away every tick made before the app was opened.
 *
 * Both are about *when*, so most of these tests are about a call not happening.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { RoutineOccurrence } from '@/core/routines/project';
import { recorder } from '../__testing__/widgetRecorder';
import type { WidgetTransport } from '../widget';
import { useRoutineWidgetSync } from './useRoutineWidget';

const TODAY = '2026-03-16';
const ME = 'user-me';

let mockHousehold: { data: unknown } = { data: { timeZone: 'UTC', weekStartsOn: 0 } };
let mockMembers: { data: unknown } = {
  data: [{ userId: ME, displayName: 'Jake', accent: 'blue' }],
};
let mockOccurrences: readonly RoutineOccurrence[] = [];
let mockDayLoading = false;
/**
 * And whether it failed, which is a different state.
 *
 * `useQuery` sets `isLoading` false once a query errors, leaving `data`
 * undefined and the projection `[]` — so a failed read reaches the same empty
 * publish as a cold start while reporting itself loaded.
 */
let mockDayError: Error | null = null;
/** The chore agenda, for a linked item's other half. */
let mockAgenda: readonly { choreId: string; occurrenceKey: string; dueOn: string }[] = [];
/**
 * Whether the *chore* queries have resolved, which the drain also needs.
 *
 * Hard-coded to `isLoading: false` in the first version of this harness, which
 * is why it could not see the drain replaying a linked tick with no agenda.
 */
let mockChoresLoading = false;
let mockChoresError: Error | null = null;
/** Rejects when a test is pretending to be offline. */
let mockToggleFails = false;
const mockToggle = jest.fn(
  async (_input: {
    occurrence: RoutineOccurrence;
    complete: boolean;
    on: string;
    chore: unknown;
  }) => {
    if (mockToggleFails) throw new Error('offline');
  },
);

jest.mock('@/stores/sessionStore', () => ({
  useActiveHouseholdId: () => 'house-1',
  useUserId: () => 'user-me',
}));

jest.mock('./useHousehold', () => ({
  useHousehold: () => mockHousehold,
  useMembers: () => mockMembers,
}));

jest.mock('../today', () => ({ useToday: () => '2026-03-16' }));

jest.mock('./useOccurrences', () => ({
  quantiseWindow: () => ({ start: '2026-03-01', end: '2026-03-28' }),
  useOccurrences: () => ({
    items: [],
    agenda: mockAgenda,
    chores: [],
    isLoading: mockChoresLoading,
    error: mockChoresError,
  }),
}));

jest.mock('./useRoutines', () => ({
  useRoutineDay: () => ({
    occurrences: mockOccurrences,
    isLoading: mockDayLoading,
    error: mockDayError,
  }),
  useToggleRoutine: () => ({ mutateAsync: mockToggle }),
}));

function occurrence(
  itemId: string,
  over: { status?: string; linkedChoreId?: string | null; dueOn?: string } = {},
): RoutineOccurrence {
  return {
    itemId,
    occurrenceKey: `${itemId}:${over.dueOn ?? TODAY}`,
    dueOn: over.dueOn ?? TODAY,
    title: itemId,
    ownerId: ME,
    bucket: 'morning',
    timeOfDay: null,
    linkedChoreId: over.linkedChoreId ?? null,
    icon: null,
    remind: false,
    nagUntilDone: false,
    status: over.status ?? 'due',
    completedOn: over.status === 'completed' ? (over.dueOn ?? TODAY) : null,
    sortKey: Number.MAX_SAFE_INTEGER,
    position: null,
  } as unknown as RoutineOccurrence;
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}
  >
    {children}
  </QueryClientProvider>
);

const render = (transport: WidgetTransport) =>
  renderHook(() => useRoutineWidgetSync({ enabled: true, transport }), { wrapper });

beforeEach(() => {
  mockHousehold = { data: { timeZone: 'UTC', weekStartsOn: 0 } };
  mockMembers = { data: [{ userId: ME, displayName: 'Jake', accent: 'blue' }] };
  mockOccurrences = [];
  mockDayLoading = false;
  mockDayError = null;
  mockAgenda = [];
  mockChoresLoading = false;
  mockChoresError = null;
  mockToggleFails = false;
  mockToggle.mockClear();
});

describe('publishing', () => {
  it('writes the day the projector produced', async () => {
    mockOccurrences = [occurrence('stretch'), occurrence('walk', { status: 'completed' })];
    const transport = recorder();
    render(transport);

    await waitFor(() => expect(transport.publishedRoutines).toHaveLength(1));
    const snapshot = transport.publishedRoutines[0];
    expect(snapshot?.rows.map((row) => row.title)).toEqual(['stretch', 'walk']);
    expect(snapshot?.doneCount).toBe(1);
    expect(snapshot?.totalCount).toBe(2);
    expect(snapshot?.day).toBe(TODAY);
  });

  it('carries the signed-in person’s ink, resolved to hexes', async () => {
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    render(transport);

    await waitFor(() => expect(transport.publishedRoutines).toHaveLength(1));
    /*
     * Hexes, not the ink *name*. The chore widget's desktop table shipped with
     * `member.accent` going straight into a colour, which drew `'pink'` as the
     * CSS keyword and dropped `'ochre'` entirely — so this asserts the
     * conversion happened rather than that something non-null arrived.
     */
    expect(transport.publishedRoutines[0]?.ink).toMatch(/^#[0-9a-f]{6}$/i);
    expect(transport.publishedRoutines[0]?.inkDark).toMatch(/^#[0-9a-f]{6}$/i);
  });

  /**
   * The confident lie, which the chore widget published on every cold start.
   *
   * An empty day is a real state the widget renders as "Nothing in your routine
   * today." Publishing it because a query has not resolved is worse than
   * publishing nothing: the widget has a different, honest state for "I have
   * not been told yet".
   */
  it('publishes nothing while the day is still loading', async () => {
    mockDayLoading = true;
    mockOccurrences = [];
    const transport = recorder();
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(transport.publishedRoutines).toEqual([]);
  });

  /**
   * A failed read, which is a fourth state.
   *
   * The widget renders an empty day as "Nothing in your routine today." — a
   * claim. Making it because a query failed is the same confident lie as making
   * it because one had not finished, and `isLoading` reports the two
   * differently. Found by a review of the reminder sync, which had the
   * identical gate and the identical hole.
   */
  it('publishes nothing when the day failed to load', async () => {
    mockDayError = new Error('503');
    mockOccurrences = [];
    const transport = recorder();
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(transport.publishedRoutines).toEqual([]);
  });

  it('does not drain a queued tick when the day failed to load', async () => {
    mockDayError = new Error('503');
    const transport = recorder();
    transport.routineTicks = [`stretch:${TODAY}`];
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    /*
     * The tap stays queued. With an errored query the occurrence list is empty,
     * so every key looks unknown — and an unknown key is acknowledged and
     * dropped, which is how taps get discarded for good.
     */
    expect(transport.routineTicks).toEqual([`stretch:${TODAY}`]);
    expect(mockToggle).not.toHaveBeenCalled();
  });

  it('publishes nothing before the roster has arrived', async () => {
    mockMembers = { data: undefined };
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(transport.publishedRoutines).toEqual([]);
  });

  it('publishes nothing before the household settings have arrived', async () => {
    mockHousehold = { data: undefined };
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(transport.publishedRoutines).toEqual([]);
  });

  /**
   * iOS budgets roughly 40-70 widget reloads a day across all of an app's
   * widgets, and `publishRoutine` asks for one. Spending them on no-ops is how
   * a widget ends up stale all evening.
   */
  it('does not rewrite the file when nothing changed', async () => {
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    const view = render(transport);

    await waitFor(() => expect(transport.publishedRoutines).toHaveLength(1));

    // A new array with the same contents, as a refetch produces.
    mockOccurrences = [occurrence('stretch')];
    await act(async () => {
      view.rerender(undefined);
    });
    expect(transport.publishedRoutines).toHaveLength(1);
  });

  it('rewrites it when something is ticked', async () => {
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    const view = render(transport);
    await waitFor(() => expect(transport.publishedRoutines).toHaveLength(1));

    mockOccurrences = [occurrence('stretch', { status: 'completed' })];
    await act(async () => {
      view.rerender(undefined);
    });

    await waitFor(() => expect(transport.publishedRoutines).toHaveLength(2));
    expect(transport.publishedRoutines[1]?.doneCount).toBe(1);
  });
});

describe('replaying what was tapped on the home screen', () => {
  it('writes a queued tick through the real mutation', async () => {
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    transport.routineTicks = [`stretch:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    expect(mockToggle.mock.calls[0]?.[0]).toMatchObject({ complete: true, on: TODAY });
    // Forgotten only once the write landed.
    expect(transport.routineTicks).toEqual([]);
  });

  it('writes a queued un-tick', async () => {
    mockOccurrences = [occurrence('stretch', { status: 'completed' })];
    const transport = recorder();
    transport.routineUnticks = [`stretch:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    expect(mockToggle.mock.calls[0]?.[0]).toMatchObject({ complete: false });
    expect(transport.routineUnticks).toEqual([]);
  });

  /**
   * The linked chore, looked up **at replay time**.
   *
   * The widget queued an occurrence key for the routine item and nothing else —
   * which chore occurrence that implies is a question only the engine can
   * answer, on the day the replay happens. That may not be the day of the tap.
   */
  it('carries the linked chore occurrence due that day', async () => {
    mockOccurrences = [occurrence('wash-up', { linkedChoreId: 'dishes' })];
    mockAgenda = [{ choreId: 'dishes', occurrenceKey: `v1:dishes:${TODAY}`, dueOn: TODAY }];
    const transport = recorder();
    transport.routineTicks = [`wash-up:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    expect(mockToggle.mock.calls[0]?.[0].chore).toEqual({
      choreId: 'dishes',
      occurrenceKey: `v1:dishes:${TODAY}`,
      dueOn: TODAY,
    });
  });

  /**
   * **The drain waits for the chore queries too**, and the first version did not.
   *
   * The routine side is two reads and the chore side is five, so the routines
   * routinely resolve first. In that window a tick on a linked item found no
   * agenda, passed `chore: null`, wrote the routine completion and then
   * **acknowledged the key** — so the chore half of `tick_routine` was lost for
   * good, with nothing queued and nothing logged anywhere.
   *
   * The fixture is the discriminating one: a linked item whose chore *is* due
   * today, with the chore query still in flight.
   */
  it('does not replay a linked tick before the chore query has resolved', async () => {
    mockOccurrences = [occurrence('wash-up', { linkedChoreId: 'dishes' })];
    mockAgenda = [];
    mockChoresLoading = true;
    const transport = recorder();
    transport.routineTicks = [`wash-up:${TODAY}`];
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mockToggle).not.toHaveBeenCalled();
    expect(transport.routineTicks).toEqual([`wash-up:${TODAY}`]);
  });

  it('does not replay one when the chore query failed either', async () => {
    mockOccurrences = [occurrence('wash-up', { linkedChoreId: 'dishes' })];
    mockChoresError = new Error('503');
    const transport = recorder();
    transport.routineTicks = [`wash-up:${TODAY}`];
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mockToggle).not.toHaveBeenCalled();
    expect(transport.routineTicks).toEqual([`wash-up:${TODAY}`]);
  });

  /**
   * A tap is completed on the day it was *due*, not the day it is replayed.
   *
   * `on` becomes `completed_on`. A tap at eleven on Sunday night, replayed when
   * the app opens on Monday, happened on Sunday — and recording Monday left
   * `completed_on` and `due_on` disagreeing about one event, which the stats
   * screen reads as expected-versus-actual.
   */
  it('records the completion against the occurrence’s own day', async () => {
    const yesterday = '2026-03-15';
    mockOccurrences = [occurrence('stretch', { dueOn: yesterday })];
    const transport = recorder();
    transport.routineTicks = [`stretch:${yesterday}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    expect(mockToggle.mock.calls[0]?.[0].on).toBe(yesterday);
  });

  it('passes no chore when nothing of it is due that day', async () => {
    mockOccurrences = [occurrence('wash-up', { linkedChoreId: 'dishes' })];
    mockAgenda = [];
    const transport = recorder();
    transport.routineTicks = [`wash-up:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    // Null, not undefined and not a guess: a completion invented for a day the
    // chore was never due would distort the stats screen.
    expect(mockToggle.mock.calls[0]?.[0].chore).toBeNull();
  });

  /**
   * Nothing is forgotten until the database has it.
   *
   * The whole point of the read-then-acknowledge protocol. One destructive read
   * lost ticks twice on the chore widget: offline, the mutation rejected
   * immediately with nothing left to retry.
   */
  it('leaves a tick queued when the write fails', async () => {
    mockOccurrences = [occurrence('stretch')];
    mockToggleFails = true;
    const transport = recorder();
    transport.routineTicks = [`stretch:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    expect(transport.routineTicks).toEqual([`stretch:${TODAY}`]);
  });

  it('stops the batch at the first failure rather than hammering', async () => {
    mockOccurrences = [occurrence('a'), occurrence('b')];
    mockToggleFails = true;
    const transport = recorder();
    transport.routineTicks = [`a:${TODAY}`, `b:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    expect(transport.routineTicks).toHaveLength(2);
  });

  /**
   * A key with nothing behind it is dropped, not retried for ever.
   *
   * The item was archived, or its schedule changed so its key did. Safe only
   * because the drain waits for the queries — the chore widget's first version
   * ran on the first render, where *every* key looked unknown, and discarded
   * every tap made before the app was opened.
   */
  it('drops a key for an item that no longer exists', async () => {
    mockOccurrences = [];
    const transport = recorder();
    transport.routineTicks = ['gone:2026-03-16'];
    render(transport);

    await waitFor(() => expect(transport.routineTicks).toEqual([]));
    expect(mockToggle).not.toHaveBeenCalled();
  });

  it('drops a tick for something already done', async () => {
    mockOccurrences = [occurrence('stretch', { status: 'completed' })];
    const transport = recorder();
    transport.routineTicks = [`stretch:${TODAY}`];
    render(transport);

    await waitFor(() => expect(transport.routineTicks).toEqual([]));
    /*
     * The other phone, or the app itself, got there first. Writing again would
     * be harmless — the unique constraint makes it idempotent — but retrying a
     * key that can never change state would block the queue behind it.
     */
    expect(mockToggle).not.toHaveBeenCalled();
  });

  it('drops an un-tick for something that is not done', async () => {
    mockOccurrences = [occurrence('stretch')];
    const transport = recorder();
    transport.routineUnticks = [`stretch:${TODAY}`];
    render(transport);

    await waitFor(() => expect(transport.routineUnticks).toEqual([]));
    expect(mockToggle).not.toHaveBeenCalled();
  });

  /**
   * The drain must not run before the queries have resolved.
   *
   * This is the test for the discarded-taps bug, and it is about a call *not*
   * happening — so the fixture is a key that would otherwise be dropped as
   * unknown, which is the outcome that loses data.
   */
  it('does not drain before the day has loaded', async () => {
    mockDayLoading = true;
    const transport = recorder();
    transport.routineTicks = [`stretch:${TODAY}`];
    render(transport);

    await act(async () => {
      await Promise.resolve();
    });
    expect(transport.routineTicks).toEqual([`stretch:${TODAY}`]);
    expect(mockToggle).not.toHaveBeenCalled();
  });

  /**
   * Un-ticks before ticks.
   *
   * The two queues are key-disjoint, so this is not about correctness between
   * them. It is about the accident: somebody who tapped the wrong row and took
   * it back wants the taking-back to land, and doing it first means a failure
   * part-way through cannot leave the mistake written and the correction queued.
   */
  it('applies un-ticks before ticks', async () => {
    mockOccurrences = [occurrence('a'), occurrence('b', { status: 'completed' })];
    const transport = recorder();
    transport.routineTicks = [`a:${TODAY}`];
    transport.routineUnticks = [`b:${TODAY}`];
    render(transport);

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(2));
    expect(mockToggle.mock.calls.map((call) => call[0].complete)).toEqual([false, true]);
  });

  it('drains again when the app comes forward', async () => {
    mockOccurrences = [occurrence('stretch')];
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _event: string,
      handler: (state: AppStateStatus) => void,
    ) => {
      listeners.push(handler);
      return { remove: () => undefined };
    }) as never);

    const transport = recorder();
    render(transport);
    await waitFor(() => expect(transport.publishedRoutines).toHaveLength(1));
    expect(mockToggle).not.toHaveBeenCalled();

    // A tap made on the home screen while the app was in the background.
    transport.routineTicks = [`stretch:${TODAY}`];
    await act(async () => {
      for (const listener of listeners) listener('active');
      await Promise.resolve();
    });

    await waitFor(() => expect(mockToggle).toHaveBeenCalledTimes(1));
    jest.restoreAllMocks();
  });
});
