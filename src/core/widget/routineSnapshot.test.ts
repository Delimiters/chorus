/**
 * The routine widget's projection.
 *
 * The chore widget's equivalent shipped twice with the wrong answer to "which
 * few rows", and both times the complaint was the same shape: a ticked row
 * holding a third of a three-row face all day. So most of these are about
 * ordering and about what sinks.
 *
 * The other half is privacy. A shared routine is readable in the app, and the
 * snapshot is a file on disk that the home screen renders without asking
 * anybody anything — so "only your own items" is tested from both directions.
 */

import { civilDate } from '../civil/date';
import type { CivilDate, CivilTime } from '../civil/types';
import type { RoutineOccurrence, RoutineStatus } from '../routines/project';
import type { TimeBucket } from '../routines/buckets';
import { routineWidgetSnapshot } from './routineSnapshot';

const TODAY = civilDate('2026-03-16');
const ME = 'me';
const THEM = 'them';
const INK = { light: '#1B5E9E', dark: '#7FB2E5' };

function occurrence(
  title: string,
  over: {
    bucket?: TimeBucket;
    status?: RoutineStatus;
    ownerId?: string;
    dueOn?: CivilDate;
    position?: number | null;
    timeOfDay?: CivilTime | null;
    sortKey?: number;
  } = {},
): RoutineOccurrence {
  return {
    itemId: title,
    occurrenceKey: `${title}:${over.dueOn ?? TODAY}`,
    dueOn: over.dueOn ?? TODAY,
    title,
    ownerId: over.ownerId ?? ME,
    bucket: over.bucket ?? 'morning',
    timeOfDay: over.timeOfDay ?? null,
    linkedChoreId: null,
    icon: null,
    remind: false,
    nagUntilDone: false,
    status: over.status ?? 'due',
    completedOn: over.status === 'completed' ? (over.dueOn ?? TODAY) : null,
    sortKey: over.sortKey ?? Number.MAX_SAFE_INTEGER,
    position: over.position ?? null,
  } as RoutineOccurrence;
}

const titles = (rows: readonly { title: string }[]) => rows.map((r) => r.title);

