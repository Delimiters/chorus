/**
 * The composition point: server state meets the pure engine.
 *
 * There is deliberately **no occurrences query**. Occurrences are not server
 * state — nothing to fetch, nothing to cache, nothing to invalidate. This hook
 * fetches the three things that *are* stored (chores, completions, exceptions)
 * and runs the projector over them inside a `useMemo`.
 *
 * The payoff: editing a chore re-renders the whole agenda with zero network
 * round trips, and every screen can be tested by handing fixtures straight to
 * the projector. See docs/ARCHITECTURE.md.
 */

import { safeDayStart } from '@/core/civil/daybreak';
import { useQuery, useQueryClient, useMutation, skipToken } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';

import { addDays, compareCivil, startOfWeek } from '@/core/civil/date';
import type { CalendarConfig, CivilDate, DateWindow } from '@/core/civil/types';
import {
  buildTodayView,
  collapseSupersededMisses,
  toAgendaItems,
  type AgendaItem,
} from '@/core/occurrence/agenda';
import { projectOccurrences } from '@/core/occurrence/project';
import type { CompletionInput, ExceptionInput } from '@/core/occurrence/types';
import { useActiveHouseholdId, useUserId } from '@/stores/sessionStore';
import {
  clearException,
  completeOccurrence,
  listChores,
  listCompletions,
  listCompletionsForChores,
  listExceptions,
  listTurnOverrides,
  setTurnOverride,
  listExceptionsForChores,
  listOneTimeChores,
  rescheduleOccurrence,
  skipOccurrence,
  uncompleteOccurrence,
  type Chore,
} from '../api/chores';
import { qk } from '../queryKeys';
import { useHousehold, useMembers } from './useHousehold';
import { useToday } from '../today';

/**
 * Quantises a window to whole weeks.
 *
 * The query key contains the window, so an unquantised one would change every
 * time `today` moved and trigger a refetch storm. Snapping to week boundaries
 * means the key is stable for seven days at a time.
 */
export function quantiseWindow(
  around: CivilDate,
  weekStartsOn: CalendarConfig['weekStartsOn'],
  weeksBack: number,
  weeksForward: number,
): DateWindow {
  const start = addDays(startOfWeek(around, weekStartsOn), -weeksBack * 7);
  const end = addDays(startOfWeek(around, weekStartsOn), weeksForward * 7 - 1);
  return { start, end };
}

interface OccurrencesResult {
  /**
   * Every projected occurrence in the window, uncollapsed.
   *
   * The calendar wants these: collapsing is a Today-screen product decision, and
   * applying it here stripped the grid of every superseded past dot — which is
   * the one thing the grid exists to show.
   */
  readonly items: readonly AgendaItem[];
  /** The same occurrences with superseded misses collapsed. What Today shows. */
  readonly agenda: readonly AgendaItem[];
  readonly chores: readonly Chore[];
  readonly today: CivilDate;
  readonly window: DateWindow;
  readonly calendar: CalendarConfig;
  readonly isLoading: boolean;
  readonly error: Error | null;
  /** Chores whose stored shape the engine could not read. */
  readonly unreadable: readonly string[];
  /** Refetch everything this household's agenda is built from. */
  readonly refetch: () => Promise<void>;
}

/**
 * The roster the `everyone` fan-out is given, which always contains you.
 *
 * `(members.data ?? []).map(...)` was the bug behind a row that vanished and
 * came back in a loop. An `everyone` chore produces **one occurrence per
 * member**, so an empty roster produces none at all — and the plan drops an
 * entry whose occurrence is missing rather than rendering a row that cannot be
 * ticked. The two together turn "the roster is not loaded" into "your shared
 * work is not on your day", silently, with the screen otherwise looking ready.
 *
 * The roster goes missing for more reasons than a first load: the query errors
 * and `data` is `undefined` while `isLoading` is already false, the household
 * id changes and the key with it, or — the one that cost a day — the read is
 * refused by RLS, which PostgREST reports as *success with no rows*. A refusal
 * is indistinguishable from "this household has no members" at this layer.
 *
 * So the one member we can assert from a source that cannot come back empty —
 * the signed-in user — is added back. You are necessarily a member of the
 * household you are looking at, which makes this a no-op on every healthy
 * read and the difference between a visible row and a vanished one otherwise.
 * Your housemate's copy can still be briefly absent; yours cannot, and yours
 * is the one your plan is built from.
 */
