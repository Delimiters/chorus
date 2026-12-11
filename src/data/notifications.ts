/**
 * Scheduling what the planner decided.
 *
 * The seam. `planReminders` says *what* and *when*; this says *how*, and it is
 * the only file that knows local notifications exist. Adding remote push later
 * is a second implementation of `NotificationTransport` plus a database
 * trigger — not a change to any call site. See ADR-0005.
 *
 * ## This used to be blunt on purpose, and now is not
 *
 * It was: cancel the whole queue, write the plan back. The reasoning was that
 * diffing pending notifications against a plan is a page of code whose failure
 * mode is a reminder that fires for something already done, and the queue is at
 * most sixty entries.
 *
 * What that missed is how often it runs. Every tick changes the plan, so every
 * tick was one cancel-all plus up to sixty awaited native calls — several
 * hundred milliseconds of bridge traffic on the JS thread, 750ms after the tap.
 * Ticking one chore needs one cancellation.
 *
 * The diff itself is `core/notify/reconcile.ts`, which is pure and compares two
 * plans this codebase produced rather than reading the queue back out of iOS.
 * That matters: a date trigger returns from `expo-notifications` reshaped as a
 * calendar trigger, so comparing against the OS is a judgement call, and a
 * wrong judgement is exactly the reminder-for-something-done failure above.
 * This file only carries out the operations it is handed.
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import type { ReminderDelta } from '@/core/notify/reconcile';

export interface NotificationTransport {
  /** Ask, if we have not already. Returns whether we may post notifications. */
  ensurePermission: () => Promise<boolean>;
  /**
   * Carries out one delta against the OS queue.
   *
   * Returns whether the whole delta was applied. **False means the caller's
   * record of the queue is no longer trustworthy** — the run was overtaken
   * part-way through — and the caller must treat the queue as unknown so the
   * next pass rewrites it from scratch. Reporting it is the whole reason this
   * returns anything: an abandoned run previously left the hook believing it
   * had written a plan it had only half written.
   *
   * `stillCurrent` is checked between calls: this is a sequential loop over
   * native calls and on a real device it can outlast the debounce that
   * triggered it. A run that has been overtaken must stop rather than finish
   * writing a plan that is already wrong.
   */
  apply: (delta: ReminderDelta, stillCurrent?: () => boolean) => Promise<boolean>;
  cancelAll: () => Promise<void>;
}

/**
 * Turns a civil date and time into the instant a notification fires.
 *
 * This is the one place in the app allowed to build a `Date` from a due date,
 * and it is the app's edge — the operating system wants an instant, and a civil
 * date is not one. The engine stays free of both.
 *
 * `DateTriggerInput` takes a `Date`, so the instant is fixed at the moment it
 * is scheduled, using the device's zone *then*. Fly somewhere and the already
 * queued reminders keep firing at the old wall time until something replans —
 * which happens on the next data change, not on the zone change itself. Worth
 * knowing rather than claiming otherwise; the alternative is a calendar trigger
 * per reminder, which the sixty-item queue does not have room for.
 */
export function fireAt(onDate: string, atTime: string): Date {
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  const [hh, mm] = atTime.split(':').map(Number) as [number, number];
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

async function ensurePermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  // `canAskAgain` false means the user said no in the OS dialog; asking again
  // does nothing and the settings screen has to send them to system settings.
  if (!current.canAskAgain) return false;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

export const localTransport: NotificationTransport = {
  ensurePermission,

  async apply(delta, stillCurrent) {
    const overtaken = () => stillCurrent !== undefined && !stillCurrent();

    if (delta.clearFirst) {
      await Notifications.cancelAllScheduledNotificationsAsync();
    } else {
      for (const id of delta.cancel) {
        if (overtaken()) return false;
        /*
         * One at a time, by identifier. Cancelling an identifier the queue does
         * not hold is a no-op on both platforms, which is what makes this safe
         * for a reminder the loop below skipped as already past: it is in the
         * plan, it was never written, and withdrawing it asks nothing of iOS.
         */
        await Notifications.cancelScheduledNotificationAsync(id);
      }
    }

    const now = Date.now();
    for (const reminder of delta.schedule) {
      if (overtaken()) return false;
      const when = fireAt(reminder.onDate, reminder.atTime);

      /**
       * A reminder for 09:00 planned at 14:00 the same day is already past.
       * Scheduling it would fire immediately, which reads as a bug.
       *
       * **Withdrawn rather than merely skipped**, which the first version of the
       * incremental path got wrong. `reminderDelta` puts a reminder whose
       * *content* changed into `schedule` and deliberately not into `cancel`,
       * because writing under an existing identifier replaces it — so skipping
       * the write leaves the previous version of this id queued and firing.
       *
       * Concretely: reminders are at 19:00, and at 15:00 the person moves their
       * reminder time to 09:00. A single-time chore's id is its occurrence key,
       * independent of the hour, so the delta asks for a rewrite at 09:00 today;
       * the rewrite is past and was skipped; and the 19:00 notification they had
       * just moved away still went off that evening.
       *
       * The blunt cancel-and-rewrite transport could not have this failure,
       * because the queue was empty before the loop ran. On the `clearFirst`
       * path here it is still empty, so this cancel is a harmless no-op.
       */
      if (when.getTime() <= now) {
        await Notifications.cancelScheduledNotificationAsync(reminder.id);
        continue;
      }

      await Notifications.scheduleNotificationAsync({
        identifier: reminder.id,
        content: {
          title: reminder.title,
          body: reminder.body,
          data: { choreId: reminder.choreId },
          /*
           * A nagging chore's reminders make a noise and break through Focus.
           *
           * Ordinary reminders stay as they were — silent, banner only — which
           * is deliberate: a chore app that pings all day is a chore app with
           * notifications switched off. `timeSensitive` is the strongest level
           * available without Apple's approval; `critical`, which also
           * overrides the silent switch, needs an entitlement granted for
           * medical and safety apps and would not be given to this one.
           *
           * Neither level is an alarm. iOS plays one sound per notification and
           * has no "keep buzzing" API for third-party apps — the asking is done
           * by the ladder, not by any one of these.
           */
          ...(reminder.insistent === true
            ? { sound: 'default' as const, interruptionLevel: 'timeSensitive' as const }
            : {}),
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: when,
        },
      });
    }

    return true;
  },

  async cancelAll() {
    await Notifications.cancelAllScheduledNotificationsAsync();
  },
};

/**
 * How a notification behaves when the app is open.
 *
 * Set once at module load. Banners while you are already looking at the list
 * would be noise, so a foreground reminder makes no sound and shows no alert —
 * the row it refers to is on screen already.
 */
export function configureNotificationHandler(): void {
  Notifications.setNotificationHandler({
    // No banner and no sound while the app is open: the row a reminder refers
    // to is already on screen. It still goes to the notification list, so
    // nothing is lost by not interrupting.
    //
    // There used to be an exception for a "send a test reminder" button in
    // Settings; the button is gone, so the exception is too.
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Whether this build can schedule notifications at all.
 *
 * Expo Go dropped notification support on Android in SDK 53 and the story has
 * been narrowing since. The settings screen says so plainly rather than showing
 * a toggle that silently does nothing.
 */
export const notificationsAvailable = Platform.OS !== 'web';