describe('what the widget is told', () => {
  it('counts the day it was asked about', () => {
    const snapshot = routineWidgetSnapshot(
      [occurrence('a', { status: 'completed' }), occurrence('b'), occurrence('c')],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(snapshot.doneCount).toBe(1);
    expect(snapshot.totalCount).toBe(3);
    expect(snapshot.day).toBe(TODAY);
    expect(snapshot.writtenAt).toBe('now');
  });

  it('carries the owner’s ink on both grounds', () => {
    const snapshot = routineWidgetSnapshot([occurrence('a')], ME, TODAY, INK, 'now');
    expect(snapshot.ink).toBe('#1B5E9E');
    expect(snapshot.inkDark).toBe('#7FB2E5');
  });

  /**
   * Before the roster has loaded there is no ink, and saying so is the point.
   *
   * The chore widget's equivalent failure was a cold start publishing a
   * `totalCount: 0` snapshot, which the widget renders as the confident lie
   * "Nothing left today." Null here is the honest "I have no colour for this
   * person yet", and the widget falls back to the overprint rather than drawing
   * black.
   */
  it('reports no ink rather than a guess', () => {
    const snapshot = routineWidgetSnapshot([occurrence('a')], ME, TODAY, null, 'now');
    expect(snapshot.ink).toBeNull();
    expect(snapshot.inkDark).toBeNull();
  });

  it('names each row’s bucket the way a person reads it', () => {
    const snapshot = routineWidgetSnapshot(
      [occurrence('a', { bucket: 'night' })],
      ME,
      TODAY,
      INK,
      'now',
    );
    // "Night", not "night": Swift cannot call `describeBucket`, and a second
    // copy of that table in the extension is the drift this guards.
    expect(snapshot.rows[0]?.bucket).toBe('Night');
  });

  it('addresses a tick to the occurrence, not to the item', () => {
    const snapshot = routineWidgetSnapshot([occurrence('stretch')], ME, TODAY, INK, 'now');
    expect(snapshot.rows[0]?.id).toBe(`stretch:${TODAY}`);
    // The item id would tick tomorrow's row as readily as today's.
    expect(snapshot.rows[0]?.id).not.toBe('stretch');
  });
});

describe('which rows, and in what order', () => {
  it('runs through the day, not through the alphabet', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('wind down', { bucket: 'night' }),
        occurrence('stretch', { bucket: 'morning' }),
        occurrence('walk', { bucket: 'afternoon' }),
        occurrence('read', { bucket: 'evening' }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(titles(snapshot.rows)).toEqual(['stretch', 'walk', 'read', 'wind down']);
  });

  /**
   * Night wraps midnight, which is the one real subtlety in `buckets.ts`.
   *
   * Sorting on the raw clock would put 00:30 above 21:00 and read the day
   * backwards. The bucket rank is what stops that here, and `sortKey` — whose
   * zero is 05:00 — is what stops it within a bucket.
   */
  it('keeps half past midnight after nine in the evening', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('pills', { bucket: 'night', sortKey: 19 * 60 + 30 }),
        occurrence('lights out', { bucket: 'night', sortKey: 16 * 60 }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    // 00:30 is 1,170 minutes from a 05:00 start; 21:00 is 960.
    expect(titles(snapshot.rows)).toEqual(['lights out', 'pills']);
  });

  it('puts a hand-placed item before one that was never dragged', () => {
    const snapshot = routineWidgetSnapshot(
      [occurrence('unplaced'), occurrence('placed', { position: 0 })],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(titles(snapshot.rows)).toEqual(['placed', 'unplaced']);
  });

  /**
   * The complaint that reshaped the chore widget, carried over before it is
   * made again: *"once you check something it just stays on there
   * indefinitely rather than being eventually replaced by another task"*.
   */
  it('sinks what is done beneath what is left', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('stretch', { bucket: 'morning', status: 'completed' }),
        occurrence('walk', { bucket: 'afternoon' }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    // Day order would have put the completed morning item first.
    expect(titles(snapshot.rows)).toEqual(['walk', 'stretch']);
    expect(snapshot.rows.map((r) => r.done)).toEqual([false, true]);
  });

  it('keeps the day’s order within the finished band too', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('read', { bucket: 'evening', status: 'completed' }),
        occurrence('stretch', { bucket: 'morning', status: 'completed' }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(titles(snapshot.rows)).toEqual(['stretch', 'read']);
  });

  it('does not mutate the array it was given', () => {
    const input = [occurrence('b', { bucket: 'night' }), occurrence('a', { bucket: 'morning' })];
    routineWidgetSnapshot(input, ME, TODAY, INK, 'now');
    expect(titles(input)).toEqual(['b', 'a']);
  });
});

describe('whose routine it is', () => {
  /**
   * The privacy assertion, and the fixture is deliberately mixed.
   *
   * A fixture containing only your own items would pass against an
   * implementation with no owner filter at all — the vacuous-flagship shape
   * AGENTS.md describes. So this one contains a housemate's item that is
   * *otherwise identical* and sorts first.
   */
  it('leaves a housemate’s shared item off your home screen', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('their stretch', { ownerId: THEM, bucket: 'morning' }),
        occurrence('my walk', { bucket: 'afternoon' }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(titles(snapshot.rows)).toEqual(['my walk']);
    // And their work is not in your score either.
    expect(snapshot.totalCount).toBe(1);
  });

  it('counts nobody else’s progress as yours', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('theirs', { ownerId: THEM, status: 'completed' }),
        occurrence('mine', { status: 'completed' }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(snapshot.doneCount).toBe(1);
    expect(snapshot.totalCount).toBe(1);
  });
});

describe('which day it is', () => {
  /**
   * The window the projector is handed is wider than one day, because query
   * keys are quantised to whole weeks so paging within a week costs no refetch.
   * The widget is about today.
   */
  it('ignores the rest of the window', () => {
    const snapshot = routineWidgetSnapshot(
      [
        occurrence('yesterday', { dueOn: civilDate('2026-03-15'), status: 'missed' }),
        occurrence('today'),
        occurrence('tomorrow', { dueOn: civilDate('2026-03-17'), status: 'upcoming' }),
      ],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(titles(snapshot.rows)).toEqual(['today']);
  });

  /**
   * An empty day is a real state and a different one from "never been told".
   *
   * The widget says "Nothing in your routine today" for this and "Open Chorus"
   * for a missing file, which is why `load()` returning nil is not collapsed
   * into an empty snapshot.
   */
  it('describes a day with nothing in it', () => {
    const snapshot = routineWidgetSnapshot([], ME, TODAY, INK, 'now');
    expect(snapshot).toEqual({
      day: TODAY,
      doneCount: 0,
      totalCount: 0,
      ink: '#1B5E9E',
      inkDark: '#7FB2E5',
      rows: [],
      writtenAt: 'now',
    });
  });

  it('describes a finished day', () => {
    const snapshot = routineWidgetSnapshot(
      [occurrence('a', { status: 'completed' }), occurrence('b', { status: 'completed' })],
      ME,
      TODAY,
      INK,
      'now',
    );
    expect(snapshot.doneCount).toBe(2);
    expect(snapshot.totalCount).toBe(2);
    expect(snapshot.rows.every((r) => r.done)).toBe(true);
  });
});
