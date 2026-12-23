/**
 * Planning reminders.
 *
 * Pure, and in `core` for the usual reason: the interesting failures here are
 * arithmetic, not plumbing. "Never remind me about something I already did",
 * "never exceed the cap", "the cap keeps the *nearest* ones" — all of those are
 * properties over a list, and none of them need a device to check.
 *
 * The scheduling itself lives behind a transport (see `src/data/notifications`).
 * This decides *what* to schedule and *when* each one fires; something else
 * decides how. See docs/decisions/ADR-0005-local-notifications-first.md.
 */

import { wallDateFor } from '../civil/daybreak';
import { MAX_NAGGING_PER_DAY, nagBody, nagSteps } from './insist';
import { addDays, compareCivil, toEpochDay } from '../civil/date';
import type { CivilDate, CivilTime } from '../civil/types';
import type { ProjectedOccurrence } from '../occurrence/types';
import { DEFAULT_BUCKET_TIMES, type TimeBucket } from '../routines/buckets';
import type { RoutineInsistence } from './insistence';

/**
 * iOS keeps at most 64 pending local notifications per app and silently drops
 * the rest. Sixty leaves headroom for the keep-alive and for anything a future
 * feature schedules, because being at the limit means the next thing scheduled
 * displaces something without saying so.
 */
export const MAX_PENDING = 60;

/**
 * Identifier for the keep-alive, so it can be recognised and replaced.
 *
 * Prefixed distinctly because it is the one scheduled item that is not an
 * occurrence — anything matching on occurrence keys must not pick it up.
 */
export const KEEP_ALIVE_ID = 'keepalive:v1';

/** Default reminder time when a chore does not name one. */
export const DEFAULT_REMINDER_TIME = '09:00' as CivilTime;

export interface ReminderPolicy {
  /** Off entirely. Everything else here is irrelevant when false. */
  readonly enabled: boolean;
  /** When a chore has no `timeOfDay` of its own. */
  readonly defaultTime: CivilTime;
  /**
   * Remind about chores that are nobody's in particular.
   *
   * Off by default in a shared house: two phones both buzzing about the same
   * unassigned job is how people learn to ignore the app.
   */
  readonly includeUnassigned: boolean;
  /**
   * Remind about chores that belong to somebody else.
   *
   * Off by default, and deliberately so: being told about a job that is not
   * yours is a notification you cannot act on, and the fastest way to teach
   * someone to swipe the app's alerts away without reading them.
   *
   * On, it is genuinely useful for a couple who cover for each other — but it
   * roughly doubles the queue, and iOS caps pending local notifications. The
   * planner sorts by fire time and truncates, so the effect is a shorter
   * horizon rather than dropped reminders. Settings states the cap in the
   * reader's terms ("your phone holds about 60 reminders at a time"), because
   * a reminder that never arrives is otherwise indistinguishable from a bug.
   */
  readonly includeOthers: boolean;
  /**
   * Whether routine items produce reminders at all.
   *
   * On by default, but per-item `remind` is off by default — so this is the
   * switch for "stop all of it" rather than the thing that makes routines
   * noisy. See core/notify/routines.ts for how the queue is shared.
   */
  readonly includeRoutines: boolean;
  /**
   * When each routine bucket's grouped reminder fires.
   *
   * Separate from where the bucket *begins*, and the distinction is the whole
   * reason this exists. The day starts at 05:00 so that Night is one span
   * rather than two, and every routine sort is measured from there — so the
   * boundary cannot move without putting 06:00 in Night. Borrowing the
   * boundary as the reminder time meant Morning buzzed at five in the
   * morning, which is an alarm clock rather than a nudge.
   */
  readonly bucketTimes: Record<TimeBucket, CivilTime>;
  /**
   * Whether to be told when the other person adds a chore.
   *
   * Stored and honoured by the Settings screen, and read by nothing else yet:
   * delivery needs a remote push, because the only moment the app could notice
   * the insert locally is while it is open, and a banner then would be
   * announcing a row that is already on the screen. Remote push needs APNs,
   * which needs a paid Apple account. The preference is kept now so that the
   * day the account exists, the answer to "did they want this" is already
   * here rather than defaulted for them.
   */
  /**
   * How hard the app pushes about your routine — "ADHD mode", as a dial.
   *
   * Asked for as a mode somebody can turn on so the app really pushes them to
   * finish their routine items, then: *"I think maybe there should be a dial for
   * how aggressive it is."*
   *
   * The notches and what each costs are in `insistence.ts`. The short version:
   * `remind` was off for nineteen of a twenty-nine-item routine and
   * `nagUntilDone` for all of them, so the machinery that already existed was
   * reaching a third of her routine — and an item naming only a part of the day
   * could not repeat at all, which is twenty of hers.
   *
   * Device-local like the rest of this policy, which is correct rather than
   * convenient: a local notification fires on the phone that scheduled it, so
   * this is a property of a phone, not of a person in a household.
   */
  readonly routineInsistence: RoutineInsistence;
  /**
   * Tell me how my housemate's routine is going.
   *
   * Jake: *"I need some way of being notified about it so that I can hold her
   * accountable and make sure she actually did it."*
   *
   * **It is readable only because she shares it.** `share_routine` on
   * `household_members` is hers to set and is already on; with it off, RLS
   * returns none of her items, the planner sees nothing and this produces
   * nothing. So the switch cannot be turned into a way of watching somebody who
   * has not agreed to it — the database decides, not this flag.
   *
   * Today only, and after a grace window. See `core/notify/watch.ts`.
   */
  readonly watchHousemateRoutine: boolean;
  readonly announceNewChores: boolean;
  /** How many days ahead to plan. Bounded so the queue cannot run away. */
  readonly horizonDays: number;
}

