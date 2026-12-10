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
  readonly ink: string | null;
}

export function buildRows(
  chores: readonly Chore[],
  categoryName: (id: string | null) => string | null,
  memberName: (id: string) => string | null,
  memberInk: (id: string) => string | null,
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
      ink: fixed === null ? null : memberInk(fixed),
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
  busy,
  showArchived,
  onShowArchived,
  failed,
}: {
  rows: readonly ChoreRowModel[];
  onArchive: (chores: readonly ChoreRowModel[], archived: boolean) => void;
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
  const anyArchived = actionable.some((r) => r.chore.archived);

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
        style={{ flex: col.flex, flexDirection: 'row', alignItems: 'center', gap: 4 }}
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
          style={{ paddingHorizontal: space.sm, paddingVertical: space.sm }}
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

      {actionable.length > 0 ? (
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
            {actionable.length} selected
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              onArchive(actionable, !anyArchived);
              setSelected(new Set());
            }}
          >
            <Text style={{ ...type.bodyStrong, color: colors.text }}>
              {anyArchived ? 'Restore' : 'Archive'}
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setSelected(new Set())}>
            <Text style={{ ...type.body, color: colors.textMuted }}>Clear</Text>
          </Pressable>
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
          onPress={() =>
            setSelected(allVisibleSelected ? new Set() : new Set([...selected, ...visibleIds]))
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
              <Text
                numberOfLines={1}
                style={{ ...type.small, flex: COLUMNS[3]?.flex ?? 2.6, color: colors.textMuted }}
              >
                {row.scheduleText}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
