/**
 * Keeping two phones in step.
 *
 * One channel per household. Each change invalidates the queries whose stored
 * rows that table supplies — the map is in `../realtimeKeys`, and so is the
 * reasoning for narrowing this from one whole-household invalidation per event.
 *
 * **Still no surgical cache patching.** Nothing here writes a row into a cache;
 * every entry in that map names keys to *refetch*, so a wrong one makes a
 * screen stale until the next foreground rather than wrong. That was the real
 * content of the "correctness over cleverness" argument this replaced.
 *
 * Two things keep it cheap. The occurrence list is *computed*, so a refetch of
 * one small table re-derives the whole agenda with no extra round trips. And
 * the invalidation is debounced, so completing four chores in a row is one
 * refetch pass rather than four.
 */

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { useActiveHouseholdId } from '@/stores/sessionStore';
import { qk } from '../queryKeys';
import { filterFor, keysForTables, TABLES, type RealtimeTable } from '../realtimeKeys';
import { supabase } from '../supabase';

/**
 * Long enough to coalesce a burst, short enough to feel immediate.
 *
 * A completion writes one row and the resulting UPDATE/INSERT events arrive
 * within milliseconds of each other; 250ms turns a flurry into one refetch
 * while staying well under the threshold where a change feels delayed.
 */
const DEBOUNCE_MS = 250;

/*
 * The table list and what each table feeds now live together in
 * `../realtimeKeys`, so a table cannot be subscribed with no mapping. Re-read
 * that file before adding one: the reasoning for narrowing this from a whole-
 * household invalidation is there, and so is the rule for a new entry.
 */