export const DEFAULT_POLICY: ReminderPolicy = {
  enabled: true,
  defaultTime: DEFAULT_REMINDER_TIME,
  includeUnassigned: false,
  includeOthers: false,
  includeRoutines: true,
  bucketTimes: DEFAULT_BUCKET_TIMES,
  /*
   * Both off by default. The dial is deliberately loud past `gentle` and the
   * watch notification is about another person; neither is something to switch
   * on for somebody without their asking.
   */
  routineInsistence: 'off',
  watchHousemateRoutine: false,
  announceNewChores: true,
  horizonDays: 30,
};

export interface PlannedReminder {
  /**
   * Stable across replans, so re-planning updates in place rather than
   * producing a second notification for the same thing. It is the occurrence
   * key, which is already deterministic and already unique.
   */
  readonly id: string;
  readonly choreId: string;
  readonly title: string;
  readonly body: string;
  readonly onDate: CivilDate;
  readonly atTime: CivilTime;
  /**
   * Whether this one should break through a Focus mode and make a sound.
   *
   * Only a nagging chore's reminders ask for it. Marking everything Time
   * Sensitive would be the notification equivalent of writing in capitals: iOS
   * lets the user turn the whole category off, and they would.
   */
  readonly insistent?: boolean;
}

export interface PlanInput {
  readonly occurrences: readonly ProjectedOccurrence[];
  readonly today: CivilDate;
  /** Whose device this is. Only their chores are planned — see below. */
  readonly userId: string;
  readonly policy: ReminderPolicy;
  /**
   * The household's day break, so a reminder lands on the right *wall-clock*
   * date. See `core/civil/daybreak.ts`.
   */
  readonly dayStartsAtHour: number;
  /**
   * Chores that should keep asking until they are done.
   *
   * A set of chore ids rather than a flag on the occurrence, because the
   * setting belongs to the chore and the projector has no reason to carry it
   * through. Optional so every existing caller keeps compiling and means "no
   * chore nags".
   */
  readonly insistChoreIds?: ReadonlySet<string>;
  /**
   * Ladders already spent per firing date, when something else shares the
   * ration.
   *
   * `planAllReminders` passes one map through this planner and the routine one,
   * because `MAX_NAGGING_PER_DAY` is a budget against iOS's sixty-four pending
   * notifications and two planners each keeping their own count would spend it
   * twice — three nagging chores plus three nagging routine items is
   * thirty-six notifications for six things.
   *
   * Mutated, which is unusual in `core` and deliberate: the alternative is
   * threading a count back out and in again, which is the same mutation with
   * more places to forget it. Omitted by callers planning chores alone.
   */
  readonly naggedOn?: Map<CivilDate, number>;
}