function rosterWithSelf(
  members: readonly { readonly userId: string }[] | undefined,
  userId: string | null,
): readonly string[] {
  const roster = (members ?? []).map((m) => m.userId);
  if (userId === null || roster.includes(userId)) return roster;
  return [...roster, userId];
}

/**
 * Projected occurrences over a window.
 *
 * The window must already be quantised — pass one from {@link quantiseWindow}.
 */
export function useOccurrences(window: DateWindow): OccurrencesResult {
  const householdId = useActiveHouseholdId();
  const household = useHousehold();
  const timeZone = household.data?.timeZone ?? 'UTC';
  const dayStartsAtHour = safeDayStart(household.data?.dayStartsAtHour);
  const today = useToday(timeZone, dayStartsAtHour);

  const calendar = useMemo<CalendarConfig>(
    () => ({ weekStartsOn: (household.data?.weekStartsOn ?? 0) as CalendarConfig['weekStartsOn'] }),
    [household.data?.weekStartsOn],
  );

  const choresQuery = useQuery({
    queryKey: qk.chores(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listChores(householdId),
  });

  const completionsQuery = useQuery({
    queryKey: qk.completions(householdId ?? '__none__', window.start, window.end),
    queryFn:
      householdId === null
        ? skipToken
        : () => listCompletions(householdId, window.start, window.end),
  });

  const exceptionsQuery = useQuery({
    queryKey: qk.exceptions(householdId ?? '__none__', window.start, window.end),
    queryFn:
      householdId === null
        ? skipToken
        : () => listExceptions(householdId, window.start, window.end),
  });

  /*
   * "Actually, this one's mine." Unwindowed, so it does not refetch as the
   * window slides — see `qk.turns`.
   */
  const turnsQuery = useQuery({
    queryKey: qk.turns(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listTurnOverrides(householdId),
  });

  const members = useMembers();
  const userId = useUserId();

  /**
   * Interval chores need **every** completion they have, not this window's.
   *
   * `anchorToCompletion` sets the phase of an "every N days" series from the
   * last completion whenever it was, so filtering completions by `due_on` — as
   * the windowed query above does, correctly, for everything else — feeds it a
   * different input per screen and it computes different due dates for the same
   * chore on each. Worse, the re-anchoring then *expired*: once a completion
   * fell out of Today's two-week lookback the chore snapped back onto the fixed
   * grid and the dates it had been rightly skipping reappeared as overdue.
   *
   * Only interval chores, because they are the only rule the anchoring touches,
   * and a two-person household's ticks are a few kilobytes.
   */
  const intervalChoreIds = useMemo(
    () =>
      (choresQuery.data?.chores ?? [])
        .filter((c) => c.schedule.rule.kind === 'daily')
        .map((c) => c.id),
    [choresQuery.data],
  );

  const intervalCompletionsQuery = useQuery({
    queryKey: qk.completionsForChores(householdId ?? '__none__', intervalChoreIds),
    queryFn:
      householdId === null
        ? skipToken
        : () => listCompletionsForChores(householdId, intervalChoreIds),
    enabled: householdId !== null && intervalChoreIds.length > 0,
  });

  /**
   * The two completion queries, de-duplicated by occurrence key.
   *
   * They overlap: a recent completion of an interval chore is in both. Passing
   * it twice would apply the same re-anchor twice and walk the series forward
   * by an extra N days.
   */
  const completions = useMemo(() => {
    const merged = new Map<string, CompletionInput>();
    for (const c of (completionsQuery.data ?? []) as CompletionInput[])
      merged.set(c.occurrenceKey, c);
    for (const c of (intervalCompletionsQuery.data ?? []) as CompletionInput[])
      merged.set(c.occurrenceKey, c);
    return [...merged.values()];
  }, [completionsQuery.data, intervalCompletionsQuery.data]);

  const projected = useMemo(() => {
    const chores = choresQuery.data?.chores ?? [];
    if (chores.length === 0) return [];

    const projected = projectOccurrences(
      {
        chores,
        completions,
        exceptions: (exceptionsQuery.data ?? []) as ExceptionInput[],
        memberIds: rosterWithSelf(members.data, userId),
        turns: turnsQuery.data ?? [],
        today,
      },
      calendar,
      window,
    );
    return projected;
  }, [
    choresQuery.data,
    completions,
    exceptionsQuery.data,
    turnsQuery.data,
    members.data,
    userId,
    today,
    calendar,
    window,
  ]);

  /**
   * Both views derive from the **projector's** output, not from each other.
   *
   * This was wrong and the bug was invisible: `items` used to be
   * `toAgendaItems(projected)`, which strips displaced occurrences, and the
   * agenda was then collapsed from `items`. So the collapse rule never saw a
   * displaced occurrence and the whole mechanism added to support it was inert
   * in the running app while its unit tests — which call the collapse directly —
   * passed. `AgendaItem extends ProjectedOccurrence`, so the double conversion
   * type-checked in silence.
   */
  const calendarItems = useMemo(() => toAgendaItems(projected, today), [projected, today]);
  const agenda = useMemo(() => collapseSupersededMisses(projected, today), [projected, today]);

  /**
   * Broad rather than surgical, and deliberately so — a household's whole
   * dataset is a few kilobytes, and this runs on pull-to-refresh and on a failed
   * load, both of which want "get me back to the truth", not "get me back to a
   * carefully reasoned subset of the truth".
   */
  const queryClient = useQueryClient();
  const refetch = useCallback(async () => {
    if (householdId === null) return;
    await queryClient.invalidateQueries({ queryKey: qk.household(householdId) });
  }, [householdId, queryClient]);

  return {
    items: calendarItems,
    agenda,
    chores: choresQuery.data?.chores ?? [],
    today,
    window,
    calendar,
    /*
     * The interval query counts, for both.
     *
     * Left out, a failed fetch silently put every interval chore back on the
     * fixed grid — the precise bug this hook's second completions query exists
     * to fix — with `error` null and nothing for pull-to-refresh to report. And
     * omitting it from `isLoading` let the other three settle first, so rows
     * painted on grid dates, flashed as overdue, then jumped.
     */
    /*
     * Turn overrides and the roster are in here for the same reason the
     * interval completions are, one paragraph up.
     *
     * A turns fetch that has not landed silently reverts every override to the
     * rotation's answer — and `PlanView` does not merely *render* that answer,
     * it writes plan rows from it, so a chore Emily took would be planned onto
     * Jake's day and persisted. The roster matters for the same reason: the
     * projector drops an override whose member is not in `memberIds`, and
     * `memberIds` is `[]` until `useMembers` resolves, so every override
     * disappears on the first paint.
     */
    isLoading:
      choresQuery.isLoading ||
      completionsQuery.isLoading ||
      intervalCompletionsQuery.isLoading ||
      exceptionsQuery.isLoading ||
      turnsQuery.isLoading ||
      members.isLoading,
    error:
      (choresQuery.error as Error | null) ??
      (completionsQuery.error as Error | null) ??
      (intervalCompletionsQuery.error as Error | null) ??
      (exceptionsQuery.error as Error | null) ??
      (turnsQuery.error as Error | null),
    unreadable: choresQuery.data?.unreadable ?? [],
    refetch,
  };
}

/**
 * One-time chores outstanding from outside the agenda window, on either side.
 *
 * The collapse rule says a one-time chore never expires, but the window it
 * collapses is only a few weeks wide — so "renew the passport", set eight months
 * ago, was silently absent from Today and the screen cheerfully said "All clear".
 * The guarantee was true of the function and false of the product.
 *
 * Forward as well as back, and the forward half is newer. A chore can now be
 * asked to appear before it is due (`showFrom`), and that decides *status* —
 * but an occurrence dated beyond the window is never fetched, so there is
 * nothing for the status to be about. Twenty-one chores due at the end of the
 * month sat invisible on Today for exactly this reason while every one of them
 * was, by the engine's reckoning, due.
 *
 * These need their own fetch precisely because no sane window contains them.
 */
function useLingeringOneTimeChores(
  today: CivilDate,
  calendar: CalendarConfig,
  window: DateWindow,
): { items: readonly AgendaItem[]; error: Error | null } {
  const householdId = useActiveHouseholdId();
  const members = useMembers();
  const userId = useUserId();

  const choresQuery = useQuery({
    queryKey: qk.oneTimeChores(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listOneTimeChores(householdId),
  });

  const choreIds = useMemo(
    () => (choresQuery.data?.chores ?? []).map((c) => c.id),
    [choresQuery.data],
  );

  const completionsQuery = useQuery({
    queryKey: qk.completionsForChores(householdId ?? '__none__', choreIds),
    queryFn:
      householdId === null ? skipToken : () => listCompletionsForChores(householdId, choreIds),
    enabled: householdId !== null && choreIds.length > 0,
  });

  /**
   * Their exceptions, fetched for the same reason as their completions.
   *
   * Omitting these made skip and reschedule silent no-ops on exactly these
   * rows — and Phase 6 is what made them tappable. Skipping wrote the exception,
   * the next render ignored it, the row stayed put, and tapping again hit the
   * unique constraint, which the API maps to success. A chore that cannot be
   * skipped and never says why.
   */
  const exceptionsQuery = useQuery({
    queryKey: qk.exceptionsForChores(householdId ?? '__none__', choreIds),
    queryFn:
      householdId === null ? skipToken : () => listExceptionsForChores(householdId, choreIds),
    enabled: householdId !== null && choreIds.length > 0,
  });

  const items = useMemo(() => {
    const chores = choresQuery.data?.chores ?? [];
    if (chores.length === 0) return [];

    // Wide enough to hold any of them; each yields exactly one occurrence, so
    // the width costs nothing. Bounded above by the agenda window's start, so an
    // occurrence never appears both here and there.
    const input = {
      chores,
      completions: (completionsQuery.data ?? []) as CompletionInput[],
      exceptions: (exceptionsQuery.data ?? []) as ExceptionInput[],
      memberIds: rosterWithSelf(members.data, userId),
      today,
    };

    /*
     * Two projections, not one wide one.
     *
     * The projector pads its window by 31 days each side and refuses anything
     * over 400 days, so a single range covering both directions would trip
     * that guard — loudly, which is what the guard is for.
     *
     * Each range stops short of the agenda window, so an occurrence can never
     * appear both here and there.
     */
    const behind = projectOccurrences(input, calendar, {
      start: addDays(window.start, -MAX_LOOKBACK_DAYS),
      end: addDays(window.start, -1),
    });
    const ahead = projectOccurrences(input, calendar, {
      start: addDays(window.end, 1),
      end: addDays(today, MAX_LOOKAHEAD_DAYS),
    });

    /*
     * Outstanding, or coming soon enough to be worth knowing about.
     *
     * This used to keep only due-and-overdue, on the argument that a chore due
     * in October is `upcoming` and Today should stay a list of things to
     * actually do — and `showFrom` was how anything else earned its place.
     *
     * With that field gone, dropping `upcoming` here would make a one-time
     * chore outside the projection window invisible again however close it got,
     * which is the complaint this hook was written for. The horizon rule is the
     * screen's to apply; this one's job is only to fetch what the window
     * misses.
     */
    return toAgendaItems(
      [...behind, ...ahead].filter(
        (o) => o.status === 'due' || o.status === 'overdue' || o.status === 'upcoming',
      ),
      today,
    );
  }, [
    choresQuery.data,
    completionsQuery.data,
    exceptionsQuery.data,
    members.data,
    userId,
    today,
    calendar,
    window,
  ]);

  return {
    items,
    error:
      (choresQuery.error as Error | null) ??
      (completionsQuery.error as Error | null) ??
      (exceptionsQuery.error as Error | null),
  };
}

/**
 * How far back Today reaches for a forgotten one-time chore.
 *
 * Not 366, which is what this wanted to be: the projector pads the window by 31
 * days on each side to catch occurrences rescheduled across the edge, so a
 * year-long request came to 428 days and tripped the 400-day cap — loudly, which
 * is exactly what that guard is for. 330 leaves room for the padding and still
 * covers "I set this eleven months ago and forgot".
 */
const MAX_LOOKBACK_DAYS = 330;

/**
 * How far ahead Today reaches for a chore asked to appear before it is due.
 *
 * Same bound as the lookback and for the same reason: it is a separate
 * projection, so each stays inside the engine's 400-day ceiling once the
 * projector's 31-day padding is added at both ends.
 */
const MAX_LOOKAHEAD_DAYS = 330;

/** The Today screen's data, arranged as the design specifies. */
export function useToday_View() {
  const household = useHousehold();
  const weekStartsOn = (household.data?.weekStartsOn ?? 0) as CalendarConfig['weekStartsOn'];
  const timeZone = household.data?.timeZone ?? 'UTC';
  const dayStartsAtHour = safeDayStart(household.data?.dayStartsAtHour);
  const today = useToday(timeZone, dayStartsAtHour);
  const userId = useUserId();

  /*
   * Two weeks back, six forward.
   *
   * Back covers a weekly chore's miss; the collapse rule handles anything
   * longer by superseding it anyway. Forward used to be one week, which was
   * enough when a chore only appeared on its own day — a per-chore `showFrom`
   * was what pulled anything else in.
   *
   * That is gone, replaced by one rule: late, or due within thirty days.
   * Thirty days from *any* day of the week needs six weeks from the week's
   * start, so this is the window that rule requires rather than a guess.
   *
   * The rule said "or undated" here and in two other places for months and
   * never did it — an unscheduled chore expands to nothing, so it reached none
   * of these lists. Undated work now has its own section on Upcoming, built
   * outside this window because it has no date to be inside one.
   */
  const window = useMemo(() => quantiseWindow(today, weekStartsOn, 2, 6), [today, weekStartsOn]);

  const occurrences = useOccurrences(window);
  const lingering = useLingeringOneTimeChores(today, occurrences.calendar, window);

  const view = useMemo(
    () => buildTodayView([...lingering.items, ...occurrences.agenda], today, userId ?? ''),
    [lingering.items, occurrences.agenda, today, userId],
  );

  return { ...occurrences, view, error: occurrences.error ?? lingering.error };
}

// ── Mutations ───────────────────────────────────────────────────────────────

interface ToggleInput {
  readonly item: AgendaItem;
  readonly complete: boolean;
  /**
   * The day it was actually done. Defaults to today.
   *
   * Passed by the chore chart, and the reason the chart exists. Jake: *"allow
   * you to check off chores from an earlier day in there in case you did it and
   * just forgot to check it off and don't want to reset the cycle onto the wrong
   * day"*. For an `every N days` chore that is not cosmetic — `anchorToCompletion`
   * restarts the interval from `completedOn`, so ticking Tuesday's occurrence on
   * Friday with today's date moves the next one to Friday + N. Which is exactly
   * the wrong day he means.
   *
   * Clamped to today below: a completion in the future is not a thing that
   * happened.
   */
  readonly completedOn?: CivilDate;
}

/**
 * The day to record, given what the caller asked for.
 *
 * Clamped rather than rejected: a future completion cannot have happened, and
 * the honest reading of "tick tomorrow's box" is "I have done it", not an
 * error dialog. Nothing in the UI offers a future cell, so this is the floor
 * under a caller that gets it wrong rather than a path anyone walks.
 */
function completionDay(asked: CivilDate | undefined, today: CivilDate): CivilDate {
  if (asked === undefined) return today;
  return compareCivil(asked, today) > 0 ? today : asked;
}

/**
 * Completing and un-completing, optimistically.
 *
 * Safe because the occurrence key is computed on the client with no round trip,
 * and `unique (chore_id, occurrence_key)` makes a retry idempotent. The cache is
 * patched immediately and the UI re-derives, because the projector is pure.
 */
export function useToggleCompletion() {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const queryClient = useQueryClient();
  const household = useHousehold();
  const today = useToday(
    household.data?.timeZone ?? 'UTC',
    safeDayStart(household.data?.dayStartsAtHour),
  );

  return useMutation({
    mutationFn: async ({ item, complete, completedOn }: ToggleInput) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      if (complete) {
        await completeOccurrence({
          householdId,
          choreId: item.choreId,
          occurrenceKey: item.occurrenceKey,
          dueOn: item.dueOn,
          completedOn: completionDay(completedOn, today),
          userId,
        });
      } else {
        await uncompleteOccurrence(item.choreId, item.occurrenceKey);
      }
    },

    onMutate: async ({ item, complete, completedOn }) => {
      if (householdId === null || userId === null) return;
      /**
       * Every completions query, whatever its window — the occurrence may appear
       * in more than one — and **nothing but** completions queries.
       *
       * This used to patch the whole `household` prefix and guard with
       * `Array.isArray`, which is not the discriminator it looks like: `members`
       * is an array under that prefix too, so a completion row got appended to
       * the member list and the House tab threw reading `displayName` off it.
       * `exceptions` is worse — the filter *removed* the reschedule for the very
       * occurrence being ticked, so the row jumped back to its original date.
       */
      const prefix = qk.completionsAll(householdId);
      await queryClient.cancelQueries({ queryKey: prefix });
      const snapshot = queryClient.getQueriesData({ queryKey: prefix });

      queryClient.setQueriesData<CompletionInput[]>({ queryKey: prefix }, (existing) => {
        if (!Array.isArray(existing)) return existing;
        const without = existing.filter((c) => c.occurrenceKey !== item.occurrenceKey);
        if (!complete) return without;
        return [
          ...without,
          {
            choreId: item.choreId,
            occurrenceKey: item.occurrenceKey,
            // The same day the write will use. Patching `today` here while
            // sending a backdated date would make the grid redraw once
            // optimistically and again differently on settle — and for an
            // interval chore the two drawings disagree about the next due date.
            completedOn: completionDay(completedOn, today),
            completedBy: userId,
          },
        ];
      });

      return { snapshot };
    },

    onError: (_error, _vars, context) => {
      for (const [key, data] of context?.snapshot ?? []) {
        queryClient.setQueryData(key, data);
      }
    },

    /**
     * Completions, and nothing else — which is a narrowing, not a tidy-up.
     *
     * It was `qk.household(householdId)`. About fifteen queries sit under that
     * prefix and are active at once on the Today tab, and `invalidateQueries`
     * refetches every active match, so one tick cost fifteen PostgREST round
     * trips — then fifteen more when this write's own realtime echo arrived
     * 250ms later — and each resolution re-ran the whole projection pipeline on
     * the phone's main thread. Jake: *"It seems like it waits for the server and
     * it makes the whole thing really slow."*
     *
     * **Two keys on a tick, one on an un-tick, and the second is the one a diff
     * of this file would miss.** A completion writes one row in
     * `chore_completions` — and
     * `chore_completions_clear_flags`, an `after insert` trigger, deletes every
     * flag on that chore. So a tick changes two tables, one of them without the
     * client asking. Without `qk.flags` here the "!!" stayed on the row until
     * the flag's own DELETE echoed back over realtime, and this file already
     * carries the bug report for realtime going quiet: *"sometimes when emily
     * archives or edits a chore on her daily plan, it still shows up on mine
     * unchanged"*.
     *
     * Everything *else* the tick changes on screen — the agenda, the plan, the
     * widget snapshot, the reminder queue — is computed from these caches and
     * re-renders for free. Invalidating those keys as well would be the "second
     * scheduler" mistake in cache form: asking the server to confirm something
     * the server never knew. The test is whether a *table* changed, not whether
     * a view did.
     *
     * Not awaited, deliberately. Awaiting it kept the mutation `pending` until
     * every refetch landed, which is what the widget's drain loop serialises
     * on — so replaying four ticks made on the home screen took four times the
     * refetch, in series, before any of them was acknowledged.
     */
    onSettled: (_data, _error, { complete }) => {
      if (householdId === null) return;
      void queryClient.invalidateQueries({ queryKey: qk.completionsAll(householdId) });
      /*
       * Only on completing. The trigger is `after insert`, and un-ticking does
       * not bring a cleared flag back — deliberately: a flag that survived
       * being dealt with and then undone would be a third state nobody asked
       * for. So an un-tick changes one table and refreshes one key.
       */
      if (complete) void queryClient.invalidateQueries({ queryKey: qk.flags(householdId) });
    },
  });
}

/** Skip or reschedule a single occurrence. */
export function useOccurrenceActions() {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const queryClient = useQueryClient();

  const invalidate = useCallback(async () => {
    if (householdId === null) return;
    await queryClient.invalidateQueries({ queryKey: qk.household(householdId) });
  }, [householdId, queryClient]);

  const skip = useMutation({
    mutationFn: async (item: AgendaItem) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      await skipOccurrence({
        householdId,
        choreId: item.choreId,
        occurrenceKey: item.occurrenceKey,
        dueOn: item.dueOn,
        userId,
      });
    },
    onSuccess: invalidate,
  });

  const reschedule = useMutation({
    mutationFn: async ({ item, movedTo }: { item: AgendaItem; movedTo: CivilDate }) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      await rescheduleOccurrence({
        householdId,
        choreId: item.choreId,
        occurrenceKey: item.occurrenceKey,
        dueOn: item.dueOn,
        movedTo,
        userId,
      });
    },
    onSuccess: invalidate,
  });

  /**
   * Undoes a skip or a reschedule.
   *
   * One mutation for both, because there is one row: the exception table is
   * keyed by occurrence and holds at most one deviation per occurrence, so
   * "un-skip" and "put it back" are the same delete.
   */
  const clear = useMutation({
    mutationFn: async (item: AgendaItem) => {
      await clearException(item.choreId, item.occurrenceKey);
    },
    onSuccess: invalidate,
  });

  return { skip, reschedule, clear };
}

