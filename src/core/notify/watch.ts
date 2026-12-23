/**
 * Telling you how your housemate's routine is going.
 *
 * Jake: *"I need some way of being notified about it so that I can hold her
 * accountable and make sure she actually did it."*
 *
 * ## Why this needs no new permission, and cannot be misused into one
 *
 * It plans from the occurrences the phone already holds, and a housemate's
 * routine items reach a phone **only when they have shared them**:
 * `share_routine` on `household_members` is theirs to set, and the RLS policy
 * on `routine_items` returns nothing without it. So with sharing off, the
 * projector sees none of their items, this planner receives none, and the
 * switch produces nothing at all. The database decides who can be watched, not
 * this file — which is the only arrangement worth having, because the
 * alternative is a setting on one phone that reports on another person.
 *
 * In the household this was built for it is already on, which is why the feature
 * was buildable without a migration.
 *
 * ## One notification per bucket, today only, after a grace window
 *
 * Not one per item: her routine is twenty-nine items and the point is to know
 * whether a part of the day went well, not to be read a list. Not tomorrow's
 * either — "four outstanding" about a morning that has not happened is noise,
 * and planning three days of it would cost twelve slots to say nothing.
 *
 * Pure and `Date`-free like the rest of `core`.
 */

import { addDays, compareCivil } from '../civil/date';
import type { CivilDate, CivilTime } from '../civil/types';
import { BUCKETS, describeBucket, fallsOnNextCalendarDay } from '../routines/buckets';
import type { TimeBucket } from '../routines/buckets';
import type { RoutineOccurrence } from '../routines/project';
import type { PlannedReminder, ReminderPolicy } from './plan';

/**
 * Minutes after their bucket reminder before you are told how it went.
 *
 * Three hours, which is after the last rung of `BUCKET_NAG_OFFSETS` (two hours)
 * has had an hour to work. Earlier would be asking you to chase something they
 * are still being nudged about, which turns a support into a race.
 */
export const WATCH_GRACE_MINUTES = 180;

/** Distinct from every other id, because the transport schedules by id. */
const WATCH_PREFIX = 'routine-watch:';

/** Adds minutes to a wall-clock time, reporting the day it spills into. */
function shift(atTime: CivilTime, minutes: number): { atTime: CivilTime; dayShift: number } {
  const [hh, mm] = atTime.split(':').map(Number) as [number, number];
  const total = hh * 60 + mm + minutes;
  const dayShift = Math.floor(total / (24 * 60));
  const within = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = String(Math.floor(within / 60)).padStart(2, '0');
  const m = String(within % 60).padStart(2, '0');
  return { atTime: `${h}:${m}` as CivilTime, dayShift };
}

export interface WatchInput {
  /**
   * Every projected routine occurrence the phone can see, **including other
   * people's**. Theirs are present only when they share; see the header.
   */
  readonly occurrences: readonly RoutineOccurrence[];
  readonly today: CivilDate;
  /** Whose phone this is. Their own items are not what this is about. */
  readonly userId: string;
  readonly policy: ReminderPolicy;
  /** Owner id to display name, for the wording. Unknown ids are skipped. */
  readonly names: Readonly<Record<string, string>>;
}

/**
 * One reminder per housemate per bucket that still has work in it.
 *
 * Nothing is planned for a bucket that is already clear, which is what makes
 * this bearable to live with: on a day that went well, it says nothing.
 *
 * **The count is fixed when this is planned, not when it fires**, and here that
 * matters more than anywhere else in the notification layer, because a stale
 * count is an accusation. If she clears the bucket at half past seven, this
 * phone cancels the notification the next time it re-plans — which realtime
 * makes prompt while the phone is awake, since `routine_completions` is
 * subscribed and a tick invalidates it. Asleep in a pocket, iOS will deliver
 * the stale number. The settings copy says so plainly rather than leaving
 * somebody to discover it by being told off for nothing.
 */
export function planRoutineWatch(input: WatchInput): readonly PlannedReminder[] {
  const { occurrences, today, userId, policy, names } = input;
  if (!policy.enabled || !policy.watchHousemateRoutine) return [];

  /** Owner → bucket → outstanding and total, for today only. */
  const tally = new Map<string, Map<TimeBucket, { outstanding: number; total: number }>>();

  for (const occ of occurrences) {
    // Not your own: you are already being reminded about those.
    if (occ.ownerId === userId) continue;
    if (compareCivil(occ.dueOn, today) !== 0) continue;
    if (names[occ.ownerId] === undefined) continue;

    const byBucket = tally.get(occ.ownerId) ?? new Map();
    const cell = byBucket.get(occ.bucket) ?? { outstanding: 0, total: 0 };
    cell.total += 1;
    if (occ.status !== 'completed') cell.outstanding += 1;
    byBucket.set(occ.bucket, cell);
    tally.set(occ.ownerId, byBucket);
  }

  const planned: PlannedReminder[] = [];

  /*
   * Owners in a stable order, and buckets in the day's own order, so two runs
   * over the same input produce the same list. Map iteration order would be
   * insertion order, which depends on how the projector happened to emit.
   */
  for (const ownerId of [...tally.keys()].sort()) {
    const byBucket = tally.get(ownerId);
    if (byBucket === undefined) continue;

    for (const bucket of BUCKETS) {
      const cell = byBucket.get(bucket);
      // Nothing to say about a bucket with nothing in it, and nothing to say
      // about one that is finished — which is most of the point.
      if (cell === undefined || cell.outstanding === 0) continue;

      const { atTime, dayShift } = shift(policy.bucketTimes[bucket], WATCH_GRACE_MINUTES);
      /*
       * Their bucket's own date first — Night's reminder may be set past
       * midnight and so belong to the next calendar day — and then whatever the
       * grace window spills into on top of it.
       */
      const baseShift = fallsOnNextCalendarDay(policy.bucketTimes[bucket]) ? 1 : 0;
      const onDate = addDays(today, baseShift + dayShift);

      planned.push({
        id: `${WATCH_PREFIX}${ownerId}:${bucket}:${today}`,
        /*
         * The bucket, so tapping it opens the day. Not an item id: this is
         * about several things, and about somebody else's.
         */
        choreId: bucket,
        title: `${names[ownerId] as string} — ${describeBucket(bucket).toLowerCase()} routine`,
        body:
          cell.outstanding === cell.total
            ? `None of ${String(cell.total)} done yet`
            : `${String(cell.outstanding)} of ${String(cell.total)} still to do`,
        onDate,
        atTime,
        /**
         * **Loud, and asked for by name.**
         *
         * It was quiet in the first version, on the reasoning that a report
         * about somebody else which breaks through Focus is the version of this
         * feature that gets the whole app muted. Jake: *"The report to me needs
         * to be loud."* His phone, his call, and the reasoning was put to him
         * before he made it.
         *
         * It is the one Time Sensitive notification in the app that is not a
         * request to do something yourself, which is worth knowing if the app's
         * alerts ever start getting swiped away unread.
         */
        insistent: true,
      });
    }
  }

  return planned;
}
