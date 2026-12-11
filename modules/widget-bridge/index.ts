/**
 * The typed face of `WidgetBridgeModule`.
 *
 * `requireOptionalNativeModule` rather than `requireNativeModule`: this module
 * exists only in a native iOS build, and the app also runs in jest and on web.
 * The hard variant throws at import time, which would take the whole app down
 * on a platform where the widget simply does not exist.
 */
import { requireOptionalNativeModule } from 'expo-modules-core';

export interface WidgetBridge {
  /** Writes the chore snapshot into the App Group container. False if it could not. */
  writeSnapshot(json: string): boolean;
  /**
   * Writes the routine widget's snapshot. A separate file in the same
   * container, so a chore tick does not rewrite the routine's bytes and spend
   * one of the day's WidgetKit reloads on a widget that has not changed.
   */
  writeRoutineSnapshot(json: string): boolean;
  /**
   * Asks one widget kind to rebuild.
   *
   * Scoped rather than `reloadAllTimelines()`: the two snapshots are separate
   * files so a tick on one list does not spend a reload redrawing the other,
   * and an unscoped reload threw that away.
   */
  reloadTimelines(kind: string): void;
  /** The ticks made from the home screen. Does not clear them. */
  pendingTicks(): string[];
  /** Forgets the given keys, leaving any that arrived since. */
  acknowledgeTicks(keys: readonly string[]): void;
  /** Un-ticks made from the home screen. Does not clear them. */
  pendingUnticks(): string[];
  /** Forgets the given un-ticks. */
  acknowledgeUnticks(keys: readonly string[]): void;
  /**
   * The routine widget's own queues.
   *
   * Separate from the chore ones because the app replays each through a
   * different mutation — and a routine tick may complete a linked chore in the
   * same transaction. One queue would mean guessing what each key named, and
   * the only way to guess is a lookup in a list that may not have loaded yet.
   */
  pendingRoutineTicks(): string[];
  acknowledgeRoutineTicks(keys: readonly string[]): void;
  pendingRoutineUnticks(): string[];
  acknowledgeRoutineUnticks(keys: readonly string[]): void;
  /** Starts the activity, or updates the one already running for `day`. */
  showActivity(
    day: string,
    title: string,
    occurrenceKey: string,
    remaining: number,
    total: number,
    ink: string | null,
    inkDark: string | null,
  ): Promise<boolean>;
  /** Ends every running activity. */
  endActivities(): Promise<boolean>;
}

const native = requireOptionalNativeModule<WidgetBridge>('WidgetBridge');

/** Null on web and in tests, where there is no widget to talk to. */
export default native;
