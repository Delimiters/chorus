/**
 * The optimistic completion patch, against a real QueryClient.
 *
 * This file exists because the first version of `onMutate` patched every query
 * under the household key and discriminated with `Array.isArray` — which is not
 * the discriminator it looks like. `members` is an array under that prefix too.
 * Twenty lines of test would have caught it; there were none, so it took driving
 * the app to find. These assert what the patch must *not* touch, which is the
 * part no screen test would have noticed until it threw.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';

import type { CivilDate } from '@/core/civil/types';
import type { AgendaItem } from '@/core/occurrence/agenda';
import { qk } from '../queryKeys';
import { quantiseWindow, useToday_View, useToggleCompletion } from './useOccurrences';

const HOUSEHOLD = 'house-1';
const ME = 'user-me';
const mockToday = '2026-07-30' as CivilDate;

const mockComplete = jest.fn(async () => {});
/*
 * The turn-override fetch, which this factory used to omit entirely — so the
 * queryFn threw a TypeError, react-query swallowed it, `?? []` hid it, and the
 * suite passed while the feature was inert.
 */
let mockTurns: { occurrenceKey: string; userId: string }[] = [];
let mockRoster: { userId: string; displayName: string }[] = [];
const mockListChores = jest.fn(async () => ({ chores: [], unreadable: [] }));
const mockListTurns = jest.fn(async () => mockTurns);
const mockUncomplete = jest.fn(async () => {});

jest.mock('../api/chores', () => ({
  completeOccurrence: (...args: unknown[]) => mockComplete(...(args as [])),
  uncompleteOccurrence: (...args: unknown[]) => mockUncomplete(...(args as [])),
  skipOccurrence: jest.fn(),
  rescheduleOccurrence: jest.fn(),
  listChores: (...args: unknown[]) => mockListChores(...(args as [])),
  listCompletions: jest.fn(),
  listCompletionsForChores: jest.fn(),
  listExceptions: jest.fn(),
  listOneTimeChores: jest.fn(),
  listTurnOverrides: (...args: unknown[]) => mockListTurns(...(args as [])),
  setTurnOverride: jest.fn(),
}));

jest.mock('@/stores/sessionStore', () => ({
  useActiveHouseholdId: () => 'house-1',
  useUserId: () => 'user-me',
}));

jest.mock('./useHousehold', () => ({
  useHousehold: () => ({ data: { timeZone: 'UTC', weekStartsOn: 0 } }),
  // `isLoading` included because the real hook is a query and `useOccurrences`
  // now reads it — a mock missing it made the whole `||` chain `undefined`.
  // `isLoading` included because the real hook is a query and `useOccurrences`
  // now reads it — a mock missing it made the whole `||` chain `undefined`.
  // The roster is mutable because the projector drops an override naming
  // somebody who is not on it, so a test about overrides needs real members.
  useMembers: () => ({ data: mockRoster, isLoading: false }),
}));

jest.mock('../today', () => ({ useToday: () => '2026-07-30' }));

const item = {
  choreId: 'dishes',
  occurrenceKey: 'v1:dishes:2026-07-30:0:-',
  dueOn: mockToday,
  status: 'due',
} as unknown as AgendaItem;

const MEMBERS = [{ userId: ME, displayName: 'Jake', accent: 'blue', role: 'owner', sortOrder: 0 }];
const EXCEPTIONS = [
  {
    choreId: 'dishes',
    occurrenceKey: item.occurrenceKey,
    kind: 'reschedule',
    movedTo: '2026-08-02' as CivilDate,
  },
];

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const window = quantiseWindow(mockToday, 0, 2, 1);

  client.setQueryData(qk.members(HOUSEHOLD), MEMBERS);
  client.setQueryData(qk.exceptions(HOUSEHOLD, window.start, window.end), EXCEPTIONS);
  client.setQueryData(qk.completions(HOUSEHOLD, window.start, window.end), []);

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, window, wrapper };
}

