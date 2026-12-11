/**
 * Keeping the notification queue in step with the agenda.
 *
 * Replans whenever the data behind it changes, which is the whole trick: the
 * plan is a pure function of occurrences, so "did anything change that should
 * change my reminders?" is answered by React re-rendering rather than by
 * bookkeeping.
 *
 * It plans from `useOccurrences`, the same hook the screens use, rather than
 * projecting separately. A reminder for something already ticked off is the
 * worst failure this feature has, and a second projection with its own idea of
 * which completions exist is exactly how that happens.
 *
 * Debounced and deduplicated: rewriting sixty OS notifications on every
 * keystroke of an edit would be slow and almost always a no-op.
 */

import { safeDayStart } from '@/core/civil/daybreak';
import { useEffect, useMemo, useRef } from 'react';

import type { PlannedReminder, ReminderPolicy } from '@/core/notify/plan';
import { isEmptyDelta, reminderDelta } from '@/core/notify/reconcile';
import { planAllReminders } from '@/core/notify/routines';
import { useUserId } from '@/stores/sessionStore';
import { localTransport, notificationsAvailable } from '../notifications';
import { useToday } from '../today';
import { useHousehold } from './useHousehold';
import { quantiseWindow, useOccurrences } from './useOccurrences';
import { useRoutineDay } from './useRoutines';

/** How long to wait for the dust to settle before touching the OS queue. */
const SETTLE_MS = 750;

/** Five weeks forward. Past the cap in any realistic household, and bounded. */
const WEEKS_AHEAD = 5;

interface Options {
  readonly policy: ReminderPolicy;
  /** Off in tests and on web, where there is nothing to schedule. */
  readonly enabled?: boolean;
}

export function useReminderSync({ policy, enabled = notificationsAvailable }: Options): void {
  const userId = useUserId();
  const household = useHousehold();
  const timeZone = household.data?.timeZone ?? 'UTC';
  const dayStartsAtHour = safeDayStart(household.data?.dayStartsAtHour);
  const today = useToday(timeZone, dayStartsAtHour);
  const weekStartsOn = (household.data?.weekStartsOn ?? 0) as 0 | 1 | 2 | 3 | 4 | 5 | 6;

  /**
   * Forward only. Reminders never point at the past, so there is no reason to
   * project it — and `quantiseWindow` keeps the query key stable for a week at
   * a time, so this shares its cache with nothing and churns nothing.
   */
  const window = useMemo(
    () => quantiseWindow(today, weekStartsOn, 0, WEEKS_AHEAD),
    [today, weekStartsOn],
  );

  // `items`, not `agenda`: the collapse rule hides superseded misses, which is
  // right for a screen and wrong here — every future occurrence is a real thing
  // to be reminded about.
  const { items, chores } = useOccurrences(window);

  /*
   * Which chores asked to keep asking.
   *
   * From the same query the window already pulled, so this costs no fetch.
   * Passed as a set of ids rather than carried on each occurrence: the setting
   * belongs to the chore, and the projector has no reason to know about
   * notifications.
   */
  const insistChoreIds = useMemo(
    () => new Set(chores.filter((chore) => chore.nagUntilDone).map((chore) => chore.id)),
    [chores],
  );

  /**
   * The same query the Routines screen uses, so this costs no extra fetch.
   *
   * Its window is a quantised week — always at least the three days the routine
   * horizon plans for, and usually more, which the planner then trims.
   *
   * `showOthers: false` only narrows the day summary, which this does not use —
   * the planner does the filtering that matters, dropping anything whose owner
   * is not you. A local notification fires on the phone that scheduled it, so
   * planning somebody else's routine could only ever buzz the wrong person.
   */
  const { occurrences: routines } = useRoutineDay(today, { showOthers: false });

  const plan = useMemo<readonly PlannedReminder[]>(() => {
    if (!enabled || userId === null) return [];
    /**
     * One plan, one cap, one reconcile.
     *
     * Two planners would each produce up to sixty against an operating system
     * limit of sixty-four — and worse, `reconcile` begins by cancelling
     * everything, so whichever ran second would erase the first's queue
     * entirely. The keep-alive is appended inside, from the merged list, so it
     * lands after whatever actually fires last.
     */
    return planAllReminders({
      chores: items,
      routines,
      today,
      userId,
      policy,
      dayStartsAtHour,
      insistChoreIds,
    });
  }, [enabled, items, routines, today, userId, policy, dayStartsAtHour, insistChoreIds]);

  /**
   * The plan the OS queue actually holds, or null for "I do not know".
   *
   * It was a fingerprint string, used only to skip an identical replan. Holding
   * the plan itself lets `reminderDelta` work out what changed, which turned
   * one tick from a cancel-all plus sixty writes into a single cancellation.
   *
   * Null is load-bearing and means the queue may hold anything: on a cold
   * start, and after a write that was overtaken half way through. Both produce
   * a full rewrite, which is what bounds the drift between this record and the
   * real queue to within one app session.
   */
  const written = useRef<readonly PlannedReminder[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Bumped on every attempt, so a slow reconcile that has been overtaken stops
   * instead of finishing.
   *
   * `reconcile` cancels everything and then schedules up to sixty items one
   * await at a time, which can outlast the debounce on a real device. Without
   * this, an overtaken run resumes after the newer one has finished and
   * schedules the *rest of its stale plan* — including a chore that was
   * completed in between.
   */
  const generation = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    /*
     * Every field the OS was told is in the comparison, not just the time.
     *
     * `reminderDelta` compares `insistent` and `body` as well as the date and
     * the hour, and both have been the bug before. Without `insistent`, turning
     * the nag switch on for a chore whose ladder is entirely truncated by the
     * cap changed nothing but the surviving step's loudness — the comparison
     * matched, the write was skipped, and the reminder stayed silent until some
     * unrelated change forced a replan.
     */
    const delta = reminderDelta(written.current, plan);
    if (isEmptyDelta(delta)) return;

    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const mine = (generation.current += 1);
      void (async () => {
        if (delta.schedule.length > 0) {
          const allowed = await localTransport.ensurePermission();
          if (!allowed || mine !== generation.current) return;
        }
        const applied = await localTransport.apply(delta, () => mine === generation.current);
        if (mine !== generation.current) return;
        /*
         * A half-applied delta leaves the queue in a state no plan describes,
         * so the record goes back to "unknown" and the next pass rewrites
         * everything. The old code recorded the fingerprint regardless, which
         * on a blunt cancel-and-rewrite only cost a stale skip; against a diff
         * it would mean never repairing the half-written queue.
         */
        written.current = applied ? plan : null;
      })();
    }, SETTLE_MS);

    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [plan, enabled]);
}
