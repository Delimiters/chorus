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
import { useHousehold, useMembers } from './useHousehold';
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
  const members = useMembers();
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
  const { items, chores, isLoading: choresLoading, error: choresError } = useOccurrences(window);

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
  const {
    occurrences: routines,
    isLoading: routinesLoading,
    error: routinesError,
  } = useRoutineDay(today, {
    showOthers: false,
  });

  /**
   * Whether the plan below describes the real day yet.
   *
   * **The guard that keeps an empty plan from being believed**, and the first
   * version of the queue diff did not have it. `items` and `routines` are `[]`
   * for several round trips after launch, so `plan` is `[]` too — and
   * `reminderDelta(null, [])` asks for the whole queue to be cleared, which is
   * the right answer for a person with no reminders and a catastrophe for one
   * who simply has not finished loading. Launch the app offline and 750ms later
   * every pending reminder, keep-alive included, was gone with nothing written
   * back and nothing to restore it until a launch that actually loaded.
   *
   * The blunt reconcile this replaced was immune by accident: `written` started
   * as the empty string and so did the fingerprint of an empty plan, so the
   * effect returned early and never touched the OS.
   *
   * **An errored query counts as not loaded**, and `isLoading` alone does not
   * say so: TanStack sets it false once a query *fails*, leaving `data`
   * undefined and the projections `[]`. So a transient PostgREST 5xx on one of
   * the five reads behind `useOccurrences` — after `retry: 2` — produced
   * exactly the believed-empty plan above, with the household row loaded and
   * `isLoading` false, and cleared the queue. Reachable on any flaky
   * connection, and only repaired by a later focus or reconnect refetch.
   *
   * An empty result, an unloaded query and a failed one are indistinguishable
   * unless you ask about all three.
   */
  const ready =
    enabled &&
    userId !== null &&
    household.data !== undefined &&
    !choresLoading &&
    !routinesLoading &&
    choresError === null &&
    routinesError === null;

  /**
   * Housemate ids to display names, for the "how is their routine going" report.
   *
   * A name missing from this map means that person is not reported on, which is
   * the safe direction and the reason it is a lookup rather than a flag — and
   * it is the reason this is keyed on the roster rather than derived inside
   * `core`, which has no business knowing what anybody is called.
   *
   * Their routine items only reach this phone when they have shared them, so
   * this map being populated is not by itself permission to report; the
   * database is what grants that. See `core/notify/watch.ts`.
   */
  const housemateNames = useMemo<Readonly<Record<string, string>>>(() => {
    const map: Record<string, string> = {};
    for (const member of members.data ?? []) {
      if (member.userId === userId) continue;
      map[member.userId] = member.displayName;
    }
    return map;
  }, [members.data, userId]);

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
      housemateNames,
    });
  }, [
    enabled,
    items,
    routines,
    today,
    userId,
    policy,
    dayStartsAtHour,
    insistChoreIds,
    housemateNames,
  ]);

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
    if (!ready) return;

    /*
     * A cheap bail, so an unchanged plan does not arm a timer. The delta that
     * is actually applied is recomputed inside the timeout — see below.
     *
     * Every field the OS was told is in the comparison, not just the time.
     * `reminderDelta` compares `insistent` and `body` as well as the date and
     * the hour, and both have been the bug before. Without `insistent`, turning
     * the nag switch on for a chore whose ladder is entirely truncated by the
     * cap changed nothing but the surviving step's loudness — the comparison
     * matched, the write was skipped, and the reminder stayed silent until some
     * unrelated change forced a replan.
     */
    if (isEmptyDelta(reminderDelta(written.current, plan))) return;

    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const mine = (generation.current += 1);
      void (async () => {
        /**
         * **While a write is in flight, the queue's contents are unknown.**
         *
         * The record is cleared before the first native call and restored only
         * when the whole delta landed, which is the only version of this that
         * is correct under every interleaving. Three things it fixes:
         *
         * - A run abandoned part-way through left the record claiming a
         *   reminder was queued that it had already cancelled, and the next
         *   delta was computed from that wrong baseline — so the reminder was
         *   never rescheduled for the rest of the session. Reporting it through
         *   `apply`'s return value was not enough on its own: the generation
         *   check above it returned first, so the repair branch could never be
         *   reached.
         * - The delta used to be computed during render and applied 750ms
         *   later, by which time `written.current` could have moved.
         * - An overtaking run now reads `null` and rewrites the queue whole,
         *   rather than diffing against a baseline the abandoned run disturbed.
         *
         * The cost is a full rewrite after an overtaken run, which needs two
         * plan changes inside the debounce *and* a native loop slower than it.
         * That is the safe direction to be wrong in.
         */
        const baseline = written.current;
        written.current = null;
        const delta = reminderDelta(baseline, plan);
        if (isEmptyDelta(delta)) {
          written.current = plan;
          return;
        }

        if (delta.schedule.length > 0) {
          const allowed = await localTransport.ensurePermission();
          if (!allowed || mine !== generation.current) return;
        }
        const applied = await localTransport.apply(delta, () => mine === generation.current);
        if (!applied || mine !== generation.current) return;
        written.current = plan;
      })();
    }, SETTLE_MS);

    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [plan, ready]);
}