/**
 * Which occurrences deserve a reminder, and when.
 *
 * Only the current user's. A local notification can only fire on the device
 * that scheduled it, so planning somebody else's chores would produce reminders
 * on the wrong phone — and there is no mechanism here to reach theirs. That is
 * the main thing remote push buys, and it waits.
 */
export function planReminders(input: PlanInput): readonly PlannedReminder[] {
  const { policy, today, userId, dayStartsAtHour } = input;
  if (!policy.enabled) return [];

  const insist = input.insistChoreIds ?? new Set<string>();
  /** How many things have already claimed a ladder on each firing date. */
  const naggedOn = input.naggedOn ?? new Map<CivilDate, number>();

  const horizonEnd = addDays(today, Math.max(0, policy.horizonDays));

  const candidates = input.occurrences.filter((occ) => {
    // Done, skipped, or moved out of sight: nothing to remind about. A reminder
    // for something already ticked off is the fastest way to teach someone that
    // this app's notifications are noise.
    if (occ.status === 'completed' || occ.status === 'skipped') return false;
    if (occ.displaced) return false;

    /**
     * Never remind about the past — an overdue chore is already on Today, and a
     * notification about last Tuesday helps nobody.
     *
     * Compared against `flexibleUntil`, not `dueOn`. A floating occurrence's
     * `dueOn` is the *period start*, so any plan made after Monday dropped the
     * whole of the current week: "3× a week" got no reminder at all in the week
     * it was actually due.
     */
    if (compareCivil(occ.flexibleUntil, today) < 0) return false;
    if (compareCivil(occ.dueOn, horizonEnd) > 0) return false;

    if (occ.assignee.kind === 'member') {
      return occ.assignee.memberId === userId || policy.includeOthers;
    }
    if (occ.assignee.kind === 'anyone') return policy.includeUnassigned;
    // `unassignable` — a rotation with no roster covering this date. There is
    // nobody to tell.
    return false;
  });

  /**
   * One reminder per floating *group*, not per slot.
   *
   * "Gym, 3× a week" is three occurrences sharing a due date, so mapping them
   * one-to-one produced three identical notifications — same title, same body,
   * same minute. Three buzzes in one second teaches somebody to turn reminders
   * off faster than anything else in this app could.
   *
   * The screens have collapsed floating chores into a single row since Phase 5;
   * the planner never learned. Keyed on the same triple `groupFloating` uses.
   */
  const seenGroups = new Set<string>();
  const planned: PlannedReminder[] = [];

  for (const occ of candidates) {
    const flexible = occ.flexibleFrom !== occ.flexibleUntil;
    if (flexible) {
      const group = `${occ.choreId}::${occ.periodKey}::${occ.subject ?? '-'}`;
      if (seenGroups.has(group)) continue;
      seenGroups.add(group);
    }
    /**
     * One reminder per time the chore asks for, or one at the device default
     * when it asks for none.
     *
     * The id gains the time, because a chore with two reminders needs two
     * distinct notification identifiers — reusing the occurrence key for both
     * would have the second silently replace the first, since the transport
     * schedules by id. The single-time case keeps the bare occurrence key so
     * existing pending notifications are still matched rather than duplicated.
     */
    const times = occ.timesOfDay.length === 0 ? [policy.defaultTime] : occ.timesOfDay;
    /*
     * A nagging chore gets a ladder instead of one reminder.
     *
     * Rationed per day rather than per chore: `MAX_PENDING` is sixty and the
     * planner keeps the *soonest*, so an unbounded number of nags in one
     * morning would push the rest of the week's reminders off the end of the
     * queue. Past the ration a chore still gets its single ordinary reminder,
     * so the feature degrades to the old behaviour instead of failing.
     *
     * Counted on the date the reminder *fires*, which is what the operating
     * system's queue is full of, and in the order the occurrences come — which
     * `sortForDisplay` has already put in due-date order, so the earliest
     * chores of a day win the ration rather than whichever was created first.
     */
    const nagging = insist.has(occ.choreId);
    /*
     * **The earliest time only**, however many the chore asks for.
     *
     * A review measured the first version: one nagging chore with four reminder
     * times produced twenty-four notifications — forty per cent of the whole
     * queue for one job — because the ration was spent per *chore* and the
     * ladder emitted per *time*. Two times three minutes apart also stacked
     * two audible notifications in the same minute, which reads as a bug.
     *
     * Laddering the earliest is also the honest reading of the request. "Keep
     * reminding me until it's done" is one conversation that starts when the
     * chore first comes due; it is not six conversations because the chore
     * happens to name four times.
     */
    const ladderAt = nagging ? times[0] : undefined;
    /*
     * Charged against the date each step *fires* on.
     *
     * Keyed on `occ.dueOn`, the ration was wrong twice over. Under this
     * household's 3 AM break a 01:00 reminder fires the *next* calendar day, so
     * three chores due Monday at 01:00 and three due Tuesday at 09:00 put two
     * separate rations of three onto one wall-clock date — thirty-six insistent
     * notifications where the cap says eighteen, which a review measured. And a
     * ladder starting at 23:50 spills its later steps onto the following date
     * without being charged for them there.
     *
     * The operating system's queue is indexed by firing instant, so that is
     * what the ration has to count.
     */
    const ladderStart =
      ladderAt === undefined ? undefined : wallDateFor(occ.dueOn, ladderAt, dayStartsAtHour);
    const ladder =
      ladderAt === undefined || ladderStart === undefined ? [] : nagSteps(ladderStart, ladderAt);
    /*
     * One whole ladder per date it touches, counted in whole numbers.
     *
     * A first version charged a sixth of a ladder per step so that a spilling
     * one paid proportionally into both dates. Six sixths is 0.999… in floating
     * point, so three ladders summed to just under three and a fourth slipped
     * through — the ration failing silently, which is precisely the failure it
     * exists to prevent. A ladder that crosses midnight is now charged in full
     * to both days: over-counting by a few slots is the safe direction, and it
     * is a whole number.
     */
    const touched = [...new Set(ladder.map((step) => step.onDate))];
    /*
     * Where the ladder already buzzes, so another of this chore's own times
     * does not land on top of it.
     *
     * A chore with times 09:00 and 09:03 put the ladder's second step and the
     * 09:03 reminder in the same minute — the same chore twice, one saying
     * "due today" and one saying "still not done". Keeping the ladder's step
     * and dropping the duplicate is the honest reading of "keep reminding me":
     * one conversation, not two overlapping ones.
     */
    const ladderStamps = new Set(ladder.map((step) => `${step.onDate}T${step.atTime}`));
    const laddered =
      ladder.length > 0 && touched.every((date) => (naggedOn.get(date) ?? 0) < MAX_NAGGING_PER_DAY);
    if (laddered) {
      for (const date of touched) naggedOn.set(date, (naggedOn.get(date) ?? 0) + 1);
    }

    for (const atTime of times) {
      const base = {
        choreId: occ.choreId,
        title: occ.choreTitle,
        body: bodyFor(occ),
      };
      if (laddered && atTime === ladderAt) {
        for (const step of ladder) {
          planned.push({
            ...base,
            // Every step needs its own identifier: the transport schedules by
            // id, so two sharing one are one notification.
            id:
              step.index === 0
                ? times.length === 1
                  ? occ.occurrenceKey
                  : `${occ.occurrenceKey}@${atTime}`
                : `${occ.occurrenceKey}@${atTime}#${String(step.index)}`,
            body: nagBody(base.body, step.index),
            onDate: step.onDate,
            atTime: step.atTime,
            insistent: true,
          });
        }
        continue;
      }
      const onDate = wallDateFor(occ.dueOn, atTime, dayStartsAtHour);
      if (laddered && ladderStamps.has(`${onDate}T${atTime}`)) continue;

      planned.push({
        id: times.length === 1 ? occ.occurrenceKey : `${occ.occurrenceKey}@${atTime}`,
        choreId: occ.choreId,
        title: occ.choreTitle,
        body: bodyFor(occ),
        /*
         * The wall-clock date, which is not always the due date.
         *
         * With a 3 AM break, a chore due Monday with a 01:00 reminder fires on
         * Tuesday *by the calendar* — 01:00 Tuesday is Monday night. Scheduled
         * against Monday it was 23 hours early, and therefore already past when
         * the plan was made, so it was dropped silently and never fired at all.
         * The routines planner has had the equivalent of this since it shipped.
         */
        onDate: wallDateFor(occ.dueOn, atTime, dayStartsAtHour),
        atTime,
      });
    }
  }

  return capReminders(planned);
}

