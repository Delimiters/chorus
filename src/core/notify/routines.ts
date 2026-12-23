/**
 * Planning reminders for routine items, and merging them with chores.
 *
 * iOS keeps one queue. Two planners each producing up to sixty would overrun
 * it, and — worse — the transport's reconcile begins by cancelling everything,
 * so whichever ran second would erase the first's work entirely. There is
 * therefore exactly one merge, one cap and one reconcile, and this file owns
 * the first two.
 */

import { addDays, compareCivil, toEpochDay } from '../civil/date';
import type { CivilDate } from '../civil/types';
import type { ProjectedOccurrence } from '../occurrence/types';
import { describeBucket, fallsOnNextCalendarDay, type TimeBucket } from '../routines/buckets';
import type { RoutineOccurrence } from '../routines/project';
import { MAX_NAGGING_PER_DAY, nagBody, nagSteps, stepsAt } from './insist';
import { insistenceProfile } from './insistence';
import { planRoutineWatch } from './watch';
import {
  capReminders,
  keepAliveFor,
  planReminders,
  type PlannedReminder,
  type ReminderPolicy,
} from './plan';

/**
 * How far ahead routine reminders are scheduled.
 *
 * Three days, against thirty for chores. A daily routine reminding you three
 * weeks out is worthless — you open the app daily, and the keep-alive tops the
 * queue up — while planning it would cost thirty slots per item and crowd out
 * every chore reminder.
 */
export const ROUTINE_HORIZON_DAYS = 3;

/**
 * Roughly a third of the queue, kept for routines.
 *
 * Soft: unused slots are given back to chores, and vice versa. It exists so
 * that a person with a long routine cannot silence their chores, and a
 * household with many chores cannot silence a routine.
 */
export const ROUTINE_SHARE = 20;

/**
 * The routine share when the insistent mode is on.
 *
 * Measured against the routine it was built for rather than chosen round:
 * a twenty-nine-item routine costs nine timed reminders plus twelve rungs across
 * today's three buckets, then twelve a day for the two days after — forty-five.
 * A fourth bucket takes it to forty-eight.
 *
 * Chores take what is left, which on her phone is the right way round: turning
 * the mode on *is* the statement that the routine matters more than the
 * reminder about Thursday's bins. `capReminders` keeps the soonest either way,
 * so the overrun is always the furthest-out reminder rather than today's.
 */
export const INSISTENT_ROUTINE_SHARE = 48;

/**
 * Slots kept for "how is my housemate's routine going".
 *
 * At most one per bucket per housemate per day, today only — four in this
 * household, eight for a bigger one. Small enough not to need balancing against
 * anything, and reserved rather than pooled so it cannot be silently crowded
 * out: a report that sometimes does not arrive is worse than one that never
 * does, because the absence reads as "nothing outstanding".
 */
export const WATCH_SHARE = 8;

/**
 * Sixty minus the keep-alive.
 *
 * `capReminders` truncates to sixty and the keep-alive is appended afterwards,
 * so without this the queue could reach sixty-one. Still under the operating
 * system's sixty-four, but the headroom exists precisely so nothing has to
 * reason about how close to the edge it is.
 */
export const MERGE_BUDGET = 59;

/** Distinct from occurrence keys, because the transport schedules by id. */
const ITEM_PREFIX = 'routine:';
const BUCKET_PREFIX = 'routine-bucket:';

/**
 * One reminder per timed item, and one per bucket for everything untimed.
 *
 * Setting a time is a statement that the thing happens *then*, so it earns its
 * own notification. A bucket means "sometime this morning", and four items in
 * one morning do not deserve four buzzes at 05:00 — they deserve one saying
 * there are four. This is what keeps the queue affordable: a day costs at most
 * four grouped notifications plus one per timed item, rather than one per item.
 */
