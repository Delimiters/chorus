/**
 * Where the layout stops being a phone.
 *
 * Chorus was built for one hand on a 390pt screen, and every screen in it
 * assumes a single column. The web build runs the same code on a 1440pt
 * laptop, where that column is stranded in the middle of a field of paper and
 * the bottom tab bar sits a mile from the pointer.
 *
 * This is the one number that decides which of those two things you get, and
 * it is derived from its parts rather than chosen, because it has been wrong
 * twice by being chosen.
 */

import { Platform, useWindowDimensions } from 'react-native';

import { MIN_TARGET, space } from '@/design/tokens';

/** How wide the side rail is. `Sidebar` renders itself with this. */
export const RAIL_WIDTH = 240;

/**
 * The longest schedule string, at the size the table sets it.
 *
 * "Once on September 23, 2026" is the worst case `describeSchedule` produces,
 * and the Schedule column is the one most likely to be the thing you came to
 * check. 26 characters of `type.small` (13pt) at the ~0.52em average advance
 * of the body face is about 176pt; 180 leaves a little room for a longer month
 * name.
 */
export const SCHEDULE_MIN = 180;

/**
 * How the chore table divides a row between its four columns.
 *
 * Here, in `design`, rather than in `ChoresTable` — because `DESKTOP_MIN` is
 * *derived* from the share Schedule gets, and a copy of that number in the
 * component would mean rebalancing the columns silently stopped guaranteeing
 * Schedule its width. That is the same two-copies-of-one-number failure as
 * `SIDEBAR_WIDTH` and `RAIL_WIDTH`; `ChoresTable` imports these.
 */
export const COLUMN_FLEX = {
  title: 4,
  category: 2,
  who: 1.4,
  schedule: 2.6,
} as const;

const FLEX_TOTAL = Object.values(COLUMN_FLEX).reduce((sum, flex) => sum + flex, 0);

/**
 * What the four columns need between them.
 *
 * The row's text area has to be larger than Schedule's own minimum by exactly
 * the reciprocal of Schedule's share, or Schedule ellipsises.
 */
export const SCHEDULE_FLEX_SHARE = COLUMN_FLEX.schedule / FLEX_TOTAL;
export const COLUMNS_MIN = Math.ceil(SCHEDULE_MIN / SCHEDULE_FLEX_SHARE);

/** The owner stripe down a table row's left edge. `ChoresTable` draws it. */
export const INK_STRIPE = 3;

/**
 * Everything between the window edge and the first column of text.
 *
 * This is the term the previous version of this file left out, and leaving it
 * out is why the breakpoint was wrong the second time. The arithmetic was
 * right — 240 + 720 = 960 — but 720 was the width of the *window* beside the
 * rail, not the width available to the columns, and the difference is 151pt
 * of padding, stripe and checkbox:
 *
 * - `ChoresScreen`'s desktop wrapper pads `space.lg` on both sides
 * - each `ChoresTable` row pads `space.md` on both sides
 * - each row carries a 3pt owner stripe as its left border
 * - the selection checkbox is a full `MIN_TARGET` hit area
 * - `space.md` sits between the checkbox and each of the four columns
 *
 * Written as the sum of the real tokens, so that raising `space.lg` or
 * `MIN_TARGET` moves the breakpoint instead of quietly squeezing the columns.
 */
export const TABLE_CHROME = 2 * space.lg + 2 * space.md + INK_STRIPE + MIN_TARGET + 4 * space.md;

/** What the content column needs: the columns, plus the chrome around them. */
export const CONTENT_MIN = COLUMNS_MIN + TABLE_CHROME;

/**
 * How wide the content column is allowed to get.
 *
 * 1040 holds a chore's title, its category and its age without the middle
 * opening into dead space, and is close to the 90-ish characters that
 * typography has settled on as the point where the eye starts losing the line.
 * Wider than a prose measure because these are rows with a right-hand edge
 * that has to stay findable, not paragraphs.
 *
 * Here rather than in `features/shell` so that both halves of the layout
 * contract — the floor and the ceiling — are one import away from each other.
 */
export const CONTENT_MAX = 1040;

