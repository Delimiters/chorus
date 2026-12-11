/**
 * Keeping the home screen and the lock screen in step with the plan.
 *
 * Same shape as `useReminderSync`, and for the same reason: the snapshot is a
 * pure function of the plan, so "has anything changed that the widget should
 * show?" is answered by React re-rendering rather than by bookkeeping.
 *
 * It projects from the queries the plan screen itself uses. A second projection
 * with its own idea of which completions exist is how a widget ends up showing
 * a chore that was ticked an hour ago — the same failure `useReminderSync`
 * guards against, and the reason neither of them owns a query.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';

import { safeDayStart } from '@/core/civil/daybreak';
import { planFor } from '@/core/plan/plan';
import { dropReassignedAutoRows } from '@/core/plan/reassigned';
import {
  activityState,
  widgetSnapshot,
  type ActivityState,
  type InkByMember,
} from '@/core/widget/snapshot';
import { inkByName } from '@/design/inks';
import { useUserId } from '@/stores/sessionStore';
import { useFlagsByChore, useFlagsLoading } from './useFlags';
import { nativeWidget, widgetAvailable, type WidgetTransport } from '../widget';
import { useToday } from '../today';
import { useHousehold, useMembers } from './useHousehold';
import {
  quantiseWindow,
  useOccurrenceActions,
  useOccurrences,
  useToggleCompletion,
} from './useOccurrences';
import { useMyPlanEntries, usePlanUnavailable } from './usePlan';

interface Options {
  /** Off on web and in tests, where there is no widget to talk to. */
  readonly enabled?: boolean;
  /** Swapped in tests. */
  readonly transport?: WidgetTransport;
}

