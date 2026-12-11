/**
 * What arrives on the channel, and what it costs.
 *
 * `useRealtime.test.tsx` covers joining and the backoff, and mocks `queryKeys`
 * down to a single function to do it — so it cannot see invalidation at all.
 * This file is the other half: the real keys, a channel that hands back its
 * per-table handlers, and assertions about the blast radius of one event.
 *
 * It exists because the hook used to invalidate `qk.household(id)` for every
 * event on every table. About fifteen queries under that prefix are active at
 * once on the Today tab and `invalidateQueries` refetches every active match,
 * so your own tick echoing back off the channel cost fifteen PostgREST round
 * trips on top of the fifteen the mutation had already asked for. Nothing
 * failed; it was just slow, which is the kind of defect a test suite built
 * around correctness does not notice.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { civilDate } from '@/core/civil/date';
import { qk } from '../queryKeys';
import type { RealtimeTable } from '../realtimeKeys';

const HOUSEHOLD = 'house-1';
const FROM = civilDate('2026-03-15');
const TO = civilDate('2026-03-21');

/**
 * Every per-table handler the hook registered, and the join callback.
 *
 * `mock`-prefixed because `jest.mock`'s factory is hoisted above these
 * declarations and may only reference variables named that way.
 */
const mockHandlers = new Map<string, () => void>();
const mockJoin: { current: ((status: string) => void) | null } = { current: null };

jest.mock('../supabase', () => ({
  supabase: {
    channel: () => {
      const channel = {
        on: (_event: string, opts: { table: string }, handler: () => void) => {
          mockHandlers.set(opts.table, handler);
          return channel;
        },
        subscribe: (cb: (status: string) => void) => {
          mockJoin.current = cb;
          return channel;
        },
      };
      return channel;
    },
    removeChannel: () => Promise.resolve('ok'),
  },
}));

