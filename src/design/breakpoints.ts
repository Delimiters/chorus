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
 * 900 rather than a round 1024 or a tablet's 768.
 *
 * Below this a side rail plus a readable column does not fit without squeezing
 * one of them: 240 for the rail leaves 660, and the content wants about 720 to
 * show a chore's title, its category and its age on one line without the
 * middle collapsing. 900 is where both fit at once.
 *
 * It is deliberately *not* a device size. A laptop window dragged narrow
 * should become the phone layout, because at that width the phone layout is
 * the better one — the question is how much room there is, not what hardware
 * is underneath.
 */
export const DESKTOP_MIN = 900;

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
  return Platform.OS === 'web' && width >= DESKTOP_MIN;
}
