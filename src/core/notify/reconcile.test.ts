/**
 * The reminder diff.
 *
 * The thing being replaced was deliberately blunt — cancel the whole queue,
 * write the plan back — and the comment defending it named the right risk: a
 * diff whose failure mode is a reminder that fires for something already done.
 * So the tests here are mostly about that one failure, from both sides: a
 * reminder that should have gone and did not, and a reminder that changed and
 * was not rewritten.
 */

import { civilDate } from '../civil/date';
import type { CivilTime } from '../civil/types';
import type { PlannedReminder } from './plan';
import { isEmptyDelta, reminderDelta } from './reconcile';

const at = (time: string) => time as CivilTime;

function reminder(id: string, overrides: Partial<PlannedReminder> = {}): PlannedReminder {
  return {
    id,
    choreId: 'dishes',
    title: 'Dishes',
    body: 'Due today',
    onDate: civilDate('2026-03-16'),
    atTime: at('09:00'),
    ...overrides,
  };
}

describe('with no record of what is queued', () => {
  it('asks for the queue to be cleared and the whole plan written', () => {
    const plan = [reminder('a'), reminder('b')];
    expect(reminderDelta(null, plan)).toEqual({
      cancel: [],
      schedule: plan,
      clearFirst: true,
    });
  });

  it('still asks for the clear when the plan is empty', () => {
    const delta = reminderDelta(null, []);
    expect(delta.clearFirst).toBe(true);
    // An empty plan with an unknown queue is the one case where there is
    // nothing to write and plenty to remove.
    expect(isEmptyDelta(delta)).toBe(false);
  });
});

describe('from one plan to the next', () => {
  it('does nothing when nothing changed', () => {
    const plan = [reminder('a'), reminder('b')];
    const delta = reminderDelta(plan, [reminder('a'), reminder('b')]);
    expect(delta).toEqual({ cancel: [], schedule: [], clearFirst: false });
    expect(isEmptyDelta(delta)).toBe(true);
  });

  /**
   * The tick, which is the whole point of the file.
   *
   * Three reminders queued, one chore ticked, one reminder leaves the plan.
   * The old transport answered this with a cancel-all and three fresh writes.
   */
  it('cancels only the reminder that left the plan', () => {
    const before = [reminder('a'), reminder('b'), reminder('c')];
    const delta = reminderDelta(before, [reminder('a'), reminder('c')]);
    expect(delta.cancel).toEqual(['b']);
    expect(delta.schedule).toEqual([]);
    expect(delta.clearFirst).toBe(false);
  });

  it('schedules only the reminder that joined the plan', () => {
    const delta = reminderDelta([reminder('a')], [reminder('a'), reminder('b')]);
    expect(delta.cancel).toEqual([]);
    expect(delta.schedule.map((r) => r.id)).toEqual(['b']);
  });

  it('cancels everything when the plan empties', () => {
    const delta = reminderDelta([reminder('a'), reminder('b')], []);
    expect(delta.cancel).toEqual(['a', 'b']);
    expect(delta.schedule).toEqual([]);
    // Not a clear: the record is known, so the ids are known, and cancelling
    // two is cheaper than clearing a queue that may hold a keep-alive.
    expect(delta.clearFirst).toBe(false);
  });

  it('is deterministic in the order it cancels', () => {
    const before = [reminder('a'), reminder('b'), reminder('c'), reminder('d')];
    expect(reminderDelta(before, [reminder('b')]).cancel).toEqual(['a', 'c', 'd']);
  });
});

/**
 * Each field of the comparison key, one at a time.
 *
 * Every one of these goes red if its field is dropped from `shapeOf`, which is
 * the only way to be sure the key is complete. An incomplete key is not a
 * missed optimisation — it is a reminder that goes on saying the wrong thing,
 * because the stale one is left queued and nothing ever rewrites it.
 */
describe('a reminder that changed under the same id', () => {
  const cases: readonly [string, Partial<PlannedReminder>][] = [
    ['its date', { onDate: civilDate('2026-03-17') }],
    ['its time', { atTime: at('18:30') }],
    ['its title', { title: 'Washing up' }],
    ['its body', { body: 'Overdue by two days' }],
    ['the chore it opens', { choreId: 'bins' }],
    ['whether it breaks through Focus', { insistent: true }],
  ];

  it.each(cases)('is rewritten when %s moved', (_label, change) => {
    const delta = reminderDelta([reminder('a')], [reminder('a', change)]);
    expect(delta.schedule.map((r) => r.id)).toEqual(['a']);
    /*
     * Not cancelled first. Writing under an existing identifier replaces it,
     * so a cancel would be a second native call and a window in which the
     * reminder does not exist.
     */
    expect(delta.cancel).toEqual([]);
  });

  it('treats an absent insistent flag as quiet rather than as a change', () => {
    const quiet = reminder('a');
    const explicit = reminder('a', { insistent: false });
    expect(reminderDelta([quiet], [explicit]).schedule).toEqual([]);
    expect(reminderDelta([explicit], [quiet]).schedule).toEqual([]);
  });
});

describe('a plan that both gains and loses', () => {
  it('reports each side separately', () => {
    const before = [reminder('a'), reminder('b', { atTime: at('07:00') })];
    const next = [reminder('b', { atTime: at('08:00') }), reminder('c')];
    const delta = reminderDelta(before, next);
    expect(delta.cancel).toEqual(['a']);
    expect(delta.schedule.map((r) => r.id)).toEqual(['b', 'c']);
  });

  /**
   * Non-vacuity, stated as a test.
   *
   * Every assertion above compares arrays, and two empty arrays compare equal —
   * the shape of the property that compared nothing in 93.8% of runs and is
   * written up in AGENTS.md. This one asserts the fixtures reach the branches:
   * a diff that always returned `{cancel: [], schedule: []}` would pass several
   * of the tests above and fail here.
   */
  it('is reached by fixtures that are not empty', () => {
    const delta = reminderDelta([reminder('a')], [reminder('b')]);
    expect(delta.cancel.length).toBeGreaterThan(0);
    expect(delta.schedule.length).toBeGreaterThan(0);
  });
});