export function useWidgetSync({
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
   * `items`, not `agenda`: the collapse rule hides superseded misses, which is
   * right for a screen and wrong for matching plan entries by key — a planned
   * occurrence that the collapse hid would simply vanish from the widget.
   *
   * Two weeks back and one forward, quantised, which is a subset of the window
   * the plan screen already holds. So this costs no extra fetch.
   */
  const window = useMemo(() => quantiseWindow(today, weekStartsOn, 2, 1), [today, weekStartsOn]);
  const {
    items,
    chores,
    isLoading: occurrencesLoading,
    error: occurrencesError,
  } = useOccurrences(window);
  const entries = useMyPlanEntries(today);
  /*
   * `usePlanUnavailable`, not `usePlanLoading`. The two differ on a *failed*
   * fetch, and the difference is the whole subject of the note below.
   */
  const planUnavailable = usePlanUnavailable(today);
  const flagsByChore = useFlagsByChore();
  /**
   * `useFlagsLoading`, deliberately — not the "unavailable" variant.
   *
   * The asymmetry with the plan is the point. The plan decides **which rows
   * exist**, so publishing without it would show an empty day; an errored plan
   * has to block. Flags decide only the **order** of rows that exist, so
   * blocking on an errored flag read would stop the day being published at all
   * — and a persistent failure would freeze the widget on a stale day and leave
   * a Live Activity card that can never be ended.
   *
   * So: wait for the flags, but do not be held hostage by them. A fresh day in
   * imperfect order beats yesterday's day in perfect order.
   */
  const flagsLoading = useFlagsLoading();

  /**
   * Whether the plan on screen is the real one yet.
   *
   * **This is the guard that matters, and the first version got it wrong.** It
   * gated on `household.data`, which is one fast query — while
   * `useMyPlanEntries` returns `[]` and `useOccurrences` returns `[]` for
   * several round trips after that. So every cold start published a
   * `totalCount: 0` snapshot, which the widget renders as the confident lie
   * "Nothing left today.", and called `endActivity()` on a card that should
   * still have been up — then raised a fresh one a moment later.
   *
   * The same shape as the bug that seeded the chore chart from a household
   * that had not loaded yet.
   *
   * **And a failed query counts as unloaded**, which `isLoading` does not say:
   * `useQuery` sets it false once a query errors, leaving `data` undefined and
   * the projections empty. So a transient 5xx on one of the reads behind
   * `useOccurrences` reached the same `totalCount: 0` publish as a cold start,
   * with everything reporting itself loaded — and the widget's "Nothing left
   * today." is a confident lie either way. Found by a review of the reminder
   * sync, which had the identical gate and the identical hole.
   *
   * An empty result, an unloaded query and a failed one are three different
   * things, and only the first is worth publishing.
   *
   * Flags are the exception, for the reason on `flagsLoading` above.
   */
  const ready =
    enabled &&
    userId !== null &&
    household.data !== undefined &&
    members.data !== undefined &&
    !occurrencesLoading &&
    occurrencesError === null &&
    !planUnavailable &&
    !flagsLoading;

  /**
   * The same list the plan screen renders, filtered the same way.
   *
   * `dropReassignedAutoRows` was applied on the plan screen and **not** here
   * for one review round, which is the same defect on a second surface: a row
   * the fill stranded on your day after a reassignment stayed in the widget's
   * `totalCount`, so the home screen read "5 of 6 done" and could never say
   * "Nothing left today" — for a row that is invisible and untickable
   * everywhere in the app. Worse if that chore nags: `activityState` would put
   * it on the lock screen as the next thing to do, with no way to clear it.
   *
   * The widget shows what the plan decided to show. That sentence was in two
   * test fixtures here as a justification *before* it was true.
   */
  const planned = useMemo(
    () => dropReassignedAutoRows(planFor(entries, today, items), userId ?? ''),
    [entries, today, items, userId],
  );

  /**
   * Which chores asked to be insisted on.
   *
   * The same switch and the same set the reminder ladder uses — one checkbox,
   * one meaning — and from the query the window already pulled, so it costs no
   * fetch. It is what decides whether there is a persistent card at all: the
   * first version raised one whenever anything was outstanding, which put a
   * permanent box on the lock screen for an ordinary day.
   */
  const insistKey = chores
    .filter((chore) => chore.nagUntilDone)
    .map((chore) => chore.id)
    .sort()
    .join('|');

  /*
   * Memoised on the *key*, not on `chores`.
   *
   * `useOccurrences` returns `choresQuery.data?.chores ?? []`, which is a fresh
   * array literal whenever `data` is undefined — reachable when that query has
   * errored, since `isLoading` goes false while `data` stays undefined. Keyed
   * on `chores` this Set was then a new object every render, and the effects
   * that depend on it tore down and re-added their `AppState` listener on every
   * render of the root layout.
   */
  const insistChoreIds = useMemo(
    () => new Set(insistKey === '' ? [] : insistKey.split('|')),
    [insistKey],
  );

  const inkByMember = useMemo<InkByMember>(() => {
    const map: Record<string, { light: string; dark: string }> = {};
    for (const member of members.data ?? []) {
      const ink = inkByName(member.accent);
      map[member.userId] = { light: ink.light, dark: ink.dark };
    }
    return map;
  }, [members.data]);

  /*
   * The write time is deliberately *not* in the comparison below.
   *
   * It changes on every render, so including it would make every fingerprint
   * unique and rewrite the file — and ask WidgetKit for a reload — on each one.
   * iOS budgets roughly 40-70 reloads a day; spending them on no-ops is how a
   * widget ends up stale all evening.
   */
  const published = useRef<string>('');
  /** The card last asked for, as JSON. `'null'` means "asked for none". */
  const cardShown = useRef<string>('');
  /**
   * Serialises calls into ActivityKit.
   *
   * Two unawaited `showActivity` calls can each observe an empty
   * `Activity.activities` and each reach `Activity.request`, leaving two cards
   * for the same day — after which only the first one found is ever updated and
   * the other sits there with a frozen chore. Reachable on a cold start, where
   * the snapshot changes once when the occurrences land and again when the
   * member inks do.
   */
  const activityQueue = useRef<Promise<unknown>>(Promise.resolve());

  const pushActivity = useCallback((fn: () => Promise<unknown>) => {
    activityQueue.current = activityQueue.current.then(fn, fn).catch(() => {
      /*
       * Swallowed on purpose, and explicitly. Expo rejects on an argument
       * mismatch, and an unhandled rejection in a side-effect hook is a
       * red-box in dev over an accessory feature. The transport's own
       * failures are already reported as `false`.
       */
    });
  }, []);

  /**
   * Raises, updates or ends the card to match `state`.
   *
   * Gated separately from the snapshot, which is the whole point. There was one
   * fingerprint over the snapshot and an early `return` in front of
   * `activityState` — sound while the card was a pure function of the snapshot,
   * and wrong the moment it gained a third input the snapshot does not carry.
   * `nagUntilDone` is deliberately absent from `WidgetRow`, so turning the
   * switch off changed nothing the fingerprint could see: the effect returned
   * early, `endActivity` was never called, and the card stayed on the lock
   * screen until the app was restarted or something else on the plan changed.
   * Turning it on was equally invisible.
   */
  const syncCard = useCallback(
    (state: ActivityState | null) => {
      const fingerprint = JSON.stringify(state);
      if (fingerprint === cardShown.current) return;
      cardShown.current = fingerprint;

      if (state === null) {
        /*
         * Ends the card when no outstanding chore has asked to insist — which
         * covers a finished plan, an empty one, and the ordinary case of a day
         * with work on it and nothing urgent enough to pin to the lock screen.
         * A card that outlives its reason is worse than no card.
         */
        pushActivity(() => transport.endActivity());
      } else {
        pushActivity(() => transport.showActivity(today, state));
      }
    },
    [pushActivity, today, transport],
  );

  /**
   * Which chores anybody has flagged.
   *
   * Anybody's, not only yours — "flagged means flagged" is the rule the rest of
   * the app follows, and a flag Emily raised is still the household saying this
   * one matters. Keyed like `insistChoreIds` so the Set is stable across
   * renders.
   */
  const flagKey = [...flagsByChore.keys()].sort().join('|');
  const flaggedChoreIds = useMemo(
    () => new Set(flagKey === '' ? [] : flagKey.split('|')),
    [flagKey],
  );

  const snapshot = useMemo(
    () => widgetSnapshot(planned, today, inkByMember, new Date().toISOString(), flaggedChoreIds),
    [planned, today, inkByMember, flaggedChoreIds],
  );

  const card = useMemo(
    () => activityState(planned, inkByMember, insistChoreIds, flaggedChoreIds),
    [planned, inkByMember, insistChoreIds, flaggedChoreIds],
  );

  useEffect(() => {
    if (!ready) return;

    /*
     * Two gates, one effect. The snapshot is rewritten only when its own
     * content changed — iOS budgets roughly 40-70 widget reloads a day and
     * spending them on no-ops is how a widget ends up stale all evening —
     * while the card is compared against what was last asked for.
     */
    const { writtenAt: _ignored, ...comparable } = snapshot;
    const fingerprint = JSON.stringify(comparable);
    if (fingerprint !== published.current) {
      published.current = fingerprint;
      transport.publish(snapshot);
    }

    syncCard(card);
  }, [ready, snapshot, card, transport, syncCard]);

  /*
   * Ticks and un-ticks made from the home screen or the lock screen.
   *
   * The widget writes an occurrence key and reloads its own timeline; the real
   * completion — right day, right key, interval chores re-anchored — happens
   * here, through the same mutation the app's own checkbox uses. Doing the
   * write in Swift would mean a second copy of the completion rules, and the
   * two would disagree about exactly the things this project has been bitten
   * by: which day a tick belongs to, and what it does to the next due date.
   */
  const toggle = useToggleCompletion();
  /**
   * The mutation, behind a ref.
   *
   * `useMutation` returns a fresh object every render, so depending on it made
   * the drain effect tear down its `AppState` listener and read the native
   * queue on *every render of the root layout*. Kept current in an effect
   * rather than during render, which the React Compiler would bail out of.
   */
  const toggleRef = useRef(toggle);
  useEffect(() => {
    toggleRef.current = toggle;
  }, [toggle]);

  /** Un-skipping, for a widget row that was skipped rather than completed. */
  const { clear } = useOccurrenceActions();
  const clearRef = useRef(clear);
  useEffect(() => {
    clearRef.current = clear;
  }, [clear]);

  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const draining = useRef(false);

  const drain = useCallback(async () => {
    /*
     * One drain at a time. This one is real: the loop awaits each write, so a
     * second drain started by a foreground event mid-flight would try the same
     * keys again. (The first version held this flag across a loop with no
     * `await` in it, where it could never be observed as set.)
     */
    if (draining.current) return;

    const keys = transport.pendingTicks();
    const unticks = transport.pendingUnticks();
    if (keys.length === 0 && unticks.length === 0) return;

    draining.current = true;
    try {
      /*
       * Un-ticks first.
       *
       * A tick and an un-tick of the same thing cannot both be queued — each
       * widget intent withdraws the key from the other queue — so the order is
       * not about correctness between the two. It is about the
       * accident: somebody who ticked the wrong row and took it back wants the
       * taking-back to land, and doing it first means a failure part-way
       * through a batch cannot leave the mistake written and the correction
       * queued.
       */
      for (const key of unticks) {
        const item = itemsRef.current.find((candidate) => candidate.occurrenceKey === key);

        /*
         * Two ways to be finished, and they are undone differently.
         *
         * `WidgetRow.done` is `completed || skipped`, so a **skipped** row
         * draws a filled box and now offers to take it back — and for one
         * review round only `completed` had a write behind it. The result was
         * an undo that visibly worked and silently reverted: `markUndone`
         * emptied the box and dropped the header count, the queued un-tick was
         * acknowledged with no write, and the next publish filled it in again.
         *
         * That is the mirror of the bug a finished row being inert used to
         * cause. A button with no write behind it is the same lie as a box
         * with no button.
         */
        if (item === undefined) {
          transport.acknowledgeUnticks([key]);
          continue;
        }

        try {
          if (item.status === 'completed') {
            await toggleRef.current.mutateAsync({ item, complete: false });
          } else if (item.status === 'skipped') {
            // One row in the exceptions table, so un-skip is the same delete
            // as "put it back" — see `useOccurrenceActions`.
            await clearRef.current.mutateAsync(item);
          } else {
            // Neither: nothing to take back, and retrying it for ever would
            // block everything queued behind it.
            transport.acknowledgeUnticks([key]);
            continue;
          }
          transport.acknowledgeUnticks([key]);
        } catch {
          /*
           * `return`, not `break`. A failed un-tick means the backend is
           * unreachable, and the ticks below would fail the same way — the two
           * queues are key-disjoint so nothing is left half-applied either
           * way, but a round trip is saved.
           */
          return;
        }
      }

      /**
       * Acknowledged one at a time, after the write lands.
       *
       * Nothing is forgotten until the database has it, which is the whole
       * point of the two-call protocol: a tick made on the lock screen and
       * replayed while offline stays queued for the next launch instead of
       * disappearing.
       */
      for (const key of keys) {
        const item = itemsRef.current.find((candidate) => candidate.occurrenceKey === key);

        /*
         * A key with nothing behind it is acknowledged and dropped. It means
         * the chore was archived, or rescheduled so its key changed, and the
         * tick has nowhere to land — keeping it would retry it forever.
         *
         * Safe only because this runs when the queries have resolved: the
         * earlier version drained on the first render, where *every* key
         * looked unknown, and silently threw away every tick made before the
         * app was opened.
         */
        if (item === undefined || item.status === 'completed' || item.status === 'skipped') {
          transport.acknowledgeTicks([key]);
          continue;
        }

        try {
          await toggleRef.current.mutateAsync({ item, complete: true });
          transport.acknowledgeTicks([key]);
        } catch {
          /*
           * Left in the queue, and the drain stops. Offline is the usual
           * cause, and the rest of the batch would fail the same way.
           */
          break;
        }
      }
    } finally {
      draining.current = false;
    }
  }, [transport]);

  useEffect(() => {
    if (!ready) return;

    /*
     * `.catch` on both, and not decoratively: `pendingTicks` and
     * `acknowledgeTicks` are synchronous Expo `Function`s, which *throw*
     * rather than reject — and `pendingTicks` is called outside the
     * try/finally. Inside an async function that becomes an unhandled
     * rejection, which red-boxes in dev over an accessory feature.
     */
    void drain().catch(() => {});

    /*
     * On every foreground, which is also what keeps the Live Activity honest:
     * its `staleDate` is four hours out, and iOS dims a card past it to say
     * "this may be out of date". Re-publishing on foreground is what the
     * staleDate comment claims happens — it did not, before this.
     */
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void drain().catch(() => {});
      /*
       * Through the same path as the effect, so a foreground can *end* a card
       * as well as raise one. The old version was `if (state !== null) show`
       * with no `else`, which meant foregrounding could never clear a stale
       * card — the only other thing that would have rescued the bug above.
       *
       * `cardShown` is cleared first because this is also the staleness
       * refresh: iOS dims a card past its four-hour `staleDate`, and re-asking
       * for an identical one is exactly what undims it.
       */
      cardShown.current = '';
      syncCard(card);
    });
    return () => subscription.remove();
  }, [ready, drain, card, syncCard]);
}
