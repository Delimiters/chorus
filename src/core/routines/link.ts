/**
 * The chore occurrence a linked routine item would tick.
 *
 * `tick_routine` is a two-row transaction and deliberately does **not** expand
 * recurrence: the client already has the projected chore occurrence on screen,
 * and SQL that re-derived its key would be a second recurrence engine for the
 * two to drift apart. So the caller has to find it, and this is the finding.
 *
 * Extracted from `RoutinesView` because the home-screen widget's drain needs
 * the same answer. Two copies of this lookup would be two chances at the bug it
 * already had once, below.
 */

import type { CivilDate } from '../civil/types';

/** What `tick_routine` needs to know about the chore half. */
export interface ChoreTickTarget {
  readonly choreId: string;
  readonly occurrenceKey: string;
  readonly dueOn: CivilDate;
}

/** The shape this reads off a projected chore occurrence, and nothing more. */
interface Projected {
  readonly choreId: string;
  readonly occurrenceKey: string;
  readonly dueOn: CivilDate;
}

/**
 * Which chore occurrence a routine tick should carry, or null for none.
 *
 * Null is a real answer and not a failure: when nothing of that chore is due
 * today, the tick is a routine tick alone. Inventing a completion for a day the
 * chore was never due would distort the expected-versus-actual figure the stats
 * screen is built on.
 *
 * **`agenda` must be everything due on the day, not what is outstanding.** The
 * first version read from `view.mine` and `view.theirs`, which hold outstanding
 * items only — and floating chores are in neither, they are grouped away
 * separately. That made un-ticking silently asymmetric: your tick completed the
 * chore, which removed the occurrence from those lists, so the un-tick found
 * nothing, passed no chore to the RPC, and left the chore completed with
 * nothing on screen to say so. A chore linked to a floating schedule never
 * ticked at all, in either direction.
 */
export function linkedChoreTarget(
  agenda: readonly Projected[],
  linkedChoreId: string | null,
  on: CivilDate,
): ChoreTickTarget | null {
  if (linkedChoreId === null) return null;
  const dueToday = agenda.find((occ) => occ.choreId === linkedChoreId && occ.dueOn === on);
  if (dueToday === undefined) return null;
  return {
    choreId: dueToday.choreId,
    occurrenceKey: dueToday.occurrenceKey,
    dueOn: dueToday.dueOn,
  };
}