beforeEach(() => {
  mockComplete.mockClear();
  mockUncomplete.mockClear();
});

describe('optimistic completion', () => {
  it('adds the completion to every completions window before the server answers', async () => {
    const { client, window, wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    await waitFor(() => {
      const completions = client.getQueryData(qk.completions(HOUSEHOLD, window.start, window.end));
      expect(completions).toEqual([
        {
          choreId: 'dishes',
          occurrenceKey: item.occurrenceKey,
          completedOn: mockToday,
          completedBy: ME,
        },
      ]);
    });
  });

  /*
   * The backdated tick, which the chore chart depends on and which nothing was
   * asserting: the hook accepted `completedOn` and a mutation replacing it with
   * `today` left this suite entirely green.
   *
   * It matters because `anchorToCompletion` restarts an `every N days` interval
   * from the completion date. Recording Tuesday's tick as Wednesday moves the
   * next occurrence a day, which is exactly the "reset the cycle onto the wrong
   * day" the chart exists to avoid.
   */
  it('records the day the caller says it was done, not today', async () => {
    const { wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });
    const tuesday = '2026-07-28' as CivilDate;

    await act(async () => {
      result.current.mutate({ item, complete: true, completedOn: tuesday });
    });

    await waitFor(() => {
      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({ completedOn: tuesday, dueOn: item.dueOn }),
      );
    });
  });

  it('patches the cache with that same day, so the optimistic grid matches the write', async () => {
    const { client, window, wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });
    const tuesday = '2026-07-28' as CivilDate;

    await act(async () => {
      result.current.mutate({ item, complete: true, completedOn: tuesday });
    });

    await waitFor(() => {
      const completions = client.getQueryData(qk.completions(HOUSEHOLD, window.start, window.end));
      expect(completions).toEqual([expect.objectContaining({ completedOn: tuesday })]);
    });
  });

  /*
   * A completion in the future did not happen. Nothing in the UI offers a
   * future cell, so this is the floor under a caller that gets it wrong.
   */
  it('clamps a day in the future back to today', async () => {
    const { wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true, completedOn: '2027-01-01' as CivilDate });
    });

    await waitFor(() => {
      expect(mockComplete).toHaveBeenCalledWith(
        expect.objectContaining({ completedOn: mockToday }),
      );
    });
  });

  it('leaves the member list alone, even though it is also an array under the household key', async () => {
    const { client, wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    // Patching the household prefix appended a completion row here, and the
    // House tab then read `displayName` off it and threw mid-render.
    expect(client.getQueryData(qk.members(HOUSEHOLD))).toEqual(MEMBERS);
  });

  it('does not delete the exception for the occurrence being completed', async () => {
    const { client, window, wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    // The reschedule survives; otherwise ticking a moved chore snapped it back
    // to its original date until the refetch landed.
    expect(client.getQueryData(qk.exceptions(HOUSEHOLD, window.start, window.end))).toEqual(
      EXCEPTIONS,
    );
  });

  it('removes the completion again when un-ticked', async () => {
    const { client, window, wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });
    await act(async () => {
      result.current.mutate({ item, complete: false });
    });

    await waitFor(() => {
      expect(client.getQueryData(qk.completions(HOUSEHOLD, window.start, window.end))).toEqual([]);
    });
    expect(mockUncomplete).toHaveBeenCalledWith('dishes', item.occurrenceKey);
  });

  it('rolls the patch back when the write fails', async () => {
    mockComplete.mockRejectedValueOnce(new Error('offline'));
    const { client, window, wrapper } = setup();
    const { result } = await renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData(qk.completions(HOUSEHOLD, window.start, window.end))).toEqual([]);
  });
});

