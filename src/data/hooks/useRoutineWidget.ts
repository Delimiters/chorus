/**
 * Keeping the routine widget in step with today's routine.
 *
 * The sibling of `useWidgetSync`, and the same shape for the same reason: the
 * snapshot is a pure function of the day, so "has anything changed that the
 * widget should show?" is answered by React re-rendering rather than by
 * bookkeeping.
 *
 * It projects from the queries the Routines view itself uses. A second
 * projection with its own idea of which completions exist is how a widget ends
 * up showing something ticked an hour ago — the failure `useWidgetSync` guards
 * against, and the reason neither of them owns a query.
 *
 * ## Why this is a separate hook and a separate file on disk
 *
 * Two reasons, and the second is the operative one.
 *
 * A chore tick and a routine tick move different data, so folding both into one
 * publish would rewrite both files on either — and ask WidgetKit to redraw a
 * widget whose content had not moved. iOS budgets roughly 40–70 reloads a day
 * across *all* of an app's widgets, so spending them on no-ops is how a widget
 * ends up stale all evening.
 *
 * And the drains are not interchangeable. A chore tick replays through
 * `useToggleCompletion`; a routine tick replays through `useToggleRoutine`,
 * which may complete a linked chore in the same transaction. A shared queue
 * would mean deciding what each key named by looking it up in a list that may
 * not have loaded yet — exactly how the first version of the chore drain threw
 * away every tick made before the app was opened.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';

import { safeDayStart } from '@/core/civil/daybreak';
import { linkedChoreTarget } from '@/core/routines/link';
import { routineWidgetSnapshot } from '@/core/widget/routineSnapshot';
import { inkByName } from '@/design/inks';
import { useUserId } from '@/stores/sessionStore';
import { nativeWidget, widgetAvailable, type WidgetTransport } from '../widget';
import { useToday } from '../today';
import { useHousehold, useMembers } from './useHousehold';
import { quantiseWindow, useOccurrences } from './useOccurrences';
import { useRoutineDay, useToggleRoutine } from './useRoutines';

interface Options {
  /** Off on web and in tests, where there is no widget to talk to. */
  readonly enabled?: boolean;
  /** Swapped in tests. */
  readonly transport?: WidgetTransport;
}