export function planRoutineReminders(input: {
  readonly occurrences: readonly RoutineOccurrence[];
  readonly today: CivilDate;
  readonly userId: string;
  readonly policy: ReminderPolicy;
  /**
   * Ladders already spent per date, shared with the chore planner.
   *
   * Mutated, which is unusual in `core` and is the point: `MAX_NAGGING_PER_DAY`
   * is a budget against iOS's sixty-four pending notifications, and two
   * planners each keeping their own count would spend it twice — three nagging
   * chores plus three nagging routine items is thirty-six notifications for
   * six things, which is most of the queue. One map, passed through both.
   *
   * Omitted by callers that plan routines alone, which then get the full
   * ration to themselves.
   */
  readonly naggedOn?: Map<CivilDate, number>;
}): readonly PlannedReminder[] {
  const { occurrences, today, userId, policy } = input;
  if (!policy.enabled || !policy.includeRoutines) return [];
  const naggedOn = input.naggedOn ?? new Map<CivilDate, number>();
  const dial = insistenceProfile(policy.routineInsistence);

  /*
   * The dial may shorten the horizon. At the loudest notch the extra asking is
   * paid for by planning two days instead of three — laddering the timed items
   * as well does not fit beside three days of everything else, and at that
   * notch what matters is today. See `insistence.ts`.
   */
  const horizonEnd = addDays(today, Math.min(ROUTINE_HORIZON_DAYS, dial.horizonDays));

  const candidates = occurrences.filter((occ) => {
    // Yours only. A local notification fires on the phone that scheduled it, so
    // planning somebody else's routine would buzz the wrong person — and their
    // routine is theirs to be reminded about.
    if (occ.ownerId !== userId) return false;
    /*
     * The per-item switch, unless the insistent mode has overridden it.
     *
     * Overridden rather than read, because the mode exists precisely because
     * turning `remind` on item by item is the friction nobody gets through:
     * nineteen of a twenty-nine-item routine had it off, so the whole
     * notification layer was silent for two thirds of her routine.
     */
    if (!occ.remind && !dial.remindEverything) return false;
    if (occ.status === 'completed') return false;
    // Never the past: a reminder about a routine you missed on Tuesday helps
    // nobody, and the item is marked missed on its own day already.
    if (compareCivil(occ.dueOn, today) < 0) return false;
    if (compareCivil(occ.dueOn, horizonEnd) > 0) return false;
    return true;
  });

  const planned: PlannedReminder[] = [];
  /** One entry per (day, bucket) that has untimed items wanting a reminder. */
  const grouped = new Map<string, { date: CivilDate; bucket: TimeBucket; count: number }>();

  for (const occ of candidates) {
    if (occ.timeOfDay !== null) {
      // The routine day starts at 05:00, so a 00:30 item sits in tonight's
      // Night section and happens on tomorrow's date. Scheduling it against
      // `dueOn` would fire it a day early — or, for today, at an instant
      // already past, which the transport skips silently.
      const onDate = fallsOnNextCalendarDay(occ.timeOfDay) ? addDays(occ.dueOn, 1) : occ.dueOn;
      const base = {
        choreId: occ.itemId,
        title: occ.title,
        body: 'In your routine today',
      };

      /*
       * A ladder, when this item asked for one — the same six steps a nagging
       * chore gets, from `insist.ts`, so "keep asking" means one thing in the
       * app rather than two similar things.
       *
       * Timed items only, which is why this sits inside the branch. A bucket
       * item shares one grouped notification with everything else in that part
       * of the day, and laddering a shared notification would keep nagging
       * about things already ticked.
       */
      /*
       * The item's own switch, or every timed item once the dial asks for it.
       *
       * Rationed either way by `MAX_NAGGING_PER_DAY` and the same shared count,
       * because six items can share one minute and six ladders from it
       * minute is thirty-six notifications for one morning. Past the ration an
       * item still gets its single reminder, so the dial degrades rather than
       * failing — which is the behaviour the per-item switch already had.
       */
      const wantsLadder = occ.nagUntilDone || dial.ladderTimed;
      const ladder = wantsLadder ? nagSteps(onDate, occ.timeOfDay) : [];
      const touched = [...new Set(ladder.map((step) => step.onDate))];
      const laddered =
        ladder.length > 0 &&
        touched.every((date) => (naggedOn.get(date) ?? 0) < MAX_NAGGING_PER_DAY);

      if (laddered) {
        for (const date of touched) naggedOn.set(date, (naggedOn.get(date) ?? 0) + 1);
        for (const step of ladder) {
          planned.push({
            ...base,
            // Every step needs its own id: the transport schedules by id, so
            // two sharing one are a single notification.
            id:
              step.index === 0
                ? `${ITEM_PREFIX}${occ.occurrenceKey}`
                : `${ITEM_PREFIX}${occ.occurrenceKey}#${String(step.index)}`,
            body: nagBody(base.body, step.index),
            onDate: step.onDate,
            atTime: step.atTime,
            insistent: true,
          });
        }
        continue;
      }

      planned.push({
        ...base,
        id: `${ITEM_PREFIX}${occ.occurrenceKey}`,
        onDate,
        atTime: occ.timeOfDay,
      });
      continue;
    }

    const key = `${occ.dueOn}::${occ.bucket}`;
    const existing = grouped.get(key);
    if (existing === undefined) grouped.set(key, { date: occ.dueOn, bucket: occ.bucket, count: 1 });
    else existing.count += 1;
  }

  for (const [key, group] of grouped) {
    const body = group.count === 1 ? '1 thing to do' : `${group.count} things to do`;
    // The bucket, not an item: tapping it should open the day rather than one
    // of several things it is about.
    const base = {
      choreId: group.bucket,
      title: `${describeBucket(group.bucket)} routine`,
      body,
    };
    /*
     * Through the same next-calendar-day rule the timed path above uses.
     *
     * A bucket's reminder time is configurable, so Night's can be set to
     * 02:00 — and 02:00 belongs to the routine day that began the previous
     * morning. Without this it was scheduled against the day itself, almost
     * twenty-four hours early, and for today's bucket that instant is already
     * past, so the transport dropped it and the reminder never arrived.
     */
    const onDate = fallsOnNextCalendarDay(policy.bucketTimes[group.bucket])
      ? addDays(group.date, 1)
      : group.date;

    /**
     * **Today's buckets keep asking, in the insistent mode.**
     *
     * Today only, and that is a budget decision with a reason behind it. A
     * ladder on Thursday's morning is asking somebody to do something they
     * cannot do yet — nothing has gone wrong, so there is nothing to insist
     * about — and it would triple the cost of the mode for no one's benefit.
     *
     * Four buckets at three steps is twelve notifications; `capReminders`
     * keeps the soonest, so a routine long enough to overrun the queue loses
     * its furthest-out reminders rather than today's asking.
     *
     * **The count is fixed when this is planned, not when it fires.** A second
     * step saying "4 things to do" after three of them are done is the honest
     * limit of scheduling ahead: `reconcile()` re-plans and corrects it the
     * next time the app renders, which on a phone in a pocket may be after the
     * ladder has finished. Live counts need a push, which
     * `docs/decisions/nagging-reminders.md` already names as the fix for the
     * same problem on the chore ladder.
     */
    if (dial.bucketOffsets.length > 1 && compareCivil(group.date, today) === 0) {
      for (const step of stepsAt(onDate, policy.bucketTimes[group.bucket], dial.bucketOffsets)) {
        planned.push({
          ...base,
          // Every step needs its own id: the transport schedules by id, so two
          // sharing one are a single notification.
          id:
            step.index === 0
              ? `${BUCKET_PREFIX}${key}`
              : `${BUCKET_PREFIX}${key}#${String(step.index)}`,
          body: nagBody(body, step.index),
          onDate: step.onDate,
          atTime: step.atTime,
          /*
           * Loud only where the dial says so. `gentle` is the *coverage* notch,
           * not a louder one: it exists because nineteen of twenty-nine items
           * were silent, and somebody who wants to be told about everything has
           * not thereby asked to be shouted at.
           */
          ...(dial.audible ? { insistent: true } : {}),
        });
      }
      continue;
    }

    planned.push({
      ...base,
      id: `${BUCKET_PREFIX}${key}`,
      onDate,
      // The chosen reminder time, not the bucket boundary. Morning begins at
      // 05:00 because the day does; that is not when anyone wants telling.
      atTime: policy.bucketTimes[group.bucket],
    });
  }

  return planned;
}

