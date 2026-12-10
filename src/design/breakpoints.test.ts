import { Platform } from 'react-native';

import { CONTENT_MIN, DESKTOP_MIN, isDesktop, RAIL_WIDTH } from './breakpoints';

describe('where the layout stops being a phone', () => {
  it('is the rail plus a readable column, derived rather than guessed', () => {
    /*
     * The first version hard-coded 900 and justified it with arithmetic that
     * did not add up — 240 + 720 is 960 — and the test asserted `>= 240 + 620`,
     * with the 620 picked so 900 would pass. Deriving the constant is what
     * makes that class of fudge impossible.
     */
    expect(DESKTOP_MIN).toBe(RAIL_WIDTH + CONTENT_MIN);
  });

  it('leaves the content column at least as wide as it claims to need', () => {
    expect(DESKTOP_MIN - RAIL_WIDTH).toBeGreaterThanOrEqual(CONTENT_MIN);
  });

  it('is not a device width', () => {
    // 768 and 1024 are iPad sizes; picking one would make this a statement
    // about hardware rather than about available room.
    expect([768, 1024]).not.toContain(DESKTOP_MIN);
  });
});

describe('the guard that keeps all of this off the phones', () => {
  /*
   * This is the single most load-bearing expression in the desktop work:
   * every web-only style, the rail and the table are behind it. For one review
   * round it was inline in the hook and had no test at all — deleting the
   * platform check left 2,190 tests green.
   */
  it('is false on iOS at any width', () => {
    expect(isDesktop('ios', 1440)).toBe(false);
    expect(isDesktop('ios', 99999)).toBe(false);
  });

  it('is false on Android at any width', () => {
    expect(isDesktop('android', 1440)).toBe(false);
  });

  it('is false on a narrow browser window', () => {
    // Dragged narrow, the phone layout is the better one.
    expect(isDesktop('web', 500)).toBe(false);
  });

  it('is true on a wide browser window', () => {
    expect(isDesktop('web', 1440)).toBe(true);
  });

  it('includes the breakpoint itself and excludes one pixel below', () => {
    // Pins which side of the boundary is which, so `>=` cannot drift to `>`.
    expect(isDesktop('web', DESKTOP_MIN)).toBe(true);
    expect(isDesktop('web', DESKTOP_MIN - 1)).toBe(false);
  });

  it('the hook under test is the one the app calls', () => {
    // The harness must be shaped like the real caller: this suite runs under
    // jest-expo's native preset, so a test asserting `useIsDesktop()` directly
    // could only ever observe the false branch.
    expect(Platform.OS).not.toBe('web');
  });
});
