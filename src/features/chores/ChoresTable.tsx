/**
 * The chore library as a table, for a laptop.
 *
 * Emily has forty-five chores and manages them on a phone, which hurts her
 * hands. The phone screen is a stack of cards you scroll: fine for ten, and
 * the reason forty-five is painful — there is no search, no sort, and changing
 * several things means opening and closing a screen forty-five times.
 *
 * So this is not the phone list made wider. It is the three things a pointer
 * and a keyboard allow and a thumb does not:
 *
 * 1. **Search**, so finding one chore is typing rather than scrolling.
 * 2. **Columns you can sort by**, so "what is uncategorised" and "what is
 *    Emily's" are one click rather than a read-through.
 * 3. **Selecting many and acting once**, so archiving six old chores is one
 *    action instead of six round trips through a detail screen.
 *
 * Rendered only when `useIsDesktop()`; the phones keep `ChoresScreen` exactly
 * as it was.
 */

import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import type { Chore } from '@/data/api/chores';
import type { CivilDate } from '@/core/civil/types';
import { matchesSearch } from '@/core/chore/search';
import { sortChores, type ChoreSort } from '@/core/chore/sortChores';
import { describeSchedule } from '@/core/recurrence/describe';
import { COLUMN_FLEX, INK_STRIPE } from '@/design/breakpoints';
import { formatDayShort } from '@/features/common/format';
import { useTheme } from '@/design/theme';
import { MIN_TARGET, radius, space, type } from '@/design/tokens';

/** A chore with its foreign keys already resolved to names, ready to show. */
export interface ChoreRowModel {
  readonly chore: Chore;
  readonly categoryName: string | null;
  readonly whoName: string | null;
  readonly scheduleText: string;
  readonly title: string;
  /**
   * The owner's ink as a **colour**, already resolved for the current theme.
   *
   * Named for what it is because it was not: the first version was handed
   * `member.accent`, which is an `InkName` — 'pink', 'ochre', 'slate'. Two of
   * those happen to be CSS colour keywords and render as the wrong colour
   * (`pink` is #FFC0CB, not the curated #C2185B); the rest are not colours at
   * all, so the browser dropped the declaration. The test fixture passed
   * hexes, so the stripe test was green against a value the app never
   * produced.
   */
  readonly ink: string | null;
  /**
   * Whether this chore can be ticked off from this screen.
   *
   * Only Someday chores can. A repeating chore is completed on Today, on the
   * day it is due, and a checkbox here would be ambiguous about which
   * occurrence it meant — the same rule the phone list follows.
   */
  readonly tickable: boolean;
  /** When it was ticked off, if it was. */
  readonly doneOn: CivilDate | null;
}

export function buildRows(
  chores: readonly Chore[],
  categoryName: (id: string | null) => string | null,
  memberName: (id: string) => string | null,
  /** Must return a colour, not an ink name. See `ChoreRowModel.ink`. */
  memberInkColor: (id: string) => string | null,
  completedOn: (chore: Chore) => CivilDate | null,
): readonly ChoreRowModel[] {
  return chores.map((chore) => {
    const fixed = chore.assignment.kind === 'fixed' ? chore.assignment.memberId : null;
    return {
      chore,
      title: chore.title,
      categoryName: categoryName(chore.categoryId),
      /*
       * Only a fixed assignment has a name to show. A rotating chore belongs
       * to everyone in turn, and naming whoever happens to be up next would
       * read as ownership — the same reason the phone list leaves it unmarked.
       */
      whoName: fixed === null ? null : memberName(fixed),
      scheduleText: describeSchedule(chore.schedule),
      ink: fixed === null ? null : memberInkColor(fixed),
      tickable: chore.schedule.rule.kind === 'unscheduled',
      doneOn: completedOn(chore),
    };
  });
}

/**
 * A real target around an 18pt box.
 *
 * "Web" is not the same as "a mouse". `DESKTOP_MIN` is 1084, so a 1024pt
 * iPad gets the phone layout — but a 12.9" one in landscape clears it, and so
 * does any browser window dragged wide on a touchscreen laptop. The desktop
 * layout is reachable with a thumb, and an 18pt checkbox is the failure this
 * project has a standing rule about. `MIN_TARGET` is that rule: the box stays
 * 18, it is the hit area that grows.
 */
const BULK_CONTROL = {
  minHeight: MIN_TARGET,
  justifyContent: 'center',
  paddingHorizontal: space.sm,
} as const;

