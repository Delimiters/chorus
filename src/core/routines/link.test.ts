/**
 * Finding the chore a linked routine item ticks.
 *
 * Small, and it has already been wrong once in a way nothing caught: it read
 * from the outstanding lists rather than from everything due, so a tick removed
 * the occurrence from the list the un-tick then searched. The un-tick passed no
 * chore to the RPC and the chore stayed completed with nothing on screen saying
 * so — and a chore on a floating schedule, which is in neither list, never
 * ticked in either direction.
 *
 * Which is why the fixtures here are shaped like the *whole* day.
 */

import { civilDate } from '../civil/date';
import type { CivilDate } from '../civil/types';
import { linkedChoreTarget } from './link';

const TODAY = civilDate('2026-03-16');
const YESTERDAY = civilDate('2026-03-15');

const occ = (choreId: string, dueOn: CivilDate = TODAY) => ({
  choreId,
  occurrenceKey: `v1:${choreId}:${dueOn}`,
  dueOn,
});

describe('linkedChoreTarget', () => {
  it('finds the occurrence of the linked chore due that day', () => {
    expect(linkedChoreTarget([occ('bins'), occ('dishes')], 'dishes', TODAY)).toEqual({
      choreId: 'dishes',
      occurrenceKey: `v1:dishes:${TODAY}`,
      dueOn: TODAY,
    });
  });

  it('is null when the item links to nothing', () => {
    expect(linkedChoreTarget([occ('dishes')], null, TODAY)).toBeNull();
  });

  /**
   * A real answer, not a failure. The routine tick still happens; only the
   * chore half is skipped, because a completion invented for a day the chore
   * was never due would distort the stats screen's expected-versus-actual.
   */
  it('is null when nothing of that chore is due that day', () => {
    expect(linkedChoreTarget([occ('bins')], 'dishes', TODAY)).toBeNull();
  });

  it('does not reach into another day', () => {
    // The projector is handed a window of whole weeks, so neighbouring days
    // are ordinarily present in this array.
    expect(linkedChoreTarget([occ('dishes', YESTERDAY)], 'dishes', TODAY)).toBeNull();
  });

  /**
   * A chore that is already completed is still the right target.
   *
   * This is the un-tick direction, and the reason the caller must pass
   * everything due rather than what is outstanding. The fixture deliberately
   * contains nothing else: with an outstanding-only list this would be empty
   * and the assertion would be about `null`.
   */
  it('finds a chore whose occurrence is already finished', () => {
    expect(linkedChoreTarget([occ('dishes')], 'dishes', TODAY)?.occurrenceKey).toBe(
      `v1:dishes:${TODAY}`,
    );
  });

  it('takes the first occurrence when a chore produces more than one that day', () => {
    /*
     * Reachable: an `everyone` chore fans out to one occurrence per member, so
     * two rows share a chore id and a due date. Either is a defensible target
     * and taking the first is what the screen already did; what matters is that
     * the answer is deterministic rather than depending on array order
     * somewhere upstream.
     */
    const first = { choreId: 'dishes', occurrenceKey: 'a', dueOn: TODAY };
    const second = { choreId: 'dishes', occurrenceKey: 'b', dueOn: TODAY };
    expect(linkedChoreTarget([first, second], 'dishes', TODAY)?.occurrenceKey).toBe('a');
  });

  it('is null against an empty day', () => {
    expect(linkedChoreTarget([], 'dishes', TODAY)).toBeNull();
  });
});
