/**
 * The chore library.
 *
 * The edit surface, not a to-do list: every chore with its schedule stated in
 * plain words, plus the Someday section for things with no date. Tapping a row
 * opens it for editing; the button at the bottom adds one.
 */

import { safeDayStart } from '@/core/civil/daybreak';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { describeSchedule } from '@/core/recurrence/describe';
import { type Chore } from '@/data/api/chores';
import { useIsDesktop } from '@/design/breakpoints';
import { buildRows, ChoresTable } from './ChoresTable';
import type { CivilDate } from '@/core/civil/types';
import {
  useArchiveChores,
  useChoreList,
  useOneOffCompletions,
  useToggleSomeday,
} from '@/data/hooks/useChores';
import { useHousehold, useMembers } from '@/data/hooks/useHousehold';
import { useUserId } from '@/stores/sessionStore';
import { ADD_BUTTON_CLEARANCE, AddChoreButton } from '@/design/AddButton';
import { useToday } from '@/data/today';
import { Checkbox, SectionHeader } from '@/design/ChoreRow';
import { BackBar, ErrorState, LoadingState, Stack, Txt } from '@/design/components';
import { formatDayShort } from '@/features/common/format';
import { groupItems, type Groupable } from '@/core/occurrence/grouping';
import { useCategoryList } from '@/data/hooks/useCategories';
import { inkColor } from '@/design/inks';
import { toIconName } from '@/design/icons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useTheme } from '@/design/theme';
import { radius, space } from '@/design/tokens';