jest.mock('@/stores/sessionStore', () => ({
  useActiveHouseholdId: () => 'house-1',
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useRealtimeHousehold } = require('./useRealtime') as typeof import('./useRealtime');

function Probe() {
  useRealtimeHousehold();
  return null;
}

/** The queries a Today tab holds, seeded so invalidation has something to mark. */
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(qk.completions(HOUSEHOLD, FROM, TO), []);
  client.setQueryData(qk.routineCompletions(HOUSEHOLD, FROM, TO), []);
  client.setQueryData(qk.notes(HOUSEHOLD), []);
  client.setQueryData(qk.members(HOUSEHOLD), []);
  client.setQueryData(qk.chores(HOUSEHOLD), { chores: [] });
  client.setQueryData(qk.subtasks(HOUSEHOLD), []);
  client.setQueryData(qk.householdRow(HOUSEHOLD), { timeZone: 'UTC', weekStartsOn: 0 });
  /*
   * The routine item list, which `household_members` has to reach because
   * `share_routine` is a column on that table. It was absent from this harness
   * while a test was named for it, so the assertion was about `members` alone
   * and would have passed with the mapping deleted.
   */
  client.setQueryData(qk.routineList(HOUSEHOLD, { archived: false }), { items: [] });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  render(<Probe />, { wrapper });
  return client;
}

/** Which of the seeded queries `invalidateQueries` marked. */
function stale(client: QueryClient): readonly string[] {
  const named: readonly [string, readonly unknown[]][] = [
    ['completions', qk.completions(HOUSEHOLD, FROM, TO)],
    ['routineCompletions', qk.routineCompletions(HOUSEHOLD, FROM, TO)],
    ['notes', qk.notes(HOUSEHOLD)],
    ['members', qk.members(HOUSEHOLD)],
    ['chores', qk.chores(HOUSEHOLD)],
    ['subtasks', qk.subtasks(HOUSEHOLD)],
    ['householdRow', qk.householdRow(HOUSEHOLD)],
    ['routineList', qk.routineList(HOUSEHOLD, { archived: false })],
  ];
  return named
    .filter(([, key]) => client.getQueryState(key)?.isInvalidated === true)
    .map(([name]) => name);
}

/** Fires the handler for `table` and lets the debounce elapse. */
function emit(...tables: readonly RealtimeTable[]) {
  act(() => {
    for (const table of tables) mockHandlers.get(table)?.();
  });
  act(() => {
    jest.advanceTimersByTime(300);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  mockHandlers.clear();
  mockJoin.current = null;
});

afterEach(() => {
  jest.useRealTimers();
});

describe('an event on one table', () => {
  it('subscribes every table in the map', () => {
    setup();
    expect(mockHandlers.size).toBeGreaterThan(10);
    expect(mockHandlers.has('chore_completions')).toBe(true);
    expect(mockHandlers.has('routine_completions')).toBe(true);
  });

  it('refreshes chore completions and nothing else', () => {
    const client = setup();
    emit('chore_completions');
    expect(stale(client)).toEqual(['completions']);
  });

  it('refreshes routine completions and nothing else', () => {
    const client = setup();
    emit('routine_completions');
    // Not the item list beside it, which a `qk.routines` mapping would drag in.
    expect(stale(client)).toEqual(['routineCompletions']);
  });

  it('refreshes the routine item list and not the ticks', () => {
    const client = setup();
    emit('routine_items');
    expect(stale(client)).toEqual(['routineList']);
  });

  /**
   * The household's own settings, which nothing refreshed for one review round.
   *
   * `households` is published to realtime and was subscribed by nobody, so a
   * day-break change on one phone reached the other only when some other
   * table's event triggered the broad invalidation. The time zone and the day
   * break decide which civil date everything buckets into.
   */
  it('refreshes the household row, and nothing under it', () => {
    const client = setup();
    emit('households');
    expect(stale(client)).toEqual(['householdRow']);
  });

  it('refreshes members, and the routine list that depends on sharing', () => {
    const client = setup();
    emit('household_members');
    /*
     * The routine *list*, not the routine completions — `qk.routines` is the
     * prefix over both, and mapping to it refetched a week of ticks because
     * somebody's display name changed. And not `notes` or `chores`, the two
     * that cost the most and depend on neither membership nor sharing.
     */
    expect([...stale(client)].sort()).toEqual(['members', 'routineList']);
  });

  it('does nothing before the debounce elapses', () => {
    const client = setup();
    act(() => {
      mockHandlers.get('chore_completions')?.();
    });
    expect(stale(client)).toEqual([]);
  });
});

describe('a burst', () => {
  it('unions the tables that fired, once', () => {
    const client = setup();
    // What a linked routine tick emits: both completion tables, one transaction.
    emit('routine_completions', 'chore_completions');
    expect([...stale(client)].sort()).toEqual(['completions', 'routineCompletions']);
  });

  it('leaves untouched tables untouched across a burst', () => {
    const client = setup();
    emit('chore_completions', 'chore_subtask_ticks');
    expect([...stale(client)].sort()).toEqual(['completions', 'subtasks']);
  });

  /**
   * The set is emptied by the flush, not reused.
   *
   * It is a local in the effect and reassigned rather than cleared, which is
   * the kind of thing that works until two bursts arrive in a row — so the
   * second burst is asserted to carry only its own tables.
   */
  it('does not carry the previous burst forward', () => {
    const client = setup();
    emit('chore_completions');
    act(() => {
      client.setQueryData(qk.completions(HOUSEHOLD, FROM, TO), []);
      client.resetQueries({ queryKey: qk.household(HOUSEHOLD) });
    });
    client.setQueryData(qk.notes(HOUSEHOLD), []);
    client.setQueryData(qk.completions(HOUSEHOLD, FROM, TO), []);

    emit('household_notes');
    expect(stale(client)).toEqual(['notes']);
  });
});

describe('a re-join', () => {
  /**
   * The one place the whole household is still the honest answer.
   *
   * Realtime replays nothing that happened while the socket was down, so no set
   * of tables describes what may have moved. The catch-up goes through the same
   * debounce — a flapping connection joins repeatedly, and an un-debounced
   * catch-up was the refetch storm the debounce exists to stop, entered by the
   * one path that skipped it.
   */
  it('refreshes everything', () => {
    const client = setup();
    act(() => {
      mockJoin.current?.('SUBSCRIBED');
    });
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect([...stale(client)].sort()).toEqual([
      'chores',
      'completions',
      'householdRow',
      'members',
      'notes',
      'routineCompletions',
      'routineList',
      'subtasks',
    ]);
  });

  it('subsumes a table event that arrived in the same burst', () => {
    const client = setup();
    act(() => {
      mockHandlers.get('chore_completions')?.();
      mockJoin.current?.('SUBSCRIBED');
    });
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(stale(client)).toHaveLength(8);
  });
});
