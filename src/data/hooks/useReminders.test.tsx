/**
 * What the reminder sync does to the operating system's queue, and when.
 *
 * There was no test file here at all, which is how the first version of the
 * queue diff shipped with a cold start that **wiped every pending reminder**.
 * The mechanism is worth stating because it is invisible from either side on
 * its own: on mount the occurrence queries have not resolved, so the plan is
 * `[]`; the record of what is queued is `null` for "unknown"; and
 * `reminderDelta(null, [])` correctly asks for the whole queue to be cleared
 * and nothing written back. Launch the app offline, or swipe it away a second
 * after opening it, and the queue was empty with nothing to restore it.
 *
 * The blunt reconcile it replaced was immune by accident: `written` started as
 * the empty string and so did the fingerprint of an empty plan, so the effect
 * returned early.
 *
 * Every test here drives the debounce with fake timers, because the thing being
 * asserted is almost always *that nothing happened*.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { ProjectedOccurrence } from '@/core/occurrence/types';
import type { ReminderDelta } from '@/core/notify/reconcile';
import { DEFAULT_POLICY, type ReminderPolicy } from '@/core/notify/plan';

/** Every delta handed to the transport, in order. */
const mockApplied: ReminderDelta[] = [];

/**
 * Holds the next `apply` open, so a newer settle can overtake it.
 *
 * **This is the only way to reproduce the real failure**, and the first draft of
 * this file did not: it made `apply` *return* false, which models a run that
 * reported itself abandoned without anything having overtaken it — and in that
 * state the buggy and the fixed code behave identically. The bug needs a second
 * run to start while the first is suspended, which needs a suspended first run.
 *
 * `return stillCurrent?.()` at the end is faithful to the real transport: it
 * checks between native calls and stops when it has been overtaken.
 */
const mockHold: { arm: boolean; release: (() => void) | null } = {
  arm: false,
  release: null,
};

jest.mock('../notifications', () => ({
  notificationsAvailable: true,
  localTransport: {
    ensurePermission: jest.fn(async () => true),
    apply: jest.fn(async (delta: ReminderDelta, stillCurrent?: () => boolean) => {
      mockApplied.push(delta);
      if (mockHold.arm) {
        mockHold.arm = false;
        await new Promise<void>((resolve) => {
          mockHold.release = resolve;
        });
        return stillCurrent?.() ?? true;
      }
      return true;
    }),
    cancelAll: jest.fn(async () => undefined),
  },
}));

/*
 * The two projections the planner reads, behind mutable state so a test can
 * decide whether they have loaded. `isLoading` is the whole subject of the
 * first describe block.
 */
const mockChores = {
  items: [] as unknown[],
  chores: [] as unknown[],
  isLoading: true,
  error: null as Error | null,
};
const mockRoutines = {
  occurrences: [] as unknown[],
  isLoading: true,
  error: null as Error | null,
};

jest.mock('./useOccurrences', () => ({
  quantiseWindow: () => ({ start: '2026-03-15', end: '2026-04-18' }),
  useOccurrences: () => mockChores,
}));

jest.mock('./useRoutines', () => ({
  useRoutineDay: () => mockRoutines,
}));

const mockHousehold = { data: undefined as unknown };
/** The roster, for the housemate names the watch report is worded from. */
const mockMembers = { data: [] as { userId: string; displayName: string }[] };
jest.mock('./useHousehold', () => ({
  useHousehold: () => mockHousehold,
  useMembers: () => mockMembers,
}));

jest.mock('@/stores/sessionStore', () => ({
  useUserId: () => 'me',
  useActiveHouseholdId: () => 'house-1',
}));

jest.mock('../today', () => ({ useToday: () => '2026-03-16' }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useReminderSync } = require('./useReminders') as typeof import('./useReminders');

const POLICY: ReminderPolicy = DEFAULT_POLICY;

/**
 * A chore occurrence that actually yields a reminder.
 *
 * The first draft of this file ran every test against an empty plan, which made
 * the two "overtaken" cases vacuous: `reminderDelta([], [])` is empty, so no
 * second pass was ever armed and the assertions were about a remount's fresh
 * ref rather than about the record. A plan with something in it is what lets a
 * baseline be non-null in the first place.
 *
 * Due two days out, so the "already past" guard cannot drop it.
 */
const occurrence = (choreId: string): ProjectedOccurrence =>
  ({
    choreId,
    choreTitle: choreId,
    occurrenceKey: `v1:${choreId}:2026-03-18:0:-`,
    dueOn: '2026-03-18',
    flexibleFrom: '2026-03-18',
    flexibleUntil: '2026-03-18',
    periodKey: '2026-03-18',
    slot: 0,
    subject: null,
    occurrenceIndex: 0,
    status: 'due',
    assignee: { kind: 'member', memberId: 'me', turn: 0 },
    timesOfDay: [],
    completedOn: null,
    completedBy: null,
    daysLate: 0,
    rescheduled: false,
    originalDueOn: null,
    displaced: false,
  }) as unknown as ProjectedOccurrence;

function Probe() {
  useReminderSync({ policy: POLICY, enabled: true });
  return null;
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}
  >
    {children}
  </QueryClientProvider>
);

