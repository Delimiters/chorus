/**
 * Turning a civil date and time into the instant a notification fires.
 *
 * The one place in the app allowed to build a `Date` from a due date, and
 * therefore the one place the whole civil-date discipline can be undone by a
 * one-character mistake. `new Date('2026-07-30')` parses as UTC midnight and
 * `new Date(2026, 6, 30)` as local midnight; picking the wrong one moves every
 * reminder by up to a day, in one direction for half the world.
 */

import * as Notifications from 'expo-notifications';

import { reminderDelta } from '@/core/notify/reconcile';
import { fireAt, localTransport } from './notifications';

describe('fireAt', () => {
  it('builds the instant in the device’s own zone', () => {
    const when = fireAt('2026-07-30', '09:00');
    // Read back with local getters: whatever zone the runner is in, nine in the
    // morning has to be nine in the morning.
    expect(when.getFullYear()).toBe(2026);
    expect(when.getMonth()).toBe(6); // July, zero-based
    expect(when.getDate()).toBe(30);
    expect(when.getHours()).toBe(9);
    expect(when.getMinutes()).toBe(0);
  });

  it('does not drift a day, whatever the runner’s offset', () => {
    // The failure this guards: string parsing would make this UTC midnight,
    // which is the previous evening anywhere west of Greenwich.
    const when = fireAt('2026-01-01', '00:30');
    expect(when.getDate()).toBe(1);
    expect(when.getMonth()).toBe(0);
    expect(when.getHours()).toBe(0);
  });

  it('handles an evening time', () => {
    const when = fireAt('2026-12-25', '19:45');
    expect(when.getHours()).toBe(19);
    expect(when.getMinutes()).toBe(45);
  });

  it('lands on the right day at the end of a month', () => {
    const when = fireAt('2026-02-28', '23:59');
    expect(when.getMonth()).toBe(1);
    expect(when.getDate()).toBe(28);
  });

  it('carries no seconds, so reminders do not fire at odd-looking times', () => {
    const when = fireAt('2026-07-30', '09:00');
    expect(when.getSeconds()).toBe(0);
    expect(when.getMilliseconds()).toBe(0);
  });
});