/**
 * How wide a form is allowed to get.
 *
 * Much narrower than `CONTENT_MAX`, because a form is a single column of
 * labelled fields rather than rows with two edges to pair up. On the laptop
 * the sign-in screen ran its email and password fields the full 1440pt, which
 * reads as a broken page rather than a wide one — the label sits at the far
 * left of a field whose cursor is a foot away.
 */
export const FORM_MAX = 420;

/**
 * How wide an *editor* is allowed to get.
 *
 * Wider than `FORM_MAX`, because the two are not the same shape. Sign-in is
 * two fields and a button, and 420 suits it. The chore editor is a form with
 * grids in it — twenty-odd category chips, priority tabs, a recurrence picker
 * — and at 420 the categories wrapped onto seven rows where they had taken
 * three. Narrower than `CONTENT_MAX` all the same: a labelled field 1040pt
 * wide puts its label a foot from its cursor, which is the complaint
 * `FORM_MAX` exists for.
 */
export const EDITOR_MAX = 640;

/**
 * Where the layout stops being a phone.
 *
 * Deliberately *not* a device size. A laptop window dragged narrow should
 * become the phone layout, because at that width the phone layout is the
 * better one — the question is how much room there is, not what hardware is
 * underneath.
 */
export const DESKTOP_MIN = RAIL_WIDTH + CONTENT_MIN;

/**
 * True when there is room for the desktop shell, and we are somewhere it makes
 * sense.
 *
 * The `Platform.OS` half is not redundant with the width half. A large iPad
 * with `supportsTablet` turned on clears `DESKTOP_MIN` in landscape while
 * still being a touch device held in two hands, where a hover-oriented side
 * rail would be worse than the phone layout, not better. Web is where a
 * pointer and a keyboard can at least be hoped for — which is not the same as
 * assumed, so every control in the desktop layout still carries a 44pt
 * target.
 */
export function useIsDesktop(): boolean {
  const { width } = useWindowDimensions();
  return isDesktop(Platform.OS, width);
}

/**
 * The rule itself, separated from the hook so it can be tested.
 *
 * It was inline in `useIsDesktop` for one review round, which made the single
 * guard the whole "this cannot reach the phones" argument rests on untestable
 * — and untested. Deleting `platform === 'web'` from it left the entire suite
 * green, which is precisely the shape of thing this project writes
 * postmortems about.
 */
export function isDesktop(platform: string, width: number): boolean {
  return platform === 'web' && width >= DESKTOP_MIN;
}

/**
 * Web, at any width.
 *
 * Separate from `useIsDesktop` because the two answer different questions.
 * `useIsDesktop` asks "should this look like a desktop app", which changes as
 * the window is dragged. This asks "can the window be dragged at all" — which
 * is what decides the *shape of the component tree*, and so must not change
 * while the app is running. `(app)/_layout` keeps one tree on web and swaps the
 * rail in and out of it, rather than returning two different roots: React
 * reconciles by type and position, so a different root across the breakpoint
 * unmounts the navigator and takes the half-typed chore with it.
 */
export function isWeb(platform: string): boolean {
  return platform === 'web';
}

export function useIsWeb(): boolean {
  return isWeb(Platform.OS);
}

/**
 * A centred column of at most `max`, on web; the plain background elsewhere.
 *
 * One helper rather than the same `web ? {…} : {…}` block copied into every
 * route group's layout. There were three copies, already drifting — two
 * keyed off `web` with `FORM_MAX`, one off `desktop` with `CONTENT_MAX` —
 * which is the same two-copies-of-one-rule failure as `SIDEBAR_WIDTH` and
 * `RAIL_WIDTH`.
 *
 * `marginHorizontal: 'auto'` is a react-native-web extension that React
 * Native proper does not support, which is why the whole thing is behind
 * `web` rather than applied unconditionally.
 */
export interface ColumnStyle {
  readonly backgroundColor: string;
  readonly width?: '100%';
  readonly maxWidth?: number;
  readonly marginHorizontal?: 'auto';
}

export function columnContentStyle(
  paper: string,
  { web, max }: { web: boolean; max: number },
): ColumnStyle {
  if (!web) return { backgroundColor: paper };
  return {
    backgroundColor: paper,
    width: '100%',
    maxWidth: max,
    marginHorizontal: 'auto',
  };
}