/** Past the 750ms debounce, and past the awaits inside it. */
const settle = async () => {
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
  await act(async () => {
    await Promise.resolve();
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  mockApplied.length = 0;
  mockHold.arm = false;
  mockHold.release = null;
  mockChores.items = [];
  mockChores.chores = [];
  mockChores.isLoading = true;
  mockChores.error = null;
  mockRoutines.occurrences = [];
  mockRoutines.isLoading = true;
  mockRoutines.error = null;
  mockHousehold.data = undefined;
  mockMembers.data = [];
});

afterEach(async () => {
  // Nothing left suspended between tests.
  mockHold.release?.();
  mockHold.release = null;
  await act(async () => {
    await Promise.resolve();
  });
  jest.useRealTimers();
});

const loaded = () => {
  mockHousehold.data = { timeZone: 'UTC', weekStartsOn: 0, dayStartsAtHour: 4 };
  mockChores.isLoading = false;
  mockRoutines.isLoading = false;
};

describe('before the day has loaded', () => {
  /**
   * The regression this file exists for. `apply` must not be called at all —
   * an empty plan from an unloaded query is not a statement that there are no
   * reminders, and clearing the queue on it is unrecoverable until a launch
   * that loads.
   */
  it('does not touch the queue while the chore query is still running', async () => {
    mockHousehold.data = { timeZone: 'UTC', weekStartsOn: 0, dayStartsAtHour: 4 };
    mockRoutines.isLoading = false;
    mockChores.isLoading = true;

    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toEqual([]);
  });

  it('does not touch the queue while the routine query is still running', async () => {
    mockHousehold.data = { timeZone: 'UTC', weekStartsOn: 0, dayStartsAtHour: 4 };
    mockChores.isLoading = false;
    mockRoutines.isLoading = true;

    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toEqual([]);
  });

  /**
   * The household row carries the time zone and the day break, which decide
   * which civil date every reminder lands on. Planning against the `'UTC'`
   * fallback and then replanning when the real zone arrives would schedule, and
   * then move, every reminder in the queue.
   */
  it('does not touch the queue before the household settings arrive', async () => {
    mockChores.isLoading = false;
    mockRoutines.isLoading = false;
    mockHousehold.data = undefined;

    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toEqual([]);
  });

  /**
   * **An errored query is not a loaded one, and `isLoading` does not say so.**
   *
   * TanStack sets `isLoading` false once a query *fails*, leaving `data`
   * undefined and the projection `[]`. So a transient failure on one of the
   * five reads behind `useOccurrences` reaches exactly the state the three
   * assertions above are about — with `isLoading` false — and the first
   * version of the gate let it through and cleared the queue.
   *
   * The fixture is the discriminating one: everything *has* loaded except that
   * one read failed.
   */
  it('does not touch the queue when a projection query failed', async () => {
    mockHousehold.data = { timeZone: 'UTC', weekStartsOn: 0, dayStartsAtHour: 4 };
    mockChores.isLoading = false;
    mockRoutines.isLoading = false;
    mockChores.error = new Error('503');

    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toEqual([]);
  });

  it('does not touch the queue when the routine query failed', async () => {
    mockHousehold.data = { timeZone: 'UTC', weekStartsOn: 0, dayStartsAtHour: 4 };
    mockChores.isLoading = false;
    mockRoutines.isLoading = false;
    mockRoutines.error = new Error('503');

    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toEqual([]);
  });

  /**
   * Non-vacuity: the harness really can reach the transport, so the
   * assertions above are about the gate and not about a broken mock.
   */
  it('touches it as soon as everything has', async () => {
    loaded();
    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toHaveLength(1);
  });
});

describe('once the day has loaded', () => {
  /**
   * An empty plan from a *loaded* day is a real statement, and clearing the
   * queue is the right answer to it: it is how a queue left over from
   * yesterday, or from before a chore was archived, gets emptied.
   */
  it('clears a stale queue when there is genuinely nothing to schedule', async () => {
    loaded();
    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied[0]).toEqual({ cancel: [], schedule: [], clearFirst: true });
  });

  it('does not ask again when nothing has changed', async () => {
    loaded();
    render(<Probe />, { wrapper });
    await settle();
    await settle();

    expect(mockApplied).toHaveLength(1);
  });
});

describe('a plan with something in it', () => {
  /**
   * Non-vacuity for everything below: the harness really does produce
   * reminders, so a delta can carry a cancellation rather than only a clear.
   */
  it('schedules what the planner produced', async () => {
    loaded();
    mockChores.items = [occurrence('dishes')];
    render(<Probe />, { wrapper });
    await settle();

    expect(mockApplied).toHaveLength(1);
    expect(mockApplied[0]?.schedule.length).toBeGreaterThan(0);
    expect(mockApplied[0]?.clearFirst).toBe(true);
  });

  it('cancels only what left the plan', async () => {
    loaded();
    mockChores.items = [occurrence('dishes'), occurrence('bins')];
    const view = render(<Probe />, { wrapper });
    await settle();

    mockChores.items = [occurrence('dishes')];
    await act(async () => {
      view.rerender(<Probe />);
    });
    await settle();

    expect(mockApplied).toHaveLength(2);
    const second = mockApplied[1] as ReminderDelta;
    expect(second.clearFirst).toBe(false);
    expect(second.cancel.length).toBeGreaterThan(0);
    expect(second.schedule).toEqual([]);
  });
});

