/**
 * Keeping the home screen in step with the plan.
 *
 * Every call is a no-op that reports failure rather than throwing, because a
 * widget is an accessory: an install whose provisioning profile lacks the App
 * Group, a user who has turned Live Activities off, a phone on iOS 15, and a
 * jest run are all ordinary, and none of them should be able to break the
 * app's own rendering.
 *
 * The transport pattern — a narrow interface, a real implementation and a
 * recording fake — is the same one `notifications.ts` uses, and for the same
 * reason: the interesting logic is the projection, and it should be testable
 * without a device.
 */

import { Platform } from 'react-native';

import type { ActivityState, WidgetSnapshot } from '@/core/widget/snapshot';
import { CHORE_WIDGET_KIND, ROUTINE_WIDGET_KIND } from '@/core/widget/kinds';
import type { RoutineWidgetSnapshot } from '@/core/widget/routineSnapshot';
/*
 * A relative path, not an alias. A local Expo module is not a package, and
 * `@/*` only covers `src/`; adding a third alias for one import would mean
 * teaching tsc, jest and Metro about it separately, and Metro's tsconfig-paths
 * support is a default rather than something this repo configures.
 */
import bridge from '../../modules/widget-bridge';

export interface WidgetTransport {
  /** Writes the chore snapshot and asks the widgets to redraw. */
  publish(snapshot: WidgetSnapshot): boolean;
  /**
   * Writes the routine snapshot and asks the widgets to redraw.
   *
   * Its own call rather than one `publish` taking both, because the two change
   * independently: ticking a chore moves one file and ticking a routine item
   * moves the other, and writing both every time would double the file traffic
   * and the reloads for no gain.
   */
  publishRoutine(snapshot: RoutineWidgetSnapshot): boolean;
  /** Shows or updates the persistent card. */
  showActivity(day: string, state: ActivityState): Promise<boolean>;
  /** Removes the persistent card. */
  endActivity(): Promise<boolean>;
  /**
   * Ticks made from the home screen or the lock screen. **Not** cleared.
   *
   * Read-then-acknowledge in two calls, because one destructive read lost
   * ticks: on a cold start every key looked up nothing and was dropped as
   * archived, and offline the completion mutation rejected with nothing left
   * to retry. Nothing is forgotten until the database has it.
   */
  pendingTicks(): readonly string[];
  /** Forgets the keys now safely written down. */
  acknowledgeTicks(keys: readonly string[]): void;
  /**
   * Ticks made on the routine widget. Same two-call protocol, own queue.
   *
   * Own queue because the app replays these through `useToggleRoutine`, which
   * also completes a linked chore when there is one. Sharing the chore queue
   * would mean deciding what each key named by looking it up in a list that may
   * not have loaded — the exact mechanism that once discarded every tick made
   * before the app was opened.
   */
  pendingRoutineTicks(): readonly string[];
  acknowledgeRoutineTicks(keys: readonly string[]): void;
  pendingRoutineUnticks(): readonly string[];
  acknowledgeRoutineUnticks(keys: readonly string[]): void;
  /**
   * Un-ticks made from the home screen.
   *
   * A separate queue, because a tick inserts a completion and an un-tick
   * deletes one — the app replays each through the mutation that knows how.
   * The widget's intents withdraw the key from the opposite queue as they
   * write, so a tick and an un-tick of the same thing between launches leave
   * the later intention queued rather than one of each.
   */
  pendingUnticks(): readonly string[];
  /** Forgets the un-ticks now safely written down. */
  acknowledgeUnticks(keys: readonly string[]): void;
}

/** False on web, in jest, and on a build without the native module. */
export const widgetAvailable = Platform.OS === 'ios' && bridge !== null;

export const nativeWidget: WidgetTransport = {
  publish(snapshot) {
    if (bridge === null) return false;
    const written = bridge.writeSnapshot(JSON.stringify(snapshot));
    /*
     * Only reload when the write landed. Asking WidgetKit to redraw from a
     * file that did not change spends one of the ~40–70 reloads iOS budgets
     * per day for nothing.
     */
    if (written) bridge.reloadTimelines(CHORE_WIDGET_KIND);
    return written;
  },

  publishRoutine(snapshot) {
    if (bridge === null) return false;
    const written = bridge.writeRoutineSnapshot(JSON.stringify(snapshot));
    /*
     * The routine kind only. An unscoped reload here would ask the chore widget
     * to redraw a file this call did not touch, which is exactly the budget the
     * two-file split exists to protect.
     */
    if (written) bridge.reloadTimelines(ROUTINE_WIDGET_KIND);
    return written;
  },

  async showActivity(day, state) {
    if (bridge === null) return false;
    return bridge.showActivity(
      day,
      state.title,
      state.occurrenceKey,
      state.remaining,
      state.total,
      state.ink,
      state.inkDark,
    );
  },

  async endActivity() {
    if (bridge === null) return false;
    return bridge.endActivities();
  },

  pendingTicks() {
    if (bridge === null) return [];
    return bridge.pendingTicks();
  },

  acknowledgeTicks(keys) {
    if (bridge === null || keys.length === 0) return;
    bridge.acknowledgeTicks(keys);
  },

  pendingUnticks() {
    if (bridge === null) return [];
    return bridge.pendingUnticks();
  },

  acknowledgeUnticks(keys) {
    if (bridge === null || keys.length === 0) return;
    bridge.acknowledgeUnticks(keys);
  },

  pendingRoutineTicks() {
    if (bridge === null) return [];
    return bridge.pendingRoutineTicks();
  },

  acknowledgeRoutineTicks(keys) {
    if (bridge === null || keys.length === 0) return;
    bridge.acknowledgeRoutineTicks(keys);
  },

  pendingRoutineUnticks() {
    if (bridge === null) return [];
    return bridge.pendingRoutineUnticks();
  },

  acknowledgeRoutineUnticks(keys) {
    if (bridge === null || keys.length === 0) return;
    bridge.acknowledgeRoutineUnticks(keys);
  },
};
