/**
 * A recording `WidgetTransport`, shared by both widget-sync test files.
 *
 * One fake rather than one per file, and not for brevity: the transport is the
 * interface two hooks and one native module have to agree about, and a fake
 * defined beside each test grows a method only where somebody remembered. When
 * the routine widget was added, the chore widget's inline recorder was the
 * thing the compiler pointed at — which is the right place for that failure to
 * show up, and the reason it now shows up once.
 *
 * Same pattern as `notifications.ts`' transport: a narrow interface, a real
 * implementation, and a recording fake, so the interesting logic — the
 * projection — is testable without a device.
 */

import type { RoutineWidgetSnapshot } from '@/core/widget/routineSnapshot';
import type { ActivityState, WidgetSnapshot } from '@/core/widget/snapshot';
import type { WidgetTransport } from '../widget';

export interface Recorder extends WidgetTransport {
  readonly published: WidgetSnapshot[];
  readonly publishedRoutines: RoutineWidgetSnapshot[];
  readonly shown: ActivityState[];
  readonly ended: number[];
  pending: string[];
  unticks: string[];
  routineTicks: string[];
  routineUnticks: string[];
  /** The most ActivityKit calls ever in flight at once. Must stay 1. */
  maxConcurrent: number;
}

export const recorder = (): Recorder => {
  const published: WidgetSnapshot[] = [];
  const publishedRoutines: RoutineWidgetSnapshot[] = [];
  const shown: ActivityState[] = [];
  const ended: number[] = [];
  let inFlight = 0;

  const self: Recorder = {
    published,
    publishedRoutines,
    shown,
    ended,
    pending: [],
    unticks: [],
    routineTicks: [],
    routineUnticks: [],
    maxConcurrent: 0,

    publish(snapshot) {
      published.push(snapshot);
      return true;
    },
    publishRoutine(snapshot) {
      publishedRoutines.push(snapshot);
      return true;
    },

    pendingTicks() {
      return self.pending;
    },
    acknowledgeTicks(keys) {
      self.pending = self.pending.filter((key) => !keys.includes(key));
    },
    pendingUnticks() {
      return self.unticks;
    },
    acknowledgeUnticks(keys) {
      self.unticks = self.unticks.filter((key) => !keys.includes(key));
    },

    pendingRoutineTicks() {
      return self.routineTicks;
    },
    acknowledgeRoutineTicks(keys) {
      self.routineTicks = self.routineTicks.filter((key) => !keys.includes(key));
    },
    pendingRoutineUnticks() {
      return self.routineUnticks;
    },
    acknowledgeRoutineUnticks(keys) {
      self.routineUnticks = self.routineUnticks.filter((key) => !keys.includes(key));
    },

    /*
     * Both ActivityKit calls count their own concurrency. Two unawaited
     * `showActivity` calls can each observe an empty `Activity.activities` and
     * each reach `Activity.request`, leaving two cards for the same day — after
     * which only the first one found is ever updated. `maxConcurrent` is what
     * the serialisation test asserts against.
     */
    async showActivity(_day, state) {
      inFlight += 1;
      self.maxConcurrent = Math.max(self.maxConcurrent, inFlight);
      await Promise.resolve();
      shown.push(state);
      inFlight -= 1;
      return true;
    },
    async endActivity() {
      inFlight += 1;
      self.maxConcurrent = Math.max(self.maxConcurrent, inFlight);
      await Promise.resolve();
      ended.push(ended.length);
      inFlight -= 1;
      return true;
    },
  };
  return self;
};
