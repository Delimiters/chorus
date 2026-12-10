/**
 * Where the layout stops being a phone.
 *
 * Chorus was built for one hand on a 390pt screen, and every screen in it
 * assumes a single column. The web build runs the same code on a 1440pt
 * laptop, where that column is stranded in the middle of a field of paper and
 * the bottom tab bar sits a mile from the pointer.
 *
 * This is the one number that decides which of those two things you get.
 */

import { Platform, useWindowDimensions } from 'react-native';

/**
 * The rail, plus a column wide enough to read.
 *
 * The first version of this said "900 is where both fit at once" and then did
 * the arithmetic wrong in its own paragraph: 240 for the rail plus the ~720
 * the content wants is **960**, not 900. At 900 the column was 660 — below the
 * minimum the same comment had just stated. The test that was supposed to pin
 * this asserted `>= 240 + 620`, with the 620 chosen so that 900 would pass.
 *
 * Both are corrected: the number is derived from its parts rather than
 * asserted, and the test checks the derivation.
 */
export const RAIL_WIDTH = 240;

/**
 * What the content column needs.
 *
 * Four columns — chore, category, who, schedule — at the flex weights the
 * table uses. Below this the schedule text ("Once on September 23, 2026")
 * starts truncating, which is the column most likely to be the thing you were
 * checking.
 */
export const CONTENT_MIN = 720;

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
 * The `Platform.OS` half is not redundant with the width half. An iPad with
 * `supportsTablet` turned on would clear 900 points while still being a touch
 * device held in two hands, where a hover-oriented side rail and 32pt rows
 * would be worse than the phone layout, not better. Web is where a pointer and
 * a keyboard can be assumed.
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