describe('quantiseWindow', () => {
  it('snaps to week boundaries so the query key does not churn daily', () => {
    // Every day of the same week must produce the same window, or the key
    // changes on every render and the app refetches in a loop.
    const monday = quantiseWindow('2026-07-27' as CivilDate, 0, 2, 1);
    const friday = quantiseWindow('2026-07-31' as CivilDate, 0, 2, 1);
    expect(friday).toEqual(monday);
  });

  it('moves once the week does', () => {
    const thisWeek = quantiseWindow('2026-07-30' as CivilDate, 0, 2, 1);
    const nextWeek = quantiseWindow('2026-08-06' as CivilDate, 0, 2, 1);
    expect(nextWeek.start).not.toEqual(thisWeek.start);
  });

  it('honours the household week start', () => {
    const sunday = quantiseWindow('2026-07-30' as CivilDate, 0, 2, 1);
    const monday = quantiseWindow('2026-07-30' as CivilDate, 1, 2, 1);
    expect(sunday.start).not.toEqual(monday.start);
  });

  it('covers the requested number of weeks either side of today', () => {
    const { start, end } = quantiseWindow(mockToday, 0, 2, 1);
    expect(start).toBe('2026-07-12'); // two weeks before the 26th
    expect(end).toBe('2026-08-01'); // end of the current week
  });
});