/**
 * Everything the phone should be reminded about, in one capped list.
 *
 * Each source is planned uncapped, then given a quota, then the union is
 * ordered and truncated once. Unused quota is handed to the other source, so
 * neither feature wastes slots the other could use.
 *
 * The keep-alive is appended last and from the merged plan, so it sits a day
 * before whatever actually fires last rather than before one source's last
 * item.
 */
export function planAllReminders(input: {
  readonly chores: readonly ProjectedOccurrence[];
  readonly routines: readonly RoutineOccurrence[];
  readonly today: CivilDate;
  readonly userId: string;
  readonly policy: ReminderPolicy;
  /**
   * The household's day break, passed through to the chore planner so a
   * reminder before it lands on the right wall-clock date.
   *
   * Routine reminders do **not** use it: their own day runs 05:00 to 05:00 so
   * that Night is a single span, and `fallsOnNextCalendarDay` has done the
   * equivalent job since routines shipped. The two boundaries answer different
   * questions — which date a record belongs to, and which part of the day a
   * time is called — and are left separate on purpose. Where they disagree, in
   * the window between a break earlier than 05:00 and 05:00 itself, a routine
   * sorts by its own day and is recorded against the household's.
   */
  readonly dayStartsAtHour: number;
  /** Chores that keep asking until done; see `insist.ts`. */
  readonly insistChoreIds?: ReadonlySet<string>;
  /**
   * Housemate ids to display names, for `watchHousemateRoutine`.
   *
   * Optional and empty by default, so every existing caller compiles unchanged
   * and the golden "did I break chore reminders" fixture stays byte-identical.
   * A name missing from it means that person is not reported on — which is the
   * safe direction, and the reason it is a lookup rather than a flag.
   */
  readonly housemateNames?: Readonly<Record<string, string>>;
}): readonly PlannedReminder[] {
  const { chores, routines, today, userId, policy, dayStartsAtHour } = input;
  if (!policy.enabled) return [];

  /**
   * One ration, spent by both planners, chores first.
   *
   * `MAX_NAGGING_PER_DAY` is a budget against iOS's sixty-four pending
   * notifications; two planners each keeping their own count would spend it
   * twice over. Chores go first because a chore is the household's work and a
   * routine item is one person's — if something has to lose its ladder, the
   * shared commitment is the wrong thing to drop.
   */
  const naggedOn = new Map<CivilDate, number>();

  const chorePlan = planReminders({
    occurrences: chores,
    today,
    userId,
    policy,
    dayStartsAtHour,
    naggedOn,
    ...(input.insistChoreIds === undefined ? {} : { insistChoreIds: input.insistChoreIds }),
  });
  const routinePlan = planRoutineReminders({
    occurrences: routines,
    today,
    userId,
    policy,
    naggedOn,
  });

  /**
   * How your housemate's routine is going, from the same occurrence list.
   *
   * It reads *their* items out of `routines`, which hold only what they have
   * chosen to share — so this produces nothing at all unless they have. See
   * `watch.ts`.
   */
  const watchPlan = planRoutineWatch({
    occurrences: routines,
    today,
    userId,
    policy,
    names: input.housemateNames ?? {},
  });

  const nearestFirst = (a: PlannedReminder, b: PlannedReminder): number =>
    toEpochDay(a.onDate) - toEpochDay(b.onDate) || a.atTime.localeCompare(b.atTime);

  const routinesSorted = [...routinePlan].sort(nearestFirst);
  const choresSorted = [...chorePlan].sort(nearestFirst);
  const watchSorted = [...watchPlan].sort(nearestFirst);

  /*
   * The watch is reserved first and is never traded away, because it is at most
   * four notifications and because its silence is load-bearing: this feature
   * says nothing on a day that went well, so one dropped by a quota would read
   * as "nothing outstanding" rather than as a missing reminder.
   */
  const watchKept = watchSorted.slice(0, WATCH_SHARE);

  // Then routines take their share, and chores have everything left — including
  // whatever the routines did not use.
  const routineShare = policy.routineInsistence === 'off' ? ROUTINE_SHARE : INSISTENT_ROUTINE_SHARE;
  const routinesKept = routinesSorted.slice(
    0,
    Math.max(0, Math.min(routineShare, MERGE_BUDGET - watchKept.length)),
  );
  const choresKept = choresSorted.slice(
    0,
    Math.max(0, MERGE_BUDGET - routinesKept.length - watchKept.length),
  );

  const merged = capReminders([...choresKept, ...routinesKept, ...watchKept]);
  const keepAlive = keepAliveFor(merged, policy);
  return keepAlive === null ? merged : [...merged, keepAlive];
}

/** True when a reminder came from a routine rather than a chore. */
export function isRoutineReminder(reminder: PlannedReminder): boolean {
  return reminder.id.startsWith(ITEM_PREFIX) || reminder.id.startsWith(BUCKET_PREFIX);
}