/**
 * "Actually, this one's mine."
 *
 * Jake: *"We also need a way to just one tap change who's turn it is."*
 *
 * `userId === null` clears the override, which is the whole of "put it back":
 * the engine applies what is stored and the rotation answers when nothing is.
 *
 * Not optimistic. The rotation's own answer is derived by the projector from
 * chores and dates, so an optimistic patch would have to re-derive it here to
 * know what the row should look like — a second copy of the rotation, which is
 * the mistake invariant 4 exists to prevent. A turn change is one tap in a
 * sheet that stays open, so the refetch is not felt.
 */
export function useSetTurn() {
  const householdId = useActiveHouseholdId();
  const userId = useUserId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      choreId: string;
      occurrenceKey: string;
      userId: string | null;
    }) => {
      if (householdId === null || userId === null) throw new Error('Please sign in again.');
      await setTurnOverride({
        householdId,
        choreId: input.choreId,
        occurrenceKey: input.occurrenceKey,
        userId: input.userId,
        createdBy: userId,
      });
    },
    onSettled: async () => {
      if (householdId === null) return;
      await queryClient.invalidateQueries({ queryKey: qk.household(householdId) });
    },
  });
}

/**
 * The stored turn overrides, so a screen can tell "Alice's turn" from
 * "somebody gave this to Alice".
 *
 * The projected assignee cannot answer that: it is the rotation's answer with
 * any override already layered on, which is exactly what makes it useful
 * everywhere else. The sheet needs the distinction to know whether there is
 * anything to put back.
 *
 * Shares `qk.turns`, so this costs no extra request — react-query serves it
 * from the same cache entry `useOccurrences` already fills.
 */
export function useTurnOverrides(): ReadonlyMap<string, string> {
  const householdId = useActiveHouseholdId();
  const query = useQuery({
    queryKey: qk.turns(householdId ?? '__none__'),
    queryFn: householdId === null ? skipToken : () => listTurnOverrides(householdId),
  });
  return useMemo(
    () => new Map((query.data ?? []).map((t) => [t.occurrenceKey, t.userId])),
    [query.data],
  );
}