describe('a write that was overtaken', () => {
  /**
   * **The record goes back to "unknown", so the next pass rewrites the queue.**
   *
   * `apply` returns false when a newer settle overtook it mid-loop, which
   * leaves the OS queue in a state no plan describes. The first version of this
   * recorded `applied ? plan : null` — a branch that could never be taken,
   * because the generation check above it returned first. The record then
   * claimed a reminder was queued that had already been cancelled, the next
   * delta was computed from that wrong baseline, and the reminder was never
   * rescheduled for the rest of the session.
   *
   * The fix is blunter than a return value: the record is cleared *before* the
   * first native call and restored only when the whole delta landed. So this
   * asserts the observable consequence — the following pass asks for a clear
   * rather than a diff.
   */
  /**
   * Three passes, and the third is the assertion.
   *
   * One: a clean write, so the record holds two reminders. Two: a write that is
   * abandoned part-way, which leaves the OS queue in a state no plan describes.
   * Three: whatever the hook does next, which **must** be a full rewrite rather
   * than a diff against the baseline the abandoned run disturbed.
   *
   * `rerender`, not a second `render`: a fresh mount gets a fresh `written` ref,
   * which is null, so a remount asks for a clear whether the abandonment was
   * handled or not. That is the vacuous shape the first draft of this test had.
   */
  /**
   * The exact sequence, because nothing simpler reproduces it.
   *
   * 1. A clean write. The record holds reminders for `dishes` and `bins`.
   * 2. `bins` leaves the plan, so the delta is a cancellation. This write is
   *    **held open** — it has reached the OS but not finished.
   * 3. `bins` comes back.
   *
   * With the record cleared before the write starts, step 3 sees "unknown" and
   * rewrites the queue, which restores `bins`.
   *
   * With the record left intact — the version where the repair branch could
   * never be reached, because the generation check returned first — step 3
   * computes `reminderDelta(P1, P1)`, finds it empty, and asks the OS for
   * nothing. `bins`' reminder was cancelled by the held run and never comes
   * back for the rest of the session. The *number* of writes is the
   * discriminator, which is why it is asserted rather than the delta alone.
   */
  it('leaves the next pass asking for a full rewrite', async () => {
    loaded();
    mockChores.items = [occurrence('dishes'), occurrence('bins')];
    const view = render(<Probe />, { wrapper });
    await settle();
    expect(mockApplied).toHaveLength(1);

    // Two: the plan shrinks and the write hangs part-way.
    mockHold.arm = true;
    mockChores.items = [occurrence('dishes')];
    await act(async () => {
      view.rerender(<Probe />);
    });
    await settle();
    expect(mockApplied).toHaveLength(2);
    expect(mockApplied[1]?.cancel.length).toBeGreaterThan(0);

    // Three: the plan grows back while that write is still suspended.
    mockChores.items = [occurrence('dishes'), occurrence('bins')];
    await act(async () => {
      view.rerender(<Probe />);
    });
    await settle();

    expect(mockApplied).toHaveLength(3);
    expect(mockApplied[2]?.clearFirst).toBe(true);

    // And the held run, released after being overtaken, changes nothing.
    await act(async () => {
      mockHold.release?.();
      await Promise.resolve();
    });
    expect(mockApplied).toHaveLength(3);
  });

  /**
   * The mirror, and the one that makes the test above mean something.
   *
   * The same three passes with no abandonment: the third is an ordinary diff,
   * not a rewrite. Without this, "the third pass asked for a clear" would be
   * the hook's ordinary behaviour rather than the consequence of the
   * abandonment.
   */
  it('does not happen after writes that completed', async () => {
    loaded();
    mockChores.items = [occurrence('dishes'), occurrence('bins')];
    const view = render(<Probe />, { wrapper });
    await settle();

    mockChores.items = [occurrence('dishes')];
    await act(async () => {
      view.rerender(<Probe />);
    });
    await settle();

    mockChores.items = [occurrence('dishes'), occurrence('bins')];
    await act(async () => {
      view.rerender(<Probe />);
    });
    await settle();

    expect(mockApplied).toHaveLength(3);
    expect(mockApplied[2]?.clearFirst).toBe(false);
    expect(mockApplied[2]?.schedule.length).toBeGreaterThan(0);
  });

  it('asks the OS for nothing when a re-render changes no reminder', async () => {
    loaded();
    mockChores.items = [occurrence('dishes')];
    const view = render(<Probe />, { wrapper });
    await settle();
    expect(mockApplied).toHaveLength(1);

    // A new array, same contents: the planner memo re-runs, the delta is empty.
    mockChores.items = [occurrence('dishes')];
    await act(async () => {
      view.rerender(<Probe />);
    });
    await settle();

    expect(mockApplied).toHaveLength(1);
  });
});