export function useRealtimeHousehold(): void {
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Bumped to rebuild the channel after a failed join.
   *
   * A channel that has errored cannot be re-subscribed — the only way back is
   * a new one — so the retry re-runs this effect rather than calling
   * `subscribe` again on a corpse.
   */
  const [generation, setGeneration] = useState(0);
  /**
   * Consecutive failed joins, for the backoff.
   *
   * A ref rather than a local: the retry works by re-running this effect, so
   * anything held in the effect's own closure resets on every attempt and the
   * backoff never grows. Reset on a successful join.
   */
  const attempts = useRef(0);

  useEffect(() => {
    if (householdId === null) return;

    /**
     * Everything this household holds.
     *
     * Kept for the two cases where it is the honest answer: coming back to the
     * app, and re-joining a channel that dropped. Realtime does not replay what
     * happened while the socket was down, so "anything may have changed" is
     * literally true there — and both are rare enough that the cost the
     * per-table map exists to avoid does not apply.
     */
    const invalidateAll = () => {
      void queryClient.invalidateQueries({ queryKey: qk.household(householdId) });
    };

    /**
     * Only what the tables that fired actually feed.
     *
     * One tick of one checkbox used to refetch every active query under the
     * household prefix — about fifteen round trips, twice, since your own write
     * echoes back through this channel. See `../realtimeKeys`.
     */
    const invalidateFor = (tables: ReadonlySet<RealtimeTable>) => {
      for (const key of keysForTables(tables, householdId)) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    };

    /**
     * Which tables have fired since the debounce last ran, and whether a
     * catch-up is owed.
     *
     * A set rather than one table, because the debounce exists to coalesce a
     * burst and a burst can span tables: ticking a routine item linked to a
     * chore writes both completion tables in one transaction.
     */
    let pending = new Set<RealtimeTable>();
    let pendingAll = false;

    const flush = () => {
      timer.current = null;
      const tables = pending;
      const all = pendingAll;
      pending = new Set();
      pendingAll = false;
      if (all) invalidateAll();
      else invalidateFor(tables);
    };

    const schedule = (table: RealtimeTable | null) => {
      /*
       * A catch-up subsumes any table in the same burst, so the two are not
       * additive: `pendingAll` wins and the set is not consulted.
       */
      if (table === null) pendingAll = true;
      else pending.add(table);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(flush, DEBOUNCE_MS);
    };

    const channel = supabase.channel(`household:${householdId}`);
    for (const table of TABLES) {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table,
          /**
           * Server-side filter, so another household's traffic never reaches
           * this device. RLS already stops it being *readable*; this stops it
           * being *sent*, which matters on a metered connection.
           *
           * **The column is per table**, from `../realtimeKeys`:
           * `household_id` for everything that belongs to a household, and `id`
           * for `households` itself. This was `household_id` for every table,
           * which is a filter naming a column that table does not have — it
           * matches nothing and reports nothing.
           *
           * It only works on DELETE where replica identity is FULL — otherwise
           * Postgres emits just the primary key and there is no `household_id`
           * to match on. The core schema sets FULL on `chore_completions` and
           * `chore_exceptions` for exactly this reason: un-ticking a chore and
           * undoing a skip are both deletes, and both need to reach the other
           * phone. `chores` does not need it (DELETE is revoked; archiving is an
           * update), and `household_members` will if a "leave household" action
           * is ever added.
           */
          filter: filterFor(table, householdId),
        },
        () => schedule(table),
      );
    }
    /**
     * Subscribing, and noticing when it fails.
     *
     * `void channel.subscribe()` threw the status away. A channel that never
     * joined — a dropped socket at the wrong moment, a token refresh landing
     * mid-handshake — left the phone with **no realtime at all**, silently and
     * for the life of the screen: this effect only re-runs when the household
     * or the query client changes, which is to say never. Jake:
     *
     * > "sometimes when emily archives or edits a chore on her daily plan, it
     * > still shows up on mine unchanged"
     *
     * `chores` is published and subscribed, so the delivery path was right;
     * what was missing was noticing that nobody was listening.
     *
     * Two things happen here. A failure retries with backoff, because one
     * failed join should not cost the session. And a *successful* join
     * invalidates once — realtime does not replay what happened while the
     * socket was down, so re-joining without catching up leaves exactly the
     * stale screen this is meant to prevent.
     */
    let retry: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const join = () => {
      channel.subscribe((status) => {
        if (disposed) return;

        if (status === 'SUBSCRIBED') {
          attempts.current = 0;
          /*
           * Through the debounce, not straight to `invalidate`.
           *
           * A flapping connection joins repeatedly, and an un-debounced catch-up
           * refetched the whole household on each one — the storm the debounce
           * exists to stop, entered by the one path that skipped it.
           *
           * `null` for "everything": a re-join means the socket was down for
           * an unknown stretch and realtime replays nothing, so no set of
           * tables describes what may have moved.
           */
          schedule(null);
          return;
        }

        /*
         * `CLOSED` is also how a deliberate `removeChannel` reports itself, and
         * `disposed` above is what tells the two apart — without it, unmounting
         * would schedule a reconnect to a channel that no longer exists.
         */
        if (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT' && status !== 'CLOSED') return;

        /*
         * 1s, 2s, 4s … capped at 30.
         *
         * The counter lives in a **ref**, not in this closure. As a local it
         * was re-initialised to zero every time the effect re-ran — and the
         * only thing that re-runs the effect is the retry itself, so the
         * backoff was a flat one-second loop for ever. On a phone with no
         * signal that is a websocket torn down and thirteen subscription
         * filters re-sent once a second, all night: precisely the hammering
         * this comment claimed to avoid.
         */
        const wait = Math.min(30_000, 1000 * 2 ** attempts.current);
        attempts.current += 1;
        if (retry !== null) clearTimeout(retry);
        retry = setTimeout(() => {
          retry = null;
          if (disposed) return;
          /*
           * A failed channel cannot be re-subscribed, so this rebuilds from
           * scratch by re-running the effect's own teardown and setup — which
           * is what bumping `generation` does.
           */
          setGeneration((n) => n + 1);
        }, wait);
      });
    };
    join();

    /**
     * Realtime does not replay what happened while the socket was down, so
     * coming back to the app needs one invalidation regardless — otherwise you
     * return to a list that is however stale as the time you were away.
     */
    const onAppState = (next: AppStateStatus) => {
      if (next === 'active') invalidateAll();
    };
    const subscription = AppState.addEventListener('change', onAppState);

    return () => {
      disposed = true;
      if (retry !== null) clearTimeout(retry);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      subscription.remove();
      void supabase.removeChannel(channel);
    };
  }, [householdId, queryClient, generation]);
}
