import { renderHook } from '@testing-library/react-native';

import { MIN_TARGET, space } from './tokens';

import {
  COLUMN_FLEX,
  COLUMNS_MIN,
  columnContentStyle,
  CONTENT_MAX,
  EDITOR_MAX,
  FORM_MAX,
  CONTENT_MIN,
  DESKTOP_MIN,
  isDesktop,
  isWeb,
  INK_STRIPE,
  RAIL_WIDTH,
  SCHEDULE_FLEX_SHARE,
  SCHEDULE_MIN,
  TABLE_CHROME,
  useIsDesktop,
  useIsWeb,
} from './breakpoints';

/*
 * What the mocked `react-native` reports. `var` rather than `const`, because
 * `jest.mock` is hoisted above the imports and the factory below closes over
 * this binding — a `const` would be in its temporal dead zone.
 */
// eslint-disable-next-line no-var
var env = { os: 'ios', width: 390, height: 844 };

jest.mock('react-native', () => {
  const actual = jest.requireActual<typeof import('react-native')>('react-native');
  const platform = Object.create(actual.Platform as object) as object;
  Object.defineProperty(platform, 'OS', { get: () => env.os });
  return new Proxy(actual, {
    get(target, prop, receiver) {
      if (prop === 'Platform') return platform;
      if (prop === 'useWindowDimensions') {
        return () => ({ width: env.width, height: env.height, scale: 2, fontScale: 1 });
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
});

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

  it('counts the chrome between the window edge and the first column', () => {
    /*
     * The second version got the arithmetic right and still left the columns
     * short, because `CONTENT_MIN` described the width of the window beside
     * the rail rather than the width available to the text. At the old 960 the
     * Schedule column came out at ~148pt against the ~176 its longest string
     * needs, so the one column the comment named as load-bearing ellipsised
     * at the breakpoint and for 150pt above it.
     */
    expect(CONTENT_MIN).toBe(COLUMNS_MIN + TABLE_CHROME);
    expect(TABLE_CHROME).toBeGreaterThan(0);
  });

  it('derives the chrome from the tokens the components actually use', () => {
    /*
     * Not a copy of the number. Raising `space.lg` or `MIN_TARGET` has to move
     * the breakpoint, or the columns silently get squeezed again — which is
     * exactly how this was wrong twice.
     */
    expect(TABLE_CHROME).toBe(2 * space.lg + 2 * space.md + INK_STRIPE + MIN_TARGET + 4 * space.md);
  });

  it('leaves the Schedule column room for its longest string', () => {
    const scheduleAtBreakpoint = (DESKTOP_MIN - RAIL_WIDTH - TABLE_CHROME) * SCHEDULE_FLEX_SHARE;
    expect(scheduleAtBreakpoint).toBeGreaterThanOrEqual(SCHEDULE_MIN);
  });

  it('derives Schedule\u2019s share from the weights the table renders', () => {
    /*
     * Not a copy of 2.6/10. Rebalancing the columns, or adding a fifth, has to
     * move the breakpoint — otherwise `CONTENT_MIN` silently stops
     * guaranteeing Schedule its 180pt and this is wrong a fourth time.
     */
    const total = Object.values(COLUMN_FLEX).reduce((sum, flex) => sum + flex, 0);
    expect(SCHEDULE_FLEX_SHARE).toBe(COLUMN_FLEX.schedule / total);
  });

  it('leaves the content column at least as wide as it claims to need', () => {
    expect(DESKTOP_MIN - RAIL_WIDTH).toBeGreaterThanOrEqual(CONTENT_MIN);
  });

  it('does not cap the column below the width it requires', () => {
    // A `CONTENT_MAX` under `CONTENT_MIN` would mean the breakpoint let the
    // desktop layout in and then clamped it narrower than the columns need.
    expect(CONTENT_MAX).toBeGreaterThanOrEqual(CONTENT_MIN);
  });

  it('orders the three column widths by what they hold', () => {
    /*
     * A sign-in box is two fields; an editor is a form with grids in it; a
     * table is rows with two edges to pair up. Each needs more room than the
     * last, and sharing a width would make at least one of them wrong — at
     * `FORM_MAX` the editor's category chips wrapped onto seven rows.
     */
    expect(FORM_MAX).toBeLessThan(EDITOR_MAX);
    expect(EDITOR_MAX).toBeLessThan(CONTENT_MAX);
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

  it('separates "is web" from "is wide enough"', () => {
    // `isWeb` decides the shape of the tree and must not move with the window.
    expect(isWeb('web')).toBe(true);
    expect(isWeb('ios')).toBe(false);
    expect(isWeb('android')).toBe(false);
  });
});

/*
 * The hooks, not just the predicates.
 *
 * The previous round of this file tested `isDesktop()` thoroughly and then
 * asserted `expect(Platform.OS).not.toBe('web')` — which says the hook is
 * untestable rather than testing it. That left the wiring unverified: reading
 * `height` instead of `width`, or hard-coding 1440, would keep every test
 * green while every phone-vs-laptop decision in the app was made on the wrong
 * number. `AGENTS.md` calls this the `FormScroll` lesson — test the wiring
 * where the wiring lives.
 *
 * Mocked at the module, not with `jest.spyOn`. Spying on the real
 * `react-native` export object looks like it works — a direct call through the
 * namespace does return the stub — and `breakpoints.ts` still sees the real
 * one, because of how the preset compiles the named import. That produced a
 * test that passed for the wrong reason, which is worse than no test. The
 * `Proxy` passes everything else through to the real module so that React
 * Native still renders normally.
 */
describe('the hooks the app actually calls', () => {
  const at = (os: string, width: number, height: number) => {
    env.os = os;
    env.width = width;
    env.height = height;
  };

  afterEach(() => {
    at('ios', 390, 844);
  });

  it('reads the window width, not its height', () => {
    // A tall, narrow browser window is a phone layout. Swapping the axis would
    // make it a desktop one, and nothing else in the suite would notice.
    at('web', 500, 1440);
    expect(renderHook(() => useIsDesktop()).result.current).toBe(false);
  });

  it('is desktop on a wide, short window', () => {
    at('web', 1440, 500);
    expect(renderHook(() => useIsDesktop()).result.current).toBe(true);
  });

  it('actually consults the window rather than assuming a size', () => {
    // Hard-coding a width — which is how this would most plausibly rot — has
    // to fail. Same platform, two widths, two answers.
    at('web', DESKTOP_MIN, 900);
    expect(renderHook(() => useIsDesktop()).result.current).toBe(true);
    at('web', DESKTOP_MIN - 1, 900);
    expect(renderHook(() => useIsDesktop()).result.current).toBe(false);
  });

  it('is false on a phone, however wide it claims to be', () => {
    at('ios', 1440, 900);
    expect(renderHook(() => useIsDesktop()).result.current).toBe(false);
  });

  it('reports web from the platform, at any width', () => {
    at('web', 320, 480);
    expect(renderHook(() => useIsWeb()).result.current).toBe(true);
    at('ios', 320, 480);
    expect(renderHook(() => useIsWeb()).result.current).toBe(false);
  });
});

/*
 * The one rule that centres a column, which three route groups now share.
 *
 * It replaced three inline copies whose drift *was* the bug — two keyed off
 * `web` with `FORM_MAX`, one off `desktop` with `CONTENT_MAX`. A consolidation
 * with no test is just a fourth copy waiting to happen: dropping `maxWidth`,
 * or returning the web shape on native where React Native does not support
 * auto margins, would typecheck and uncap sign-in, onboarding and every
 * editor without a single test going red.
 */
describe('the column rule the layouts share', () => {
  it('caps and centres on web', () => {
    expect(columnContentStyle('#fff', { web: true, max: 420 })).toEqual({
      backgroundColor: '#fff',
      width: '100%',
      maxWidth: 420,
      marginHorizontal: 'auto',
    });
  });

  it('leaves a phone alone', () => {
    // `marginHorizontal: 'auto'` is a react-native-web extension; React Native
    // proper ignores it, and there is nothing to centre on a 390pt screen.
    expect(columnContentStyle('#fff', { web: false, max: 420 })).toEqual({
      backgroundColor: '#fff',
    });
  });

  it('carries the width it was given, not a width of its own', () => {
    // Three callers, three different maxima. A hard-coded one here would make
    // two of them wrong and nothing else would notice.
    expect(columnContentStyle('#fff', { web: true, max: FORM_MAX }).maxWidth).toBe(FORM_MAX);
    expect(columnContentStyle('#fff', { web: true, max: CONTENT_MAX }).maxWidth).toBe(CONTENT_MAX);
  });
});
