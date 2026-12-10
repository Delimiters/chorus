/**
 * The rail's active state.
 *
 * Worth its own file because the rail had no tests at all for one review
 * round, and what that hid was that it went completely dark on every detail
 * route — including the chore detail, one click from the table this whole
 * feature exists for.
 */

import { render, screen } from '@testing-library/react-native';

import { ThemeProvider } from '@/design/theme';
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
});