const TARGET = {
  width: MIN_TARGET,
  height: MIN_TARGET,
  alignItems: 'center',
  justifyContent: 'center',
} as const;

/** A full target that does not inflate the row. See `TARGET`. */
/** A full target. The row is 46pt tall, so it needs no negative margin. */
const TICK_TARGET = {
  minHeight: MIN_TARGET,
  justifyContent: 'center',
} as const;

/*
 * The weights come from `design/breakpoints`, which derives `DESKTOP_MIN`
 * from them. Rebalancing the columns here therefore moves the breakpoint,
 * rather than silently squeezing the Schedule column below the width its
 * longest string needs.
 */
const COLUMNS: readonly { key: ChoreSort; label: string; flex: number }[] = [
  { key: 'title', label: 'Chore', flex: COLUMN_FLEX.title },
  { key: 'category', label: 'Category', flex: COLUMN_FLEX.category },
  { key: 'who', label: 'Who', flex: COLUMN_FLEX.who },
  { key: 'schedule', label: 'Schedule', flex: COLUMN_FLEX.schedule },
];

export function ChoresTable({
  rows,
  onArchive,
  onToggleDone,
  onNew,
  busy,
  showArchived,
  onShowArchived,
  failed,
  failureReason = null,
}: {
  rows: readonly ChoreRowModel[];
  onArchive: (chores: readonly ChoreRowModel[], archived: boolean) => void;
  /**
   * Tick a Someday chore off, or put it back.
   *
   * On a laptop this was missing entirely for one review round, which meant an
   * unscheduled chore could be created on the web and then never completed
   * anywhere: Someday chores produce no occurrences, so Today cannot offer it
   * either, and the editor has no checkbox. Created and permanently
   * outstanding is not a state the app should be able to reach.
   */
  onToggleDone: (row: ChoreRowModel, done: boolean) => void;
  /**
   * Start a new chore.
   *
   * `AddChoreButton` sits below the desktop early return, so the screen whose
   * whole purpose is managing a library of forty-five offered no way to add
   * the forty-sixth. `/chore/new` was reachable only from Today or by typing
   * the URL.
   */
  onNew: () => void;
  busy: boolean;
  /** Whether archived chores are in `rows` at all. */
  showArchived: boolean;
  onShowArchived: (next: boolean) => void;
  /** Titles from the last bulk action that did not get written. */
  failed: readonly string[];
  /**
   * Why, if there is a why.
   *
   * A systemic failure — an expired session, an RLS denial, no network — used
   * to read as a wall of chore names with no cause and no suggestion, and
   * pressing the button again produced the same wall.
   */
  failureReason?: string | null;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ChoreSort>('title');
  const [descending, setDescending] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const visible = useMemo(() => {
    const found = rows.filter((r) =>
      matchesSearch(query, r.title, r.categoryName, r.whoName, r.scheduleText),
    );
    return sortChores(found, sort, descending);
  }, [rows, query, sort, descending]);

  /*
   * Selection is kept by id, not by index, so it survives re-sorting and
   * searching. Selecting six chores, then typing to find a seventh, must not
   * silently change which six are selected — the alternative is a bulk archive
   * that hits rows the person never looked at.
   */
  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleIds = visible.map((r) => r.chore.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  /** Only ever acts on what is on screen — see the note on `selected`. */
  const actionable = visible.filter((r) => selected.has(r.chore.id));
  /*
   * `every`, not `some`.
   *
   * This drives the label *and* the argument, so with `some` a single archived
   * row in a mixed selection flipped the button to Restore and the action to
   * un-archive: select nine active chores with "Show archived" on, catch one
   * already-archived row among them, and pressing it un-archived the one and
   * no-opped the nine. The selection then cleared, so the only clue was that
   * the label had read Restore. Archived rows are dimmed and carry no badge,
   * which makes catching one easy.
   *
   * Restore is now offered only when *everything* selected is archived.
   * Anything else archives, and archiving something already archived is a
   * no-op rather than a surprise.
   */
  const allArchived = actionable.length > 0 && actionable.every((r) => r.chore.archived);

  const headerCell = (col: (typeof COLUMNS)[number]) => {
    const active = sort === col.key;
    return (
      <Pressable
        key={col.key}
        accessibilityRole="button"
        accessibilityLabel={`Sort by ${col.label}`}
        onPress={() => {
          if (active) setDescending((d) => !d);
          else {
            setSort(col.key);
            setDescending(false);
          }
        }}
        style={{
          flex: col.flex,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          // 11pt of uppercase label is a ~14pt target without this.
          minHeight: MIN_TARGET,
        }}
      >
        <Text style={{ ...type.label, color: active ? colors.text : colors.textFaint }}>
          {col.label}
        </Text>
        {active ? (
          <Text style={{ ...type.label, color: colors.textFaint }}>{descending ? '↓' : '↑'}</Text>
        ) : null}
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1, gap: space.md }}>
      <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={`Search ${String(rows.length)} chores`}
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="Search chores"
          style={{
            ...type.body,
            flex: 1,
            color: colors.text,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.rule,
            borderRadius: radius.md,
            paddingHorizontal: space.md,
            paddingVertical: space.sm,
            // `outlineStyle` is a react-native-web extension; this component is
            // never loaded on the phones, so the cast is contained here.
            ...({ outlineStyle: 'none' } as object),
          }}
        />
        <Text style={{ ...type.mono, color: colors.textFaint }}>
          {visible.length === rows.length
            ? `${String(rows.length)} chores`
            : `${String(visible.length)} of ${String(rows.length)}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New chore"
          onPress={onNew}
          style={{
            minHeight: MIN_TARGET,
            justifyContent: 'center',
            paddingHorizontal: space.md,
            borderRadius: radius.md,
            backgroundColor: colors.overprint,
          }}
        >
          <Text style={{ ...type.bodyStrong, color: colors.surface }}>New chore</Text>
        </Pressable>
        {/*
          The archived filter belongs here, not only on the phone screen.
          It lived below the desktop early return for one review round, which
          meant archived chores were never fetched on a laptop — so the Restore
          branch could never light up and bulk archive was one-way, with no
          recovery short of dragging the window narrow enough to get the phone
          layout back.
        */}
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: showArchived }}
          accessibilityLabel={showArchived ? 'Hide archived chores' : 'Show archived chores'}
          onPress={() => onShowArchived(!showArchived)}
          style={{
            paddingHorizontal: space.sm,
            minHeight: MIN_TARGET,
            justifyContent: 'center',
          }}
        >
          <Text style={{ ...type.small, color: showArchived ? colors.text : colors.textMuted }}>
            {showArchived ? 'Hide archived' : 'Show archived'}
          </Text>
        </Pressable>
      </View>

      {failed.length > 0 ? (
        /*
         * What did not get written. The bulk path used to fire one mutation
         * per chore through a single observer, so every failure but the last
         * was detached and surfaced nowhere — rows simply stayed put and the
         * person concluded the click had not registered.
         */
        <View
          style={{
            padding: space.md,
            borderRadius: radius.md,
            backgroundColor: colors.sunken,
            borderWidth: 1,
            borderColor: colors.danger,
          }}
        >
          <Text style={{ ...type.bodyStrong, color: colors.danger }}>
            {failed.length === 1
              ? 'One chore could not be changed:'
              : `${String(failed.length)} chores could not be changed:`}
          </Text>
          {failureReason === null ? null : (
            <Text style={{ ...type.small, color: colors.text }}>{failureReason}</Text>
          )}
          <Text style={{ ...type.small, color: colors.textMuted }}>{failed.join(', ')}</Text>
        </View>
      ) : null}

      {/*
       * The bar is shown while there is a selection, or while a write is in
       * flight. Both are plain props; nothing here watches for an edge.
       *
       * Two previous versions got this wrong in opposite directions. Clearing
       * the selection on press made `disabled={busy}` unreachable — the bar
       * unmounted before `busy` could be seen. Keeping an `inFlight` count
       * cleared on a `busy` → false *transition* left the bar stuck for ever
       * when the mutation resolved before react-query's `notifyManager`
       * macrotask, so `busy` was never observed true. And holding the
       * selection until the writes landed broke on Restore, which requires
       * "Show archived": the restored rows stay in `rows`, stay selected,
       * `allArchived` flips to false, and an **Archive** button appears in the
       * pixel the Restore button occupied — one more click re-archives
       * everything you just restored.
       *
       * Clearing on press and rendering on `busy` has none of those. If
       * `busy` is never observed the bar simply does not appear, which is a
       * missing spinner rather than a trap.
       */}
      {busy || actionable.length > 0 ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.md,
            padding: space.sm,
            paddingHorizontal: space.md,
            borderRadius: radius.md,
            backgroundColor: colors.inkASoft,
          }}
        >
          <Text style={{ ...type.bodyStrong, color: colors.text, flex: 1 }}>
            {busy ? 'Writing…' : `${String(actionable.length)} selected`}
          </Text>
          {busy ? null : (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={allArchived ? 'Restore selected' : 'Archive selected'}
                onPress={() => {
                  onArchive(actionable, !allArchived);
                  setSelected(new Set());
                }}
                style={BULK_CONTROL}
              >
                <Text style={{ ...type.bodyStrong, color: colors.text }}>
                  {allArchived ? 'Restore' : 'Archive'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear selection"
                onPress={() => setSelected(new Set())}
                style={BULK_CONTROL}
              >
                <Text style={{ ...type.body, color: colors.textMuted }}>Clear</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      <View
        style={{
          flexDirection: 'row',
          gap: space.md,
          alignItems: 'center',
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
          borderBottomWidth: 1,
          borderBottomColor: colors.rule,
        }}
      >
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: allVisibleSelected }}
          accessibilityLabel={allVisibleSelected ? 'Deselect all' : 'Select all'}
          /*
           * Symmetric with select-all: both arms touch only what is on screen.
           * The deselect arm used to replace the whole set, so selecting a
           * chore, searching past it, then deselecting the visible rows
           * silently dropped it too — breaking the one invariant the comment
           * on `selected` and three tests spend their time establishing.
           */
          onPress={() =>
            setSelected(
              allVisibleSelected
                ? new Set([...selected].filter((id) => !visibleIds.includes(id)))
                : new Set([...selected, ...visibleIds]),
            )
          }
          style={TARGET}
        >
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: radius.sm,
              borderWidth: 1.5,
              borderColor: allVisibleSelected ? colors.text : colors.rule,
              backgroundColor: allVisibleSelected ? colors.text : 'transparent',
            }}
          />
        </Pressable>
        {COLUMNS.map(headerCell)}
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: space.xxxl }}>
        {visible.length === 0 ? (
          <Text
            style={{
              ...type.body,
              color: colors.textFaint,
              padding: space.xl,
              textAlign: 'center',
            }}
          >
            {rows.length === 0 ? 'No chores yet.' : `Nothing matches “${query}”.`}
          </Text>
        ) : null}

        {visible.map((row) => {
          const checked = selected.has(row.chore.id);
          return (
            <Pressable
              key={row.chore.id}
              testID={`row:${row.title}`}
              /*
               * `none`, not `button`.
               *
               * ARIA treats a button's contents as presentational, so every
               * control inside this row — the selection checkbox, and now the
               * Someday tick — was announced by nothing. The tick is the only
               * way to complete an unscheduled chore on a laptop, so it being
               * correctly labelled and 44pt was not much use if a screen
               * reader could not reach it.
               *
               * Clicking anywhere on the row still opens the chore, because
               * that is worth having with a trackpad. The title below is the
               * part that is announced and focusable.
               */
              accessibilityRole="none"
              onPress={() => router.push(`/chore/${row.chore.id}`)}
              style={({ hovered }: { hovered?: boolean }) => [
                {
                  flexDirection: 'row',
                  gap: space.md,
                  alignItems: 'center',
                  paddingHorizontal: space.md,
                  /*
                   * `space.md`, not `space.sm`, so the row is 22 + 24 = 46pt
                   * and a 44pt hit area fits inside it.
                   *
                   * At `space.sm` the row was 38pt while the checkbox, the
                   * title and the tick were each 44 with a -11 margin to stop
                   * them inflating it — which made every pair of neighbours
                   * overlap by 6pt, with the later sibling winning hit
                   * testing. Clicking the bottom few points of a row opened
                   * the chore *below* it, and in the Schedule column ticked
                   * the row below off. Making the row tall enough removes the
                   * negative margins and the overlap together.
                   */
                  paddingVertical: space.md,
                  borderRadius: radius.sm,
                  borderLeftWidth: INK_STRIPE,
                  borderLeftColor: row.ink ?? 'transparent',
                  backgroundColor:
                    checked === true
                      ? colors.inkASoft
                      : hovered === true
                        ? colors.sunken
                        : 'transparent',
                  /*
                   * Archived *or* already done. The phone screen moves a
                   * finished one-time chore into its own section at half
                   * opacity with a line through it; the table listed it at
                   * full opacity, indistinguishable from outstanding work,
                   * while the header counts above excluded it — so the
                   * numbers did not describe the rows on screen.
                   */
                  opacity: row.chore.archived || row.doneOn !== null ? 0.5 : 1,
                },
              ]}
            >
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                accessibilityLabel={`Select ${row.title}`}
                onPress={() => toggle(row.chore.id)}
                style={TARGET}
              >
                <View
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: radius.sm,
                    borderWidth: 1.5,
                    borderColor: checked ? colors.text : colors.rule,
                    backgroundColor: checked ? colors.text : 'transparent',
                  }}
                />
              </Pressable>

              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Open ${row.title}`}
                /*
                 * No `stopPropagation`. A previous version had one, on the
                 * theory that react-native-web dispatches a DOM click that
                 * bubbles to the row's own `onPress` and pushes the same
                 * screen twice. It does not: react-native-web negotiates the
                 * press through the responder system exactly as React Native
                 * does, and stops at the innermost Pressable. The selection
                 * checkbox beside this has been nested the same way since the
                 * table was written and has never navigated — checked against
                 * the deployed site, where a title click adds exactly one
                 * history entry either way.
                 *
                 * It was dead code with a confident comment, which in this
                 * codebase is worse than no code at all.
                 */
                onPress={() => router.push(`/chore/${row.chore.id}`)}
                style={{ flex: COLUMNS[0]?.flex ?? 4, ...TICK_TARGET }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    ...type.body,
                    color: colors.text,
                    ...(row.doneOn === null ? {} : { textDecorationLine: 'line-through' as const }),
                  }}
                >
                  {row.title}
                </Text>
              </Pressable>
              <Text
                numberOfLines={1}
                style={{
                  ...type.small,
                  flex: COLUMNS[1]?.flex ?? 2,
                  color: row.categoryName === null ? colors.textFaint : colors.textMuted,
                }}
              >
                {row.categoryName ?? '—'}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  ...type.small,
                  flex: COLUMNS[2]?.flex ?? 1.4,
                  color: row.whoName === null ? colors.textFaint : colors.textMuted,
                }}
              >
                {row.whoName ?? 'Anyone'}
              </Text>
              {/*
                The Schedule cell carries the tick for a Someday chore.
                
                Rather than a fifth column, because a trailing 44pt control
                plus its gap is 56pt off every row's text at every width — and
                `DESKTOP_MIN` is derived from that chrome, so a new column
                raises the breakpoint for all of it. A Someday chore has no
                schedule to describe, so the cell is free: it reads "Someday"
                until it is ticked and "Done 3 Dec" after, which is exactly
                what the phone row does in the same place.
              */}
              {row.tickable ? (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: row.doneOn !== null }}
                  accessibilityLabel={
                    row.doneOn === null ? `Mark ${row.title} done` : `Mark ${row.title} not done`
                  }
                  onPress={() => onToggleDone(row, row.doneOn === null)}
                  style={{
                    flex: COLUMNS[3]?.flex ?? 2.6,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.sm,
                    /*
                     * The same offset `TARGET` carries, and for the same
                     * reason: 44pt of hit area in a row whose content is 22
                     * makes that row stand a third taller than its
                     * neighbours. Without it a library with Someday chores
                     * scattered through an alphabetical sort has visibly
                     * ragged row rhythm — which CI cannot see and the phone
                     * cannot reproduce.
                     */
                    ...TICK_TARGET,
                  }}
                >
                  <View
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: radius.sm,
                      borderWidth: 1.5,
                      borderColor: row.doneOn === null ? colors.rule : colors.text,
                      backgroundColor: row.doneOn === null ? 'transparent' : colors.text,
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      ...type.small,
                      flex: 1,
                      color: colors.textMuted,
                      ...(row.doneOn === null ? {} : { textDecorationLine: 'line-through' }),
                    }}
                  >
                    {row.doneOn === null
                      ? row.scheduleText
                      : // Formatted, not the raw `CivilDate`. The comment above
                        // promised "Done 3 Dec" and the first version printed
                        // "Done 2026-03-15", so the same fact read two ways
                        // depending on the width of the window.
                        `Done ${formatDayShort(row.doneOn)}`}
                  </Text>
                </Pressable>
              ) : (
                <Text
                  numberOfLines={1}
                  style={{ ...type.small, flex: COLUMNS[3]?.flex ?? 2.6, color: colors.textMuted }}
                >
                  {row.scheduleText}
                </Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