export function ChoresScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const members = useMembers();
  const userId = useUserId();
  /** Your own accent, so the button matches the one on Today. */
  const myInk = members.data?.find((m) => m.userId === userId)?.accent ?? null;
  const [showArchived, setShowArchived] = useState(false);

  const query = useChoreList({ includeArchived: showArchived });
  const oneOffDone = useOneOffCompletions();
  const toggleSomeday = useToggleSomeday();
  const household = useHousehold();
  const today = useToday(
    household.data?.timeZone ?? 'UTC',
    safeDayStart(household.data?.dayStartsAtHour),
  );
  const categories = useCategoryList();
  const desktop = useIsDesktop();
  const archiveMany = useArchiveChores();

  /** When each one-off chore was ticked off, if it was. */
  const doneByChore = useMemo(() => {
    const map = new Map<string, CivilDate>();
    for (const c of oneOffDone.data ?? []) map.set(c.choreId, c.completedOn);
    return map;
  }, [oneOffDone.data]);

  /** Foreign keys resolved to names once, for the desktop table. */
  const desktopRows = useMemo(
    () =>
      buildRows(
        query.data?.chores ?? [],
        (id) => (id === null ? null : (categories.find((c) => c.id === id)?.name ?? null)),
        (id) => members.data?.find((m) => m.userId === id)?.displayName ?? null,
        /*
         * A colour, not an ink name.
         *
         * `accent` is an `InkName` — 'blue', 'pink', 'ochre' — and this passed
         * it through raw for one review round, straight into
         * `borderLeftColor`. 'pink' is a CSS keyword and rendered #FFC0CB
         * instead of the curated #C2185B; 'ochre', 'rust' and 'slate' are not
         * colours at all, so the browser dropped the declaration. The phone
         * list three hundred lines below has always called `inkColor`.
         */
        (id) => {
          const accent = members.data?.find((m) => m.userId === id)?.accent ?? null;
          return accent === null ? null : inkColor(accent, isDark);
        },
        (chore) => doneByChore.get(chore.id) ?? null,
      ),
    [query.data, categories, members.data, isDark, doneByChore],
  );

  const inkFor = (chore: Chore): string | null => {
    // Only a fixed assignment has a single owner. Rotating and fan-out chores
    // belong to everyone in turn, so the library shows them unmarked.
    const assignment = chore.assignment;
    if (assignment.kind !== 'fixed') return null;
    return members.data?.find((m) => m.userId === assignment.memberId)?.accent ?? null;
  };

  /*
   * A finished one-time chore is done, not active.
   *
   * It used to sit in the active list at full opacity, indistinguishable from
   * something still outstanding, for ever — nothing ever took it out, because
   * completion lives in another table and this screen only asked about
   * Someday. A household that uses one-time chores accumulates them until the
   * list is mostly things that already happened.
   *
   * Moved rather than archived, and deliberately. Archiving would take the
   * chore out of `listChores`, which is what the occurrence projection reads —
   * so the completion would vanish from Today's Done band the instant it was
   * ticked, and out of the stats the completion log exists to feed. Keeping
   * the row live and moving it down the screen costs nothing and loses
   * nothing; archiving it is still one tap away for anyone who wants it gone.
   */
  const { active, someday, finished, archived } = useMemo(() => {
    const all = query.data?.chores ?? [];
    const live = all.filter((c) => !c.archived);
    const isDoneOneTime = (c: Chore) => c.schedule.rule.kind === 'once' && doneByChore.has(c.id);
    return {
      active: live.filter((c) => c.schedule.rule.kind !== 'unscheduled' && !isDoneOneTime(c)),
      someday: live.filter((c) => c.schedule.rule.kind === 'unscheduled'),
      finished: live.filter(isDoneOneTime),
      archived: all.filter((c) => c.archived),
    };
  }, [query.data, doneByChore]);

  /**
   * The active chores, arranged by the device's grouping preference.
   *
   * Chore definitions carry no due date — a weekly chore is not due on any one
   * day — so `dueOn` is null and the ordering falls through to priority and
   * then title. Someday and archived keep their own sections below: they are
   * states rather than categories, and burying "archived" inside "Kitchen"
   * would hide it.
   */
  const activeSections = useMemo(() => {
    const groupable: Groupable[] = active.map((c) => ({
      choreId: c.id,
      dueOn: null,
      choreTitle: c.title,
    }));
    const meta = new Map(
      active.map((c) => [c.id, { categoryId: c.categoryId, priority: c.priority }]),
    );
    /*
     * The library groups by category, always.
     *
     * It is the shelf rather than the day: "what kind of thing is this" is the
     * only question worth asking of a hundred chores you are browsing, and
     * urgency belongs on Today. The controls that used to sit here moved with
     * it.
     */
    return groupItems(groupable, meta, categories, {
      // Unless there are none, in which case every chore lands under one
      // heading reading "Other" — which says nothing, over the entire library.
      // Today used to carry this guard; it moved here with the grouping.
      groupBy: categories.length === 0 ? 'none' : 'category',
      sortBy: 'priority',
    });
  }, [active, categories]);

  const byId = useMemo(() => new Map(active.map((c) => [c.id, c])), [active]);

  /*
   * Both states keep the back bar, which the loaded one grew when this stopped
   * being a tab.
   *
   * Bare, they were the stuck screen all over again: `ChoreEditor` closes with
   * `router.replace('/chores')` when it has no history, so a cold start into a
   * chore plus a failed chores fetch left no back bar, no tab bar and no swipe
   * target. One query error away from the bug the back bar was added to fix.
   */
  if (query.isLoading || query.error) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={['top']}>
        <View style={{ padding: space.lg }}>
          <BackBar
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/house'))}
          />
        </View>
        {query.error ? (
          <ErrorState
            message={(query.error as Error).message}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <LoadingState />
        )}
      </SafeAreaView>
    );
  }

  const row = (chore: Chore, dashed = false) => {
    const ink = inkFor(chore);
    const somedayRow = chore.schedule.rule.kind === 'unscheduled';
    const doneOn = doneByChore.get(chore.id) ?? null;
    return (
      <View
        key={chore.id}
        style={{
          flexDirection: 'row',
          gap: space.md,
          alignItems: 'flex-start',
          padding: space.md,
          borderRadius: radius.md,
          backgroundColor: dashed ? 'transparent' : colors.sunken,
          borderWidth: dashed ? 1 : 0,
          borderStyle: dashed ? 'dashed' : 'solid',
          borderColor: colors.rule,
          opacity: chore.archived || doneOn !== null ? 0.5 : 1,
        }}
      >
        {/*
          A Someday chore gets a real checkbox; everything else gets the inert
          mark it always had. Only Someday can be completed from this screen —
          a repeating chore is ticked off on Today, on the day it is due, and a
          checkbox here would be ambiguous about which occurrence it meant.
        */}
        {somedayRow ? (
          <Checkbox
            checked={doneOn !== null}
            ink={ink}
            onPress={() =>
              toggleSomeday.mutate({ choreId: chore.id, done: doneOn === null, today })
            }
            label={doneOn === null ? `Mark ${chore.title} done` : `Mark ${chore.title} not done`}
          />
        ) : (
          <View
            style={{
              width: 20,
              height: 20,
              marginTop: 1,
              borderRadius: radius.sm,
              borderWidth: 1.5,
              borderColor: ink === null ? colors.textFaint : inkColor(ink, isDark),
            }}
          />
        )}

        <Pressable
          onPress={() => router.push(`/chore/${chore.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`${chore.title}, ${describeSchedule(chore.schedule)}. Edit.`}
          style={{ flex: 1 }}
        >
          <Stack gap={3}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
              {toIconName(chore.icon) === null ? null : (
                <View accessibilityElementsHidden importantForAccessibility="no">
                  <MaterialCommunityIcons
                    name={toIconName(chore.icon) as never}
                    size={16}
                    color={colors.textMuted}
                  />
                </View>
              )}
              <Txt
                variant="bodyStrong"
                style={doneOn === null ? undefined : { textDecorationLine: 'line-through' }}
              >
                {chore.title}
              </Txt>
            </View>
            <Txt variant="small" tone="faint">
              {doneOn === null
                ? describeSchedule(chore.schedule)
                : `Done ${formatDayShort(doneOn)}`}
            </Txt>

            {/*
              The note, on the library screen too. It was reachable only by
              opening the chore, which is where its detail went to be ignored.
            */}
            {chore.notes !== null && chore.notes.trim().length > 0 ? (
              <Txt variant="small" tone="faint" numberOfLines={2}>
                {chore.notes.trim()}
              </Txt>
            ) : null}
          </Stack>
        </Pressable>
      </View>
    );
  };

  /*
   * On a laptop this screen becomes a table.
   *
   * Not a widened version of the list below — a different answer to a
   * different question. The list is for reading a library of ten; the table is
   * for *managing* one of forty-five, which needs search, sortable columns and
   * acting on several at once. `useIsDesktop()` is `Platform.OS === 'web'`
   * and a width, so iOS cannot reach any of it and the phone screen below is
   * untouched.
   */
  if (desktop) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={['top']}>
        <View style={{ flex: 1, padding: space.lg, gap: space.md }}>
          <Stack gap={2} style={{ paddingHorizontal: space.sm }}>
            <Txt variant="display" accessibilityRole="header">
              Chores
            </Txt>
            {/*
              Every band the table is showing, so the counts add up to the
              rows. `finished` was missing, so a household with three ticked-off
              one-time chores read "5 ACTIVE · 2 SOMEDAY · 0 ARCHIVED" over ten
              rows.
            */}
            <Txt variant="mono" tone="faint">
              {active.length} ACTIVE · {someday.length} SOMEDAY
              {finished.length > 0 ? ` · ${String(finished.length)} DONE` : ''} · {archived.length}{' '}
              ARCHIVED
            </Txt>
          </Stack>
          <ChoresTable
            rows={desktopRows}
            busy={archiveMany.isPending}
            showArchived={showArchived}
            onShowArchived={setShowArchived}
            failed={archiveMany.data?.failed ?? []}
            failureReason={archiveMany.data?.firstError?.message ?? null}
            onNew={() => router.push('/chore/new')}
            /*
             * The same mutation the phone list ticks Someday chores off with.
             * Without it a Someday chore created on a laptop could not be
             * completed anywhere: it produces no occurrences, so Today has
             * nothing to tick, and the editor has no checkbox.
             */
            onToggleDone={(row, done) => {
              toggleSomeday.mutate({ choreId: row.chore.id, done, today });
            }}
            onArchive={(chores, archived) => {
              /*
               * One mutation for the batch, not one per chore.
               *
               * It still calls the same `archiveChore` the single-chore path
               * uses — one write path, no second endpoint to drift — but a few
               * at a time, invalidating once, and reporting what failed. A
               * loop of `mutate()` put 286 writes through a single observer,
               * so every failure but the last was detached and surfaced
               * nowhere.
               */
              archiveMany.mutate({
                chores: chores.map((r) => ({ id: r.chore.id, title: r.title })),
                archived,
              });
            }}
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={['top']}>
      <ScrollView
        contentContainerStyle={{
          padding: space.lg,
          paddingBottom: space.xxxl + ADD_BUTTON_CLEARANCE,
        }}
      >
        {/*
          Added when this stopped being a tab.
          As a tab it needed no way back — there is nowhere to go. Pushed from
          House under a `Stack` with `headerShown: false`, it covers the tab bar
          and had no back bar, no header and no tab bar: the only exit was the
          edge-swipe gesture, on a screen that is a scroll view full of
          pressable rows. Worse, `ChoreEditor` closes with
          `router.replace('/chores')` when it has no history, which leaves no
          swipe target either — a cold start into a chore, then Cancel, and the
          app was stuck until it was killed.
        */}
        <BackBar onPress={() => (router.canGoBack() ? router.back() : router.replace('/house'))} />

        <Stack gap={2} style={{ paddingHorizontal: space.sm, paddingBottom: space.sm }}>
          <Txt variant="display" accessibilityRole="header">
            Chores
          </Txt>
          <Txt variant="mono" tone="faint">
            {active.length} ACTIVE · {someday.length} SOMEDAY
          </Txt>
        </Stack>

        {active.length > 0 ? (
          <>
            {activeSections.map((section) => (
              <View key={section.key}>
                {/* Grouping off produces one untitled section, and a blank
                    header would be a rule with nothing above it. */}
                {section.title === '' ? null : <SectionHeader title={section.title} />}
                <Stack gap={space.xs}>
                  {section.items.map((item) => {
                    const chore = byId.get(item.choreId);
                    return chore === undefined ? null : row(chore);
                  })}
                </Stack>
              </View>
            ))}
          </>
        ) : (
          <View style={{ paddingVertical: space.xxl, alignItems: 'center' }}>
            <Txt tone="faint">No chores yet.</Txt>
          </View>
        )}

        {someday.length > 0 ? (
          <>
            <SectionHeader title="Someday · no date" />
            <Stack gap={space.xs}>{someday.map((c) => row(c, true))}</Stack>
          </>
        ) : null}

        {finished.length > 0 ? (
          <>
            {/*
              Below Someday and above Archived, because that is the order of
              how much attention each deserves. Counted, so the section is
              worth collapsing later if it grows.
            */}
            <SectionHeader title="Done" count={finished.length} />
            <Stack gap={space.xs}>{finished.map((c) => row(c))}</Stack>
          </>
        ) : null}

        <Pressable
          onPress={() => setShowArchived((v) => !v)}
          accessibilityRole="switch"
          accessibilityState={{ checked: showArchived }}
          style={{ paddingVertical: space.lg, paddingHorizontal: space.sm }}
        >
          <Txt variant="small" tone="accent">
            {showArchived ? 'Hide archived' : 'Show archived'}
          </Txt>
        </Pressable>

        {showArchived && archived.length > 0 ? (
          <>
            <SectionHeader title="Archived" count={archived.length} />
            <Stack gap={space.xs}>{archived.map((c) => row(c))}</Stack>
          </>
        ) : null}
      </ScrollView>

      {/*
        The same floating button Today has. The inline one at the foot of the
        list meant scrolling the whole library to add anything.
      */}
      <AddChoreButton onPress={() => router.push('/chore/new')} ink={myInk} />
    </SafeAreaView>
  );
}
