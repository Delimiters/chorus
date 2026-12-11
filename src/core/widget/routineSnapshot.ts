/**
 * What the app leaves on disk for the routine widget to read.
 *
 * The sibling of `snapshot.ts` and the same contract in every structural
 * respect: a flat projection written into the shared App Group container, no
 * schedules, no rules, no dates to compare. A widget runs in its own process
 * and cannot execute this code, so it reads the answer the app already
 * computed.
 *
 * Pure, `Date`-free, and shaped to match `targets/plan/RoutineSnapshot.swift`
 * field for field. `contract.test.ts` fails if the two stop agreeing — which is
 * not a formality: Swift's `try? JSONDecoder().decode(…)` returns nil on a
 * renamed field and the widget shows its "never been told" state for ever, with
 * nothing logged on either side.
 *
 * ## Three ways this differs from the chore snapshot, each for a reason
 *
 * **The ink is on the snapshot, not on the rows.** A chore can belong to
 * either person or to nobody, so its colour has to travel per row. A routine
 * item has exactly one owner by construction — this is *your* routine — so one
 * pair of hexes describes the whole file.
 *
 * **Each row carries its bucket as a finished label.** Swift cannot call
 * `describeBucket`, and a `Record<TimeBucket, string>` reimplemented in the
 * extension is the drift `docs/POSTMORTEM-SWIFT.md` is about. So the app sends
 * "Morning", not `"morning"`, and the widget prints what it is given.
 *
 * **There is no "+N more" subtlety about held rows sinking.** Finished routine
 * rows sink here exactly as chores do, and for the same reported reason, but a
 * routine has no rotation, no assignment and no flags — so the ordering is the
 * day's own order and nothing competes with it.
 */

import { compareCivil } from '../civil/date';
import { BUCKETS, describeBucket } from '../routines/buckets';
import { compareRoutineOrder } from '../routines/agenda';
import type { RoutineOccurrence } from '../routines/project';
import type { CivilDate } from '../civil/types';

/** One row, as the routine widget draws it. */
export interface RoutineWidgetRow {
  /**
   * The occurrence key.
   *
   * What a tick is addressed to, and unique per item per day. Not the item id:
   * the same item tomorrow is a different thing to tick, and sending an item id
   * would reintroduce the identity-key mistake that caused four bugs in
   * October — see `docs/WHERE-THINGS-STAND.md`.
   */
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
  /**
   * The bucket's display name — "Morning", not "morning".
   *
   * A finished label rather than the key, because the widget cannot call
   * `describeBucket` and a second copy of that table in Swift is exactly the
   * drift this file's header is about.
   */
  readonly bucket: string;
}

export interface RoutineWidgetSnapshot {
  /** The household day this describes. */
  readonly day: CivilDate;
  readonly doneCount: number;
  readonly totalCount: number;
  /** The owner's ink on the paper ground; null before the roster has loaded. */
  readonly ink: string | null;
  /**
   * The same ink on the night ground.
   *
   * Both, because a widget renders in the *viewer's* theme and nothing here
   * knows which that is. `src/design/inks.ts` is explicit that the dark variant
   * is hand-lifted rather than algorithmically shifted, so sending one hex and
   * letting Swift darken it would undo the only reason the palette is curated.
   */
  readonly inkDark: string | null;
  readonly rows: readonly RoutineWidgetRow[];
  /**
   * ISO 8601, UTC. **Not displayed** — it is here for a human reading the file
   * while debugging.
   *
   * A `string` on both sides. `targets/plan/Snapshot.swift` explains at length
   * why: it was a Swift `Date` with `.iso8601` decoding, which rejects the three
   * fractional digits `toISOString()` always emits, and every snapshot silently
   * failed to decode.
   */
  readonly writtenAt: string;
}

/** Rank within the day, so Night never sorts above Morning. */
const bucketRank = (occurrence: RoutineOccurrence): number => BUCKETS.indexOf(occurrence.bucket);

/**
 * Your routine for one day, flattened — **what is left first**.
 *
 * The widget shows the first few rows and the rest are a "+N more", so which
 * few is the whole design. The chore widget learned this the hard way, from
 * Jake:
 *
 * > "once you check something it just stays on there indefinitely rather than
 * > being eventually replaced by another task"
 *
 * So outstanding before finished, and within each band the day's own order:
 * bucket order first, then the order inside a bucket that the *screen* uses,
 * via the comparator `agenda.ts` exports. Nothing is re-sorted by time here;
 * a sequence somebody dragged into place is a statement about the order they do
 * things, and `compareRoutineOrder` is where that is decided.
 *
 * Finished rows are kept rather than dropped, because the count says "2 of 5"
 * and a list showing none of the two would be confusing. They sink, and fall
 * off the end as soon as there is enough left to push them there.
 *
 * **Only this person's items**, and only this day's. Somebody else's shared
 * routine is readable in the app and has no business on your home screen — and
 * the counts are yours alone for the same reason the screen's are: a housemate's
 * progress is not your score.
 */
export function routineWidgetSnapshot(
  occurrences: readonly RoutineOccurrence[],
  userId: string,
  day: CivilDate,
  ink: { readonly light: string; readonly dark: string } | null,
  writtenAt: string,
): RoutineWidgetSnapshot {
  /*
   * `compareCivil`, not `===`. Equivalent for well-formed `YYYY-MM-DD` and the
   * comparator is what the rest of `core` uses — `bucketSections` filters the
   * same way, and two spellings of "same day" sitting beside each other is how
   * one of them later gets a subtle difference nobody looks for.
   */
  const mine = occurrences.filter(
    (occ) => occ.ownerId === userId && compareCivil(occ.dueOn, day) === 0,
  );

  const inDayOrder = [...mine].sort(
    (a, b) => bucketRank(a) - bucketRank(b) || compareRoutineOrder(a, b),
  );

  const isDone = (occ: RoutineOccurrence): boolean => occ.status === 'completed';
  const ordered = [...inDayOrder.filter((occ) => !isDone(occ)), ...inDayOrder.filter(isDone)];

  const rows = ordered.map((occ): RoutineWidgetRow => ({
    id: occ.occurrenceKey,
    title: occ.title,
    done: isDone(occ),
    bucket: describeBucket(occ.bucket),
  }));

  return {
    day,
    doneCount: rows.filter((row) => row.done).length,
    totalCount: rows.length,
    ink: ink?.light ?? null,
    inkDark: ink?.dark ?? null,
    rows,
    writtenAt,
  };
}
