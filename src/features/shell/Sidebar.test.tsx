/**
 * The rail's active state.
 *
 * Worth its own file because the rail had no tests at all for one review
 * round, and what that hid was that it went completely dark on every detail
 * route — including the chore detail, one click from the table this whole
 * feature exists for.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/design/theme';
import { MIN_TARGET } from '@/design/tokens';
import { Sidebar } from './Sidebar';

let mockPath = '/';
jest.mock('expo-router', () => ({
  usePathname: () => mockPath,
  useRouter: () => ({ navigate: jest.fn(), push: jest.fn() }),
}));

const LABELS = [
  'Today',
  'Upcoming',
  'Notes',
  'House',
  'All chores',
  'Chore chart',
  'Categories',
  'Last four weeks',
  'Settings',
] as const;

function activeRows(path: string): string[] {
  mockPath = path;
  const { unmount } = render(
    <ThemeProvider>
      <Sidebar noteBadge={null} />
    </ThemeProvider>,
  );
  /*
   * Read the state off the row itself, which carries the accessible name.
   * Walking up from the label's Text lands on a styling View rather than the
   * Pressable and reports nothing selected for every route — which reads as
   * the component being broken rather than the query being wrong.
   */
  const lit = LABELS.filter(
    (label) => screen.getByLabelText(label).props.accessibilityState?.selected === true,
  );
  unmount();
  return [...lit];
}

describe('which rail row lights up', () => {
  it.each([
    ['/', 'Today'],
    ['/upcoming', 'Upcoming'],
    ['/notes', 'Notes'],
    ['/house', 'House'],
    ['/chores', 'All chores'],
    ['/chart', 'Chore chart'],
    ['/categories', 'Categories'],
    ['/stats', 'Last four weeks'],
    ['/settings', 'Settings'],
  ])('%s lights %s, and nothing else', (path, expected) => {
    expect(activeRows(path)).toEqual([expected]);
  });

  it.each([
    ['/chore/abc123', 'All chores'],
    ['/chore/new', 'All chores'],
    ['/note/abc123', 'Notes'],
    ['/category/abc123', 'Categories'],
    // Routines live behind a segmented control on Today, so Today owns them.
    ['/routine/abc123', 'Today'],
    ['/routine/new', 'Today'],
  ])('%s keeps %s lit rather than going dark', (path, expected) => {
    /*
     * The defect this file was written for. `startsWith` looks like it covers
     * these and does not: the list route is plural and the detail route
     * singular, so `/chore/abc` does not begin with `/chores`. Opening a chore
     * from the table extinguished the whole rail.
     */
    expect(activeRows(path)).toEqual([expected]);
  });

  it('does not light Today on every route', () => {
    // `/` is a prefix of literally everything, so it needs its own rule.
    expect(activeRows('/settings')).not.toContain('Today');
  });

  /*
   * The table in `Sidebar` is maintained by hand, and the first version of it
   * rotted immediately: it listed note, chore and category and left out
   * routine, so the rail went dark on `/routine/abc` — and the table of cases
   * above left out exactly the same route, so the test agreed with the bug.
   *
   * Two hand-written lists that have to match are one list. This reads the
   * route files instead, so a new pushed route with a detail screen fails here
   * until somebody decides which row owns it.
   */
  it('has an owner for every pushed detail route on disk', () => {
    const appDir = join(__dirname, '..', '..', 'app', '(app)');
    const groups = readdirSync(appDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('('))
      .map((entry) => entry.name);

    // If this comes back empty the test has stopped testing anything.
    expect(groups.length).toBeGreaterThan(0);

    for (const group of groups) {
      expect(activeRows(`/${group}/some-id`)).toHaveLength(1);
    }
  });
});

describe('the rail rows as hit areas', () => {
  /*
   * 15pt of text plus `space.sm` either side is 31 — under the standing 44,
   * and `tapTargets.test.ts` could not see it because the row wrote no
   * `minHeight` at all. A rail is a pointer affordance, but "web" is not "has
   * a mouse": an iPad in Safari reports `Platform.OS === 'web'` at 1024pt
   * landscape and lands in this layout with a thumb.
   */
  it.each(['Today', 'All chores', 'Settings'])('%s is at least MIN_TARGET tall', (label) => {
    mockPath = '/';
    const { unmount } = render(
      <ThemeProvider>
        <Sidebar noteBadge={null} />
      </ThemeProvider>,
    );

    const style = screen.getByLabelText(label).props.style as
      Record<string, unknown> | Record<string, unknown>[];
    const flat: Record<string, unknown> = Array.isArray(style)
      ? Object.assign({}, ...style)
      : style;

    expect(flat.minHeight).toBeGreaterThanOrEqual(MIN_TARGET);
    unmount();
  });
});