describe('turn overrides reaching the projector', () => {
  /*
   * A review found that deleting `turns: turnsQuery.data ?? []` from
   * `useOccurrences` left the entire repo green: the engine tests pass
   * overrides straight to `projectOccurrences`, and every screen test mocks
   * this hook wholesale. Correct pure function, correct screen, no wire —
   * the shape AGENTS.md names.
   */
  const THEM = 'user-them';

  beforeEach(() => {
    mockTurns = [];
    mockListTurns.mockClear();
    mockRoster = [
      { userId: ME, displayName: 'Jake' },
      { userId: THEM, displayName: 'Sam' },
    ];
    // A daily chore that is Sam's, so an override to Jake is visible as a
    // change rather than agreeing with the rotation by accident.
    mockListChores.mockResolvedValue({
      chores: [
        {
          id: 'dishes',
          title: 'Dishes',
          schedule: {
            rule: { kind: 'daily', everyNDays: 1 },
            startsOn: '2026-07-01' as CivilDate,
            endsOn: null,
            timesOfDay: [],
          },
          assignment: { kind: 'fixed', memberId: THEM },
          archived: false,
        },
      ],
      unreadable: [],
    } as never);
  });

  it('asks for them', async () => {
    const { wrapper } = setup();
    renderHook(() => useToday_View(), { wrapper });

    await waitFor(() => expect(mockListTurns).toHaveBeenCalledWith(HOUSEHOLD));
  });

  it('hands them to the projection, so an override changes whose turn it is', async () => {
    mockTurns = [{ occurrenceKey: item.occurrenceKey, userId: ME }];
    const { wrapper } = setup();

    const { result } = renderHook(() => useToday_View(), { wrapper });

    await waitFor(() => expect(result.current?.isLoading).toBe(false));
    const found = [...result.current.view.mine, ...result.current.view.theirs].find(
      (i) => i.occurrenceKey === item.occurrenceKey,
    );
    expect(found?.assignee).toEqual({ kind: 'member', memberId: ME, turn: 0 });
  });

  it('waits for them rather than painting the rotation first', async () => {
    /*
     * `PlanView` does not merely render this answer, it writes plan rows from
     * it — so a turns fetch that has not landed would plan a chore Emily took
     * onto Jake's day and persist it.
     */
    const { wrapper } = setup();
    let resolve: (v: { occurrenceKey: string; userId: string }[]) => void = () => {};
    mockListTurns.mockImplementationOnce(
      () => new Promise<{ occurrenceKey: string; userId: string }[]>((r) => (resolve = r)),
    );

    const { result } = renderHook(() => useToday_View(), { wrapper });

    /*
     * Let every *other* query settle first. Asserting `isLoading` on the first
     * render proves nothing — the chores fetch is outstanding too, so it would
     * pass with the turns query left out of the gate entirely. Measured: that
     * is exactly what the first version of this test did.
     */
    await waitFor(() => expect(result.current?.chores.length).toBeGreaterThan(0));
    expect(result.current?.isLoading).toBe(true);

    await act(async () => {
      resolve([]);
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });
});

describe('an “everyone” chore when the roster read comes back empty', () => {
  const ME = 'user-me';

  afterEach(() => {
    // This block repoints both module fixtures; leaving them set is a trap for
    // whatever describe is appended next.
    mockRoster = [];
    mockListChores.mockReset();
    mockListChores.mockResolvedValue({ chores: [], unreadable: [] } as never);
  });

  beforeEach(() => {
    mockTurns = [];
    mockListChores.mockResolvedValue({
      chores: [
        {
          id: 'meds',
          title: 'Meds',
          schedule: {
            rule: { kind: 'daily', everyNDays: 1 },
            startsOn: '2026-07-01' as CivilDate,
            endsOn: null,
            timesOfDay: [],
          },
          assignment: { kind: 'everyone' },
          archived: false,
        },
      ],
      unreadable: [],
    } as never);
  });

  /*
   * A fan-out produces one occurrence **per member**, so an empty roster
   * produces none — and the plan drops an entry whose occurrence is missing
   * rather than render a row that cannot be ticked. Together those turned "the
   * roster is not loaded" into "your shared work is not on your day", with the
   * screen otherwise looking perfectly ready, and the row vanished and came
   * back as the query settled and refetched.
   *
   * Empty is not only a first render: the query can error (`data` undefined
   * while `isLoading` is already false), the household id can change, and — the
   * one that cost a day — the read can be refused by RLS, which PostgREST
   * reports as success with no rows. None of those are distinguishable from a
   * household of nobody at this layer.
   */
  it('still puts your own copy on your day', async () => {
    mockRoster = [];
    const { wrapper } = setup();

    const { result } = renderHook(() => useToday_View(), { wrapper });

    await waitFor(() => expect(result.current?.isLoading).toBe(false));
    const mine = result.current.view.mine.map((i) => i.occurrenceKey);
    expect(mine).toContain(`v1:meds:2026-07-30:0:${ME}`);
  });

  it('leaves a roster that already has you alone', async () => {
    mockRoster = [
      { userId: ME, displayName: 'Jake' },
      { userId: 'user-them', displayName: 'Sam' },
    ];
    const { wrapper } = setup();

    const { result } = renderHook(() => useToday_View(), { wrapper });

    await waitFor(() => expect(result.current?.isLoading).toBe(false));
    const keys = [...result.current.view.mine, ...result.current.view.theirs]
      .map((i) => i.occurrenceKey)
      .filter((k) => k.startsWith('v1:meds:2026-07-30'));
    expect(keys).toHaveLength(2);
  });
});

/**
 * How much of the household one tick asks the server about.
 *
 * `onSettled` was `invalidateQueries({ queryKey: qk.household(householdId) })`.
 * About fifteen queries sit under that prefix and are active at once on the
 * Today tab, and `invalidateQueries` refetches every active match — so ticking
 * one checkbox was fifteen PostgREST round trips, then fifteen more when the
 * write's own realtime echo arrived 250ms later, with the whole projection
 * pipeline re-running on each resolution. Jake: *"It seems like it waits for the
 * server and it makes the whole thing really slow."*
 *
 * A completion writes one row in `chore_completions`. Everything else the tick
 * changes on screen is computed from that cache and re-renders for free.
 *
 * Staleness is what is asserted rather than a refetch count: `invalidateQueries`
 * marks every match invalidated whether or not it can refetch it, so it is the
 * observable consequence of being in the blast radius — and the one that costs
 * a round trip on the next render.
 */
describe('the blast radius of one tick', () => {
  const seedNeighbours = (client: QueryClient) => {
    client.setQueryData(qk.notes(HOUSEHOLD), ['a note']);
    client.setQueryData(qk.subtasks(HOUSEHOLD), []);
    client.setQueryData(qk.routineList(HOUSEHOLD, { archived: false }), { items: [] });
    client.setQueryData(qk.flags(HOUSEHOLD), []);
    /*
     * The household row, which is now one segment deeper than the prefix — so
     * a tick that invalidated `qk.household(id)` would show up here.
     */
    client.setQueryData(qk.householdRow(HOUSEHOLD), { timeZone: 'UTC', weekStartsOn: 0 });
  };

  const neighbours = (client: QueryClient) =>
    (
      [
        ['notes', qk.notes(HOUSEHOLD)],
        ['subtasks', qk.subtasks(HOUSEHOLD)],
        ['routines', qk.routineList(HOUSEHOLD, { archived: false })],
        ['flags', qk.flags(HOUSEHOLD)],
        ['members', qk.members(HOUSEHOLD)],
        ['household', qk.householdRow(HOUSEHOLD)],
      ] as const
    )
      .filter(([, key]) => client.getQueryState(key)?.isInvalidated === true)
      .map(([name]) => name);

  it('invalidates the completions it wrote', async () => {
    const { client, window, wrapper } = setup();
    const { result } = renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    await waitFor(() =>
      expect(
        client.getQueryState(qk.completions(HOUSEHOLD, window.start, window.end))?.isInvalidated,
      ).toBe(true),
    );
  });

  /**
   * The flags, which a completion changes **server-side and unasked**.
   *
   * `chore_completions_clear_flags` is an `after insert` trigger that deletes
   * every flag on the completed chore. So "a completion writes one row in one
   * table" is false, and the narrowing left the "!!" sitting on the row until
   * the flag's own DELETE echoed back over realtime — in a file that already
   * carries the bug report for realtime going quiet.
   *
   * This is the test that says the blast radius is decided by which *tables*
   * changed, not by how little the mutation sent.
   */
  it('refreshes the flags the completion trigger clears', async () => {
    const { client, wrapper } = setup();
    seedNeighbours(client);
    const { result } = renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1));
    expect(neighbours(client)).toEqual(['flags']);
  });

  it('leaves every other query in the household alone', async () => {
    const { client, wrapper } = setup();
    seedNeighbours(client);
    const { result } = renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1));
    // Everything except the flags, which the trigger above accounts for.
    expect(neighbours(client).filter((name) => name !== 'flags')).toEqual([]);
  });

  /**
   * An un-tick is one table, and the trigger is `after insert`.
   *
   * Taking a tick back does not bring the cleared flag back — deliberately, so
   * there is no third state where a flag survived being dealt with and then
   * undone. So the un-tick direction must *not* refresh the flags, and this is
   * the assertion that would notice an unconditional invalidation.
   */
  it('leaves them alone on an un-tick, flags included', async () => {
    const { client, wrapper } = setup();
    seedNeighbours(client);
    const { result } = renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: false });
    });

    await waitFor(() => expect(mockUncomplete).toHaveBeenCalledTimes(1));
    expect(neighbours(client)).toEqual([]);
  });

  /**
   * The exceptions cache is the one that reads as if it ought to be refreshed
   * and must not be. A tick does not create, move or clear an exception — and
   * an earlier version of `onMutate` patched the exceptions query by the same
   * filter it used for completions, which *removed* the reschedule for the very
   * occurrence being ticked and made the row jump back to its original date.
   */
  it('does not touch exceptions', async () => {
    const { client, window, wrapper } = setup();
    const { result } = renderHook(() => useToggleCompletion(), { wrapper });

    await act(async () => {
      result.current.mutate({ item, complete: true });
    });

    await waitFor(() => expect(mockComplete).toHaveBeenCalledTimes(1));
    const key = qk.exceptions(HOUSEHOLD, window.start, window.end);
    expect(client.getQueryState(key)?.isInvalidated).toBeFalsy();
    expect(client.getQueryData(key)).toEqual(EXCEPTIONS);
  });
});
