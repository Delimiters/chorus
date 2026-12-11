/**
 * The chore library as the laptop gets it.
 *
 * `ChoresScreen.test.tsx` cannot reach this branch: `useIsDesktop()` is false
 * under the native preset, and that file said so in a comment and left the
 * whole desktop path untested at the screen level. What it hid was that the
 * screen handed the table an ink *name* where a colour was required — 'pink',
 * 'ochre', 'slate' — which the table's own fixture could not catch, because
 * the fixture passed hexes and so was shaped unlike the only real caller.
 *
 * So this file mocks the breakpoint instead of accepting it, and tests the
 * three things only the screen can be wrong about: what it resolves before
 * handing rows over, and whether the two controls that live below the early
 * return are reachable at all.
 */

import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Chore } from '@/data/api/chores';
import { inkColor } from '@/design/inks';
import { ThemeProvider } from '@/design/theme';
import { ChoresScreen } from './ChoresScreen';

jest.mock('@/design/breakpoints', () => ({
  ...jest.requireActual<typeof import('@/design/breakpoints')>('@/design/breakpoints'),
  useIsDesktop: () => true,
}));

const TODAY = '2026-03-15';

const chore = (over: Partial<Chore> & { id: string; title: string }): Chore =>
  ({
    notes: null,
    schedule: {
      rule: { kind: 'daily', everyNDays: 1 },
      startsOn: TODAY,
      endsOn: null,
      timesOfDay: [],
    },
    assignment: { kind: 'anyone' },
    archived: false,
    archivedAt: null,
    categoryId: null,
    priority: 'normal',
    icon: null,
    ...over,
  }) as Chore;

let mockChores: Chore[] = [];
let mockCompletions: { choreId: string; completedOn: string }[] = [];
const mockToggleSomeday = jest.fn();
const mockArchiveMany = jest.fn();

jest.mock('@/data/hooks/useChores', () => ({
  useChoreList: () => ({
    data: { chores: mockChores, unreadable: [] },
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
  useOneOffCompletions: () => ({ data: mockCompletions }),
  useToggleSomeday: () => ({ mutate: mockToggleSomeday }),
  useArchiveChores: () => ({ mutate: mockArchiveMany, isPending: false, data: undefined }),
}));

/*
 * Emily is pink, which is the ink that made the defect invisible: 'pink' is a
 * CSS keyword, so the browser accepted it and drew #FFC0CB — a pastel almost
 * indistinguishable from no stripe — rather than refusing it the way it
 * refuses 'ochre'.
 */
jest.mock('@/data/hooks/useHousehold', () => ({
  useHousehold: () => ({ data: { timeZone: 'UTC', weekStartsOn: 0, dayStartsAtHour: 3 } }),
  useMembers: () => ({
    data: [
      { userId: 'me', displayName: 'Jake', accent: 'blue' },
      { userId: 'emily', displayName: 'Emily', accent: 'pink' },
    ],
  }),
}));

jest.mock('@/data/hooks/useCategories', () => ({ useCategoryList: () => [] }));
jest.mock('@/data/today', () => ({ useToday: () => '2026-03-15' }));
jest.mock('@/stores/sessionStore', () => ({ useUserId: () => 'me' }));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));

const renderScreen = () =>
  render(
    <ThemeProvider>
      <ChoresScreen />
    </ThemeProvider>,
  );

beforeEach(() => {
  mockChores = [];
  mockCompletions = [];
  jest.clearAllMocks();
});

describe('what the screen hands the table', () => {
  it('resolves the owner ink to a colour, not the name of one', () => {
    /*
     * The defect. `member.accent` is an `InkName`, and this went into
     * `borderLeftColor` raw for one review round. The phone list three hundred
     * lines below has always called `inkColor`; the desktop branch did not.
     */
    mockChores = [
      chore({
        id: 'a',
        title: 'Brush Witch',
        assignment: { kind: 'fixed', memberId: 'emily' } as Chore['assignment'],
      }),
    ];
    renderScreen();

    const style: unknown = screen.getByTestId('row:Brush Witch').props.style;
    const flat = (Array.isArray(style) ? style[0] : style) as { borderLeftColor?: unknown };

    expect(flat.borderLeftColor).toBe(inkColor('pink', false));
    // And specifically not the thing it used to be.
    expect(flat.borderLeftColor).not.toBe('pink');
  });
});

describe('the counts above the table', () => {
  it('counts every band the table is showing', () => {
    /*
     * The header listed ACTIVE, SOMEDAY and ARCHIVED and left out finished
     * one-time chores, which the table shows all the same — so three
     * ticked-off chores meant a header reading seven over ten rows. Fixed
     * with no test, which this project's own rule says is not fixed.
     */
    mockChores = [
      chore({ id: 'a', title: 'Bins' }),
      chore({
        id: 'b',
        title: 'Deep clean',
        schedule: {
          rule: { kind: 'once', dueOn: TODAY, granularity: 'day' },
          startsOn: TODAY,
          endsOn: null,
          timesOfDay: [],
        } as unknown as Chore['schedule'],
      }),
    ];
    mockCompletions = [{ choreId: 'b', completedOn: TODAY }];
    renderScreen();

    expect(screen.getByText(/1 ACTIVE/)).toBeTruthy();
    expect(screen.getByText(/1 DONE/)).toBeTruthy();
  });

  it('says nothing about DONE when there is none', () => {
    // The segment is conditional, so the band set on screen varies; this pins
    // which way round that is.
    mockChores = [chore({ id: 'a', title: 'Bins' })];
    renderScreen();

    expect(screen.queryByText(/DONE/)).toBeNull();
  });
});

describe('the controls that used to live below the early return', () => {
  it('can start a new chore', () => {
    // `AddChoreButton` is phone-only, so the library screen offered no way to
    // add to the library. `/chore/new` was reachable only from Today.
    mockChores = [chore({ id: 'a', title: 'Bins' })];
    renderScreen();

    fireEvent.press(screen.getByLabelText('New chore'));

    expect(mockPush).toHaveBeenCalledWith('/chore/new');
  });

  it('can tick a Someday chore off', () => {
    /*
     * A Someday chore produces no occurrences, so Today cannot tick it and the
     * editor has no checkbox. With the tick phone-only, an unscheduled chore
     * created on a laptop could be created and then never completed anywhere.
     */
    mockChores = [
      chore({
        id: 'gate',
        title: 'Fix the gate',
        schedule: { rule: { kind: 'unscheduled' } } as Chore['schedule'],
      }),
    ];
    renderScreen();

    fireEvent.press(screen.getByLabelText('Mark Fix the gate done'));

    expect(mockToggleSomeday).toHaveBeenCalledWith({
      choreId: 'gate',
      done: true,
      today: TODAY,
    });
  });

  it('can reach the archive', () => {
    // The toggle sat after the desktop return too, which made archive one-way
    // on a laptop: Restore was dead code with nothing to restore.
    mockChores = [chore({ id: 'a', title: 'Bins' })];
    renderScreen();

    expect(screen.getByLabelText('Show archived chores')).toBeTruthy();
  });
});