describe('what reaches the operating system', () => {
  /*
   * The line that makes a nagging chore audible had no test at all: a review
   * stripped both `sound` and `interruptionLevel` from the content and all 293
   * tests in `src/data` and `src/core/notify` stayed green. Every other test in
   * that change stopped at `insistent: true` on the planner's output, which is
   * the half that was already covered.
   */
  const scheduled: { id: string; content: Record<string, unknown> }[] = [];

  /** A whole plan written from nothing, which is what a cold start asks for. */
  const freshPlan = (...plan: unknown[]) => reminderDelta(null, plan as never);

  beforeEach(() => {
    scheduled.length = 0;
    jest.spyOn(Notifications, 'cancelAllScheduledNotificationsAsync').mockResolvedValue();
    jest.spyOn(Notifications, 'cancelScheduledNotificationAsync').mockResolvedValue();
    jest.spyOn(Notifications, 'scheduleNotificationAsync').mockImplementation(async (request) => {
      const r = request as unknown as { identifier: string; content: Record<string, unknown> };
      scheduled.push({ id: r.identifier, content: r.content });
      return r.identifier;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  const reminder = (over: Record<string, unknown> = {}) => ({
    id: 'r1',
    choreId: 'dishes',
    title: 'Dishes',
    body: 'due today',
    // Far enough ahead that the "already past" guard does not drop it.
    onDate: '2099-01-01',
    atTime: '09:00',
    ...over,
  });

  it('asks for sound and Time Sensitive on a nagging reminder', async () => {
    await localTransport.apply(freshPlan(reminder({ insistent: true })));

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.content.sound).toBe('default');
    expect(scheduled[0]?.content.interruptionLevel).toBe('timeSensitive');
  });

  it('leaves an ordinary reminder silent and ordinary', async () => {
    /*
     * The other half, and the one that matters more: a chore app that pings all
     * day is a chore app with notifications switched off. `critical` is absent
     * too — it overrides the silent switch and needs Apple's approval, granted
     * to medical and safety apps.
     */
    await localTransport.apply(freshPlan(reminder()));

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.content.sound).toBeUndefined();
    expect(scheduled[0]?.content.interruptionLevel).toBeUndefined();
  });

  it('carries each reminder its own chore id, so a tap opens the right thing', async () => {
    /*
     * The two chore ids differ on purpose. The first version of this test gave
     * both reminders `dishes`, which made it pass against
     * `choreId: plan[0].choreId` — it proved a chore id was carried, not that
     * each reminder carried its own. One shared fixture value is the whole
     * mechanism behind the vacuous tests listed in WHERE-THINGS-STAND.md.
     */
    await localTransport.apply(
      freshPlan(
        reminder({ id: 'a', choreId: 'dishes' }),
        reminder({ id: 'b', choreId: 'litter', insistent: true }),
      ),
    );

    expect(scheduled.map((s) => (s.content.data as { choreId: string }).choreId)).toEqual([
      'dishes',
      'litter',
    ]);
  });
});

/**
 * What one tick costs the operating system.
 *
 * This is the half of the change that the pure diff cannot prove: that the
 * transport carries out a small delta with a small number of native calls, and
 * in particular that it does **not** reach for `cancelAllScheduledNotifications`
 * when it knows exactly which identifier to withdraw.
 */
describe('applying a delta rather than rewriting the queue', () => {
  const scheduled: string[] = [];
  const cancelled: string[] = [];
  let clearedAll = 0;

  beforeEach(() => {
    scheduled.length = 0;
    cancelled.length = 0;
    clearedAll = 0;
    jest
      .spyOn(Notifications, 'cancelAllScheduledNotificationsAsync')
      .mockImplementation(async () => {
        clearedAll += 1;
      });
    jest
      .spyOn(Notifications, 'cancelScheduledNotificationAsync')
      .mockImplementation(async (id: string) => {
        cancelled.push(id);
      });
    jest.spyOn(Notifications, 'scheduleNotificationAsync').mockImplementation(async (request) => {
      const r = request as unknown as { identifier: string };
      scheduled.push(r.identifier);
      return r.identifier;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  const reminder = (id: string, over: Record<string, unknown> = {}) =>
    ({
      id,
      choreId: 'dishes',
      title: 'Dishes',
      body: 'due today',
      onDate: '2099-01-01',
      atTime: '09:00',
      ...over,
    }) as never;

  it('ticking one chore costs one cancellation and no writes', async () => {
    const before = [reminder('a'), reminder('b'), reminder('c')];
    const applied = await localTransport.apply(
      reminderDelta(before, [reminder('a'), reminder('c')]),
    );

    expect(applied).toBe(true);
    expect(cancelled).toEqual(['b']);
    expect(scheduled).toEqual([]);
    // The whole point: the queue is not thrown away and rebuilt.
    expect(clearedAll).toBe(0);
  });

  it('clears the queue only when the previous plan is unknown', async () => {
    await localTransport.apply(reminderDelta(null, [reminder('a')]));
    expect(clearedAll).toBe(1);
    expect(scheduled).toEqual(['a']);
    expect(cancelled).toEqual([]);
  });

  it('rewrites a reminder whose wording moved, without cancelling it first', async () => {
    const applied = await localTransport.apply(
      reminderDelta([reminder('a')], [reminder('a', { body: 'overdue' })]),
    );
    expect(applied).toBe(true);
    expect(scheduled).toEqual(['a']);
    expect(cancelled).toEqual([]);
    expect(clearedAll).toBe(0);
  });

  it('drops a reminder whose time has already passed', async () => {
    await localTransport.apply(reminderDelta(null, [reminder('past', { onDate: '2020-01-01' })]));
    expect(scheduled).toEqual([]);
  });

  /**
   * An overtaken run stops **and says so**.
   *
   * The return value is what tells `useReminders` its record of the queue is no
   * longer trustworthy. Without it the hook would record a plan it had only
   * half written and never repair it — which on the old cancel-and-rewrite cost
   * one stale skip and against a diff would be permanent.
   */
  it('reports a run abandoned part-way through its cancellations', async () => {
    const before = [reminder('a'), reminder('b'), reminder('c')];
    let calls = 0;
    const applied = await localTransport.apply(reminderDelta(before, []), () => {
      calls += 1;
      return calls <= 1;
    });

    expect(applied).toBe(false);
    expect(cancelled).toEqual(['a']);
  });

  it('reports a run abandoned part-way through its writes', async () => {
    let calls = 0;
    const applied = await localTransport.apply(
      reminderDelta([], [reminder('a'), reminder('b')]),
      () => {
        calls += 1;
        return calls <= 1;
      },
    );

    expect(applied).toBe(false);
    expect(scheduled).toEqual(['a']);
  });
});

/**
 * A reminder whose new time has already passed.
 *
 * `reminderDelta` puts a reminder whose content changed under the same id into
 * `schedule` and **not** into `cancel`, because writing under an existing
 * identifier replaces it. That reasoning breaks for a rewrite the transport then
 * skips as past: nothing replaces the queued notification and nothing withdraws
 * it, so the version the person just moved away from goes off anyway.
 */
describe('a rewrite that lands in the past', () => {
  const cancelled: string[] = [];
  const scheduled: string[] = [];

  beforeEach(() => {
    cancelled.length = 0;
    scheduled.length = 0;
    jest.spyOn(Notifications, 'cancelAllScheduledNotificationsAsync').mockResolvedValue();
    jest
      .spyOn(Notifications, 'cancelScheduledNotificationAsync')
      .mockImplementation(async (id: string) => {
        cancelled.push(id);
      });
    jest.spyOn(Notifications, 'scheduleNotificationAsync').mockImplementation(async (request) => {
      const r = request as unknown as { identifier: string };
      scheduled.push(r.identifier);
      return r.identifier;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  const at = (onDate: string, atTime: string) =>
    ({
      id: 'r1',
      choreId: 'dishes',
      title: 'Dishes',
      body: 'due today',
      onDate,
      atTime,
    }) as never;

  /**
   * The scenario, in the terms it happens in: reminders are at 19:00 and the
   * person moves their reminder time back to 09:00 during the afternoon. A
   * single-time chore's identifier is its occurrence key, independent of the
   * hour, so this is one id whose content moved — not one leaving and another
   * arriving.
   */
  it('withdraws the queued notification instead of leaving it to fire', async () => {
    const before = [at('2099-01-01', '19:00')];
    const next = [at('2020-01-01', '09:00')];

    const applied = await localTransport.apply(reminderDelta(before, next));

    expect(applied).toBe(true);
    expect(scheduled).toEqual([]);
    expect(cancelled).toEqual(['r1']);
  });

  it('still writes one whose new time is in the future', async () => {
    const before = [at('2099-01-01', '19:00')];
    const next = [at('2099-01-01', '09:00')];

    await localTransport.apply(reminderDelta(before, next));

    expect(scheduled).toEqual(['r1']);
    expect(cancelled).toEqual([]);
  });
});
