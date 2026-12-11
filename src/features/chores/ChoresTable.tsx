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
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import type { Chore } from '@/data/api/chores';
import type { CivilDate } from '@/core/civil/types';
import { matchesSearch } from '@/core/chore/search';
import { sortChores, type ChoreSort } from '@/core/chore/sortChores';
import { describeSchedule } from '@/core/recurrence/describe';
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
 * "Web" is not the same as "a mouse": an iPad in Safari reports
 * `Platform.OS === 'web'` at 1024pt landscape, so it lands squarely in the
 * desktop layout while still being a touch device. An 18pt checkbox is the
 * failure this project has a standing rule about, and `MIN_TARGET` is that
 * rule. The box stays 18 — it is the hit area that grows.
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
  marginVertical: -(MIN_TARGET - 22) / 2,
} as const;

const COLUMNS: readonly { key: ChoreSort; label: string; flex: number }[] = [
  { key: 'title', label: 'Chore', flex: 4 },
  { key: 'category', label: 'Category', flex: 2 },
  { key: 'who', label: 'Who', flex: 1.4 },
  { key: 'schedule', label: 'Schedule', flex: 2.6 },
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
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ChoreSort>('title');
  const [descending, setDescending] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /*
   * How many chores the last bulk action was given.
   *
   * Kept because the selection is cleared the moment the action fires, which
   * made `disabled={busy}` unreachable dead code: `actionable.length` is 0 on
   * the very next render, so the whole bar unmounted before `busy` could be
   * observed. 286 writes take a handful of seconds at four at a time, and for
   * those seconds there was no spinner, no disabled control and no count —
   * the selection just vanished and nothing appeared to happen.
   */
  const [inFlight, setInFlight] = useState<number | null>(null);

  useEffect(() => {
    if (!busy) setInFlight(null);
  }, [busy]);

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
          <Text style={{ ...type.small, color: colors.textMuted }}>{failed.join(', ')}</Text>
        </View>
      ) : null}

      {actionable.length > 0 || inFlight !== null ? (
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
            {busy && inFlight !== null
              ? `Writing ${String(inFlight)}…`
              : `${String(actionable.length)} selected`}
          </Text>
          {busy ? null : (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={allArchived ? 'Restore selected' : 'Archive selected'}
                onPress={() => {
                  setInFlight(actionable.length);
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
              accessibilityRole="button"
              accessibilityLabel={`Open ${row.title}`}
              onPress={() => router.push(`/chore/${row.chore.id}`)}
              style={({ hovered }: { hovered?: boolean }) => [
                {
                  flexDirection: 'row',
                  gap: space.md,
                  alignItems: 'center',
                  paddingHorizontal: space.md,
                  paddingVertical: space.sm,
                  borderRadius: radius.sm,
                  borderLeftWidth: 3,
                  borderLeftColor: row.ink ?? 'transparent',
                  backgroundColor:
                    checked === true
                      ? colors.inkASoft
                      : hovered === true
                        ? colors.sunken
                        : 'transparent',
                  opacity: row.chore.archived ? 0.5 : 1,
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

              <Text
                numberOfLines={1}
                style={{ ...type.body, flex: COLUMNS[0]?.flex ?? 4, color: colors.text }}
              >
                {row.title}
              </Text>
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
                    minHeight: MIN_TARGET,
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
                    {row.doneOn === null ? row.scheduleText : `Done ${row.doneOn}`}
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