export function useRoutineWidgetSync({
  enabled = widgetAvailable,
  transport = nativeWidget,
}: Options = {}): void {
  const userId = useUserId();
  const household = useHousehold();
  const members = useMembers();
  const timeZone = household.data?.timeZone ?? 'UTC';
  const dayStartsAtHour = safeDayStart(household.data?.dayStartsAtHour);
  const today = useToday(timeZone, dayStartsAtHour);
  const weekStartsOn = (household.data?.weekStartsOn ?? 0) as 0 | 1 | 2 | 3 | 4 | 5 | 6;

  /*
   * `weeksBack: 2`, matching the chore drain, and `showOthers: false` only
   * because the day summary is unused here.
   *
   * **The owner filter is in `routineWidgetSnapshot`, and it is the only one.**
   * An earlier comment here called `showOthers` a privacy guard; it is not —
   * it shapes `day.summary`, which this hook never reads, while
   * `day.occurrences` carries every member's items regardless. Describing an
   * inert flag as a guard is how the real one later gets removed as redundant.
   *
   * The look-back is what the drain needs: a tap made before the app was last
   * opened is replayed against this list, and a window with no history drops a
   * tap made on one side of a week boundary.
   */
  const day = useRoutineDay(today, { showOthers: false, weeksBack: 2 });

  /**
   * The chore agenda, for a linked item's other half.
   *
   * The same window `useWidgetSync` quantises, so this costs no extra fetch:
   * react-query serves both from one cache entry.
   */
  const window = useMemo(() => quantiseWindow(today, weekStartsOn, 2, 1), [today, weekStartsOn]);
  const chores = useOccurrences(window);

  /**
   * Whether the routine on screen is the real one yet.
   *
   * The guard that matters, and the chore widget got it wrong first: it gated
   * on `household.data`, which is one fast query, while the lists it actually
   * projected returned `[]` for several round trips after that. So every cold
   * start published a `totalCount: 0` snapshot, which a widget renders as the
   * confident lie "Nothing left today."
   *
   * **A failed query counts as unloaded too**, which `isLoading` does not say:
   * `useQuery` sets it false once a query errors, leaving `data` undefined and
   * the projection `[]`. A transient 5xx therefore reaches the same empty
   * publish as a cold start, with everything reporting itself loaded, and the
   * widget's "Nothing in your routine today." is a confident lie either way.
   *
   * An empty result, an unloaded query and a failed one are three different
   * things, and only the first is worth publishing.
   */
  const ready =
    enabled &&
    userId !== null &&
    household.data !== undefined &&
    members.data !== undefined &&
    !day.isLoading &&
    day.error === null &&
    /*
     * **The chore query too, which the first version left out.**
     *
     * The drain looks a linked item's chore occurrence up in the agenda. The
     * routine queries are two reads and the chore ones are five, so the
     * routines routinely resolve first — and a tick replayed in that window
     * found no agenda, passed `chore: null`, wrote the routine completion and
     * then **acknowledged the key**. The chore half of `tick_routine` was lost
     * for good, with nothing queued and nothing logged.
     *
     * The publish does not need the agenda, so gating it on this costs a
     * fraction of a second of staleness on a cold start. The drain does, and it
     * is the half that cannot be repaired.
     */
    !chores.isLoading &&
    chores.error === null;

  const ink = useMemo(() => {
    const me = (members.data ?? []).find((member) => member.userId === userId);
    if (me === undefined) return null;
    const resolved = inkByName(me.accent);
    return { light: resolved.light, dark: resolved.dark };
  }, [members.data, userId]);

  const snapshot = useMemo(
    () =>
      routineWidgetSnapshot(day.occurrences, userId ?? '', today, ink, new Date().toISOString()),
    [day.occurrences, userId, today, ink],
  );

  /*
   * The write time is deliberately *not* in the comparison below. It changes on
   * every render, so including it would make every fingerprint unique and
   * rewrite the file — and ask WidgetKit for a reload — on each one.
   */
  const published = useRef<string>('');

  useEffect(() => {
    if (!ready) return;
    const { writtenAt: _ignored, ...comparable } = snapshot;
    const fingerprint = JSON.stringify(comparable);
    if (fingerprint === published.current) return;
    published.current = fingerprint;
    transport.publishRoutine(snapshot);
  }, [ready, snapshot, transport]);

  /*
   * Ticks and un-ticks made on the home screen.
   *
   * The widget writes an occurrence key and reloads its own timeline; the real
   * completion — through `tick_routine`, in one transaction with the linked
   * chore — happens here, through the same mutation the app's own checkbox
   * uses. Doing the write in Swift would mean a second copy of the completion
   * rules living in the extension.
   */
  const toggle = useToggleRoutine();
  /**
   * The mutation, behind a ref.
   *
   * `useMutation` returns a fresh object every render, so depending on it made
   * the chore drain tear down its `AppState` listener and read the native queue
   * on *every render of the root layout*. Kept current in an effect rather than
   * during render, which the React Compiler would bail out of.
   */
  const toggleRef = useRef(toggle);
  useEffect(() => {
    toggleRef.current = toggle;
  }, [toggle]);

  const occurrencesRef = useRef(day.occurrences);
  useEffect(() => {
    occurrencesRef.current = day.occurrences;
  }, [day.occurrences]);

  const agendaRef = useRef(chores.agenda);
  useEffect(() => {
    agendaRef.current = chores.agenda;
  }, [chores.agenda]);

  const draining = useRef(false);

  const drain = useCallback(async () => {
    /*
     * One drain at a time. The loop awaits each write, so a second drain
     * started by a foreground event mid-flight would try the same keys again.
     */
    if (draining.current) return;

    const ticks = transport.pendingRoutineTicks();
    const unticks = transport.pendingRoutineUnticks();
    if (ticks.length === 0 && unticks.length === 0) return;

    draining.current = true;
    try {
      /**
       * Un-ticks first.
       *
       * A tick and an un-tick of the same thing cannot both be queued — each
       * widget intent withdraws the key from the other queue — so the order is
       * not about correctness between the two. It is about the accident:
       * somebody who ticked the wrong row and took it back wants the
       * taking-back to land, and doing it first means a failure part-way
       * through a batch cannot leave the mistake written and the correction
       * queued.
       */
      for (const key of unticks) {
        const done = await apply(key, false);
        if (!done) return;
        transport.acknowledgeRoutineUnticks([key]);
      }

      for (const key of ticks) {
        const done = await apply(key, true);
        if (!done) break;
        transport.acknowledgeRoutineTicks([key]);
      }
    } finally {
      draining.current = false;
    }

    /**
     * One queued key, written through the real mutation.
     *
     * Returns false only when the *write* failed, which leaves the key queued
     * for the next launch — nothing is forgotten until the database has it,
     * which is the whole point of the two-call protocol.
     *
     * A key with nothing behind it, or one already in the state it is asking
     * for, returns true and is dropped: the item was archived, or the other
     * phone did the same thing, and retrying it for ever would block everything
     * queued behind it. Safe only because this runs when the queries have
     * resolved — the chore drain's first version ran on the first render, where
     * *every* key looked unknown, and silently threw away every tick made
     * before the app was opened.
     */
    async function apply(key: string, complete: boolean): Promise<boolean> {
      const occurrence = occurrencesRef.current.find(
        (candidate) => candidate.occurrenceKey === key,
      );
      if (occurrence === undefined) return true;
      if (complete === (occurrence.status === 'completed')) return true;

      /*
       * Looked up at replay time rather than carried in the queue.
       *
       * The widget has no idea what a linked chore is, and it should not: the
       * key it queued is a statement about the routine item, and which chore
       * occurrence that implies is a question only the engine can answer — on
       * the day the replay happens, which may not be the day of the tap.
       */
      const chore = linkedChoreTarget(
        agendaRef.current,
        occurrence.linkedChoreId,
        occurrence.dueOn,
      );

      try {
        await toggleRef.current.mutateAsync({
          occurrence,
          complete,
          /*
           * The occurrence's own day, not today.
           *
           * `on` becomes `completed_on`, and a tap made at eleven on Sunday
           * night and replayed when the app opens on Monday was completed on
           * Sunday. Passing today recorded it against a day it did not happen
           * on, with `due_on` still on the day of the tap — two columns
           * disagreeing about one event, which the stats screen reads.
           */
          on: occurrence.dueOn,
          chore,
        });
        return true;
      } catch {
        return false;
      }
    }
  }, [transport]);

  useEffect(() => {
    if (!ready) return;

    /*
     * `.catch` on both, and not decoratively: `pendingRoutineTicks` and its
     * acknowledgement are synchronous Expo `Function`s, which *throw* rather
     * than reject — and the read happens outside the try/finally. Inside an
     * async function that becomes an unhandled rejection, which red-boxes in
     * dev over an accessory feature.
     */
    void drain().catch(() => {});

    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void drain().catch(() => {});
    });
    return () => subscription.remove();
  }, [ready, drain]);
}