/**
 * Sorted by when it fires, then truncated.
 *
 * The cap keeps the *nearest* reminders rather than an arbitrary subset.
 * Getting this backwards would silently drop tomorrow's reminder in favour of
 * one three weeks out, and nothing on screen would show it.
 *
 * Extracted so a merged plan can be ordered and capped exactly once. Applying
 * it per source and then again over the union is safe — anything in the global
 * nearest sixty is also in its own list's nearest sixty — but the union is
 * where the cap has to be enforced, because the operating system counts them
 * all together.
 */
export function orderReminders(reminders: readonly PlannedReminder[]): readonly PlannedReminder[] {
  return [...reminders].sort(
    (a, b) =>
      toEpochDay(a.onDate) - toEpochDay(b.onDate) ||
      a.atTime.localeCompare(b.atTime) ||
      a.id.localeCompare(b.id),
  );
}

export function capReminders(reminders: readonly PlannedReminder[]): readonly PlannedReminder[] {
  return orderReminders(reminders).slice(0, MAX_PENDING);
}

/**
 * What the notification says.
 *
 * Deliberately plain. "Dishes" and "due today" is the whole message; a chore
 * reminder that tries to be charming is a chore reminder people turn off.
 *
 * Note there is no comparison against `today`. A reminder fires **on** the date
 * it is planned for, so by the time anybody reads this, that date *is* today —
 * whatever it was when the plan was made. The first version compared the two
 * and so labelled everything more than a day out "Due tomorrow", which is the
 * text that would then arrive on the morning it was actually due. The tests
 * only covered offsets 0 and 1, which is exactly the range where that is
 * invisible.
 */
