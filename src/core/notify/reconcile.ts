/**
 * What actually has to change in the OS queue to go from one plan to the next.
 *
 * ## Why this exists
 *
 * `localTransport.reconcile` used to be blunt on purpose, and `notifications.ts`
 * said so: *"cancel everything, schedule the plan. Diffing pending
 * notifications against a plan is a page of code whose failure mode is a
 * reminder that fires for something already done, and the whole queue is at
 * most sixty entries."*
 *
 * The argument held right up to the point where somebody ticked a chore. Every
 * tick changes the plan — the completed chore's ladder leaves it — so every
 * tick was one `cancelAllScheduledNotificationsAsync()` followed by up to sixty
 * `scheduleNotificationAsync` calls, each awaited in sequence. On a phone that
 * is several hundred milliseconds to a second of unbroken bridge traffic on the
 * JS thread, starting 750ms after the tap and lasting longer than the tap felt
 * like it should. Jake: *"It seems like it waits for the server and it makes the
 * whole thing really slow."* Ticking one chore typically needs **one**
 * cancellation and no new scheduling.
 *
 * ## Why this diffs against the last plan and not against the OS
 *
 * The obvious version asks iOS what is pending and compares. That is the
 * version whose failure mode the old comment is describing, and the reason is
 * specific: on iOS a date trigger comes back through `expo-notifications` as a
 * *calendar* trigger with date components, not as the `Date` it went in as, so
 * the comparison is against a reshaped value and "unchanged" is a judgement
 * call. A wrong judgement leaves a reminder for something already done.
 *
 * So nothing here reads the OS. The caller remembers the plan it last wrote and
 * asks what changed, which is an exact comparison of two values this codebase
 * produced. The cost is that the record can drift from the queue — the app was
 * killed mid-write, a reconcile was overtaken and abandoned — and the answer to
 * that is `null` for "I do not know what is out there", which produces a full
 * rewrite. Every cold start is one of those.
 *
 * Pure, `Date`-free, and tested as a function. Nothing in here knows that
 * notifications exist.
 */

import type { PlannedReminder } from './plan';

/**
 * Everything about a reminder that the OS was told.
 *
 * Any difference means the queued notification is wrong and has to be written
 * again, so this is the comparison key — and it has to be *complete*. When
 * `body` was left out of it, re-planning a chore whose wording had changed was
 * a no-op and the old sentence kept being delivered. (The equivalent omission
 * in `useReminders`' own fingerprint was a real bug: `insistent` was missing, so
 * turning the nag switch on for a chore changed nothing audible.)
 */
function shapeOf(reminder: PlannedReminder): string {
  return [
    reminder.onDate,
    reminder.atTime,
    reminder.title,
    reminder.body,
    reminder.choreId,
    reminder.insistent === true ? 'loud' : 'quiet',
  ].join('\u0000');
}

export interface ReminderDelta {
  /** Identifiers to cancel. */
  readonly cancel: readonly string[];
  /** Reminders to write. New ones, and ones whose content or time moved. */
  readonly schedule: readonly PlannedReminder[];
  /**
   * Whether to clear the whole queue first instead of cancelling one by one.
   *
   * True only when the previous plan is unknown. It is the honest answer on a
   * cold start and after an abandoned write, and it is what bounds how far the
   * caller's record can drift from the real queue: at worst to within one app
   * session.
   */
  readonly clearFirst: boolean;
}

/**
 * The smallest set of operations that turns `previous` into `next`.
 *
 * `previous` is `null` for "unknown", which asks for a full rewrite.
 *
 * A reminder whose *content* changed is scheduled and **not** cancelled, because
 * writing a notification under an identifier that already exists replaces it.
 * Cancelling first would be a second native call per changed reminder for no
 * gain — and a window, however short, in which the reminder does not exist.
 */
export function reminderDelta(
  previous: readonly PlannedReminder[] | null,
  next: readonly PlannedReminder[],
): ReminderDelta {
  if (previous === null) {
    return { cancel: [], schedule: next, clearFirst: true };
  }

  const before = new Map(previous.map((reminder) => [reminder.id, shapeOf(reminder)]));
  const after = new Set(next.map((reminder) => reminder.id));

  /*
   * Cancelled in the order they were planned, which is only to make the result
   * deterministic — two runs over the same plans must produce the same arrays
   * or a test comparing them is at the mercy of Map iteration.
   */
  const cancel = previous
    .filter((reminder) => !after.has(reminder.id))
    .map((reminder) => reminder.id);

  const schedule = next.filter((reminder) => before.get(reminder.id) !== shapeOf(reminder));

  return { cancel, schedule, clearFirst: false };
}

/**
 * Whether a delta asks for anything at all.
 *
 * Worth having as a named thing rather than three checks at the call site: the
 * common case after a tick is a delta with one cancellation, and the common case
 * after a render that changed nothing is this returning false. A `clearFirst`
 * delta is never empty — clearing the queue is itself work — even when the plan
 * it carries is.
 */
export function isEmptyDelta(delta: ReminderDelta): boolean {
  return !delta.clearFirst && delta.cancel.length === 0 && delta.schedule.length === 0;
}