function bodyFor(occ: ProjectedOccurrence): string {
  const flexible = occ.flexibleFrom !== occ.flexibleUntil;
  return flexible ? 'Due sometime this period' : 'Due today';
}

/**
 * A reminder whose only job is to get the app opened before the queue runs dry.
 *
 * ADR-0005 specifies this and the first implementation quietly omitted it,
 * which left one real failure mode: local notifications are scheduled by the
 * app, so if nobody opens the app, nothing tops the queue back up. A week away
 * is fine — the horizon is thirty days. A month away is not: the queue drains,
 * reminders stop, and nothing anywhere says why.
 *
 * It is placed just before the *last* planned reminder rather than at the far
 * end of the horizon, so it arrives while there is still something left to
 * rescue. Returns null when there is nothing to keep alive.
 */
export function keepAliveFor(
  planned: readonly PlannedReminder[],
  policy: ReminderPolicy,
): PlannedReminder | null {
  if (!policy.enabled) return null;
  const last = planned[planned.length - 1];
  if (last === undefined) return null;

  return {
    id: KEEP_ALIVE_ID,
    choreId: '',
    title: 'Chorus',
    body: 'Open the app to keep your reminders coming.',
    // A day before the queue empties. Cutting it finer would risk the reminder
    // and the drain landing on the same day.
    onDate: addDays(last.onDate, -1),
    atTime: policy.defaultTime,
  };
}
