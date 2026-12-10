/**
 * The desktop chore table.
 *
 * These test the three things it exists for — search, sort, and acting on
 * several at once — plus the one that is easy to get wrong and dangerous when
 * it is: that a bulk action only ever touches rows the person can see.
 */

import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Chore } from '@/data/api/chores';
import { ThemeProvider } from '@/design/theme';
import { buildRows, ChoresTable } from './ChoresTable';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const chore = (id: string, title: string, over: Partial<Chore> = {}): Chore =>
  ({
    id,
    title,
    schedule: { rule: { kind: 'daily', every: 1 }, startsOn: '2026-01-01', endsOn: null },
    assignment: { kind: 'anyone' },
    archived: false,
    archivedAt: null,
    notes: null,
    categoryId: null,
    priority: 'normal',
    nagUntilDone: false,
    icon: null,
    ...over,
  }) as unknown as Chore;

const rowsFor = (chores: readonly Chore[]) =>
  buildRows(
    chores,
    (id) => (id === null ? null : `Category ${id}`),
    (id) => (id === 'emily' ? 'Emily' : 'Jake'),
    () => null,
  );

function show(chores: readonly Chore[], onArchive = jest.fn()) {
  render(
    <ThemeProvider>
      <ChoresTable rows={rowsFor(chores)} onArchive={onArchive} busy={false} />
    </ThemeProvider>,
  );
  return onArchive;
}

describe('finding a chore', () => {
  it('filters as you type, and says how many are left', () => {
    show([chore('a', 'Clean Kitchen'), chore('b', 'Walk the dog')]);

    fireEvent.changeText(screen.getByLabelText('Search chores'), 'kitchen');

    expect(screen.queryByText('Walk the dog')).toBeNull();
    expect(screen.getByText('Clean Kitchen')).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });

  it('says what it searched for when nothing matches', () => {
    // Not a bare "no results": the query is the thing to correct.
    show([chore('a', 'Clean Kitchen')]);

    fireEvent.changeText(screen.getByLabelText('Search chores'), 'garage');

    expect(screen.getByText('Nothing matches “garage”.')).toBeTruthy();
  });
});

describe('sorting', () => {
  it('reverses when the active column is pressed again', () => {
    show([chore('a', 'Alpha'), chore('b', 'Zulu')]);

    // Ascending by default, so the header shows which way it is going.
    expect(screen.getByText('↑')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Sort by Chore'));
    expect(screen.getByText('↓')).toBeTruthy();
  });
});

describe('acting on several at once', () => {
  it('archives exactly the chores that were ticked', () => {
    const onArchive = show([chore('a', 'Alpha'), chore('b', 'Bravo'), chore('c', 'Charlie')]);

    fireEvent.press(screen.getByLabelText('Select Alpha'));
    fireEvent.press(screen.getByLabelText('Select Charlie'));
    fireEvent.press(screen.getByText('Archive'));

    expect(onArchive).toHaveBeenCalledWith(['a', 'c'], true);
  });

  it('offers to restore when the selection is already archived', () => {
    show([chore('a', 'Alpha', { archived: true })]);

    fireEvent.press(screen.getByLabelText('Select Alpha'));

    expect(screen.getByText('Restore')).toBeTruthy();
    expect(screen.queryByText('Archive')).toBeNull();
  });

  it('never archives a row the search has hidden', () => {
    /*
     * The dangerous one. Selection is kept by id so it survives sorting and
     * searching — which means a chore selected before typing is still
     * selected after, while no longer being on screen. Acting on it would
     * archive something the person cannot see and did not reconsider.
     *
     * So the bulk action intersects the selection with what is visible.
     */
    const onArchive = show([chore('a', 'Clean Kitchen'), chore('b', 'Walk the dog')]);

    fireEvent.press(screen.getByLabelText('Select Clean Kitchen'));
    fireEvent.press(screen.getByLabelText('Select Walk the dog'));
    fireEvent.changeText(screen.getByLabelText('Search chores'), 'kitchen');

    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.press(screen.getByText('Archive'));
    expect(onArchive).toHaveBeenCalledWith(['a'], true);
  });

  it('keeps a selection through a search that hides and reveals it', () => {
    // The other half of the same rule: hidden is not deselected.
    show([chore('a', 'Clean Kitchen'), chore('b', 'Walk the dog')]);

    fireEvent.press(screen.getByLabelText('Select Walk the dog'));
    fireEvent.changeText(screen.getByLabelText('Search chores'), 'kitchen');
    fireEvent.changeText(screen.getByLabelText('Search chores'), '');

    expect(screen.getByText('1 selected')).toBeTruthy();
  });

  it('select-all takes only what is on screen, and does not quietly take the rest', () => {
    /*
     * Asserted by clearing the search afterwards, not by archiving.
     *
     * The first version of this test pressed Archive and checked it got one
     * id — which passed even when select-all grabbed every row, because the
     * bulk action intersects with what is visible anyway. It was testing the
     * intersection a second time and reporting it as select-all coverage.
     * Mutation found it: making select-all take all rows left it green.
     *
     * Clearing the search is what tells the two apart. If select-all had
     * reached the hidden row, the count would now read 2.
     */
    show([chore('a', 'Clean Kitchen'), chore('b', 'Walk the dog')]);

    fireEvent.changeText(screen.getByLabelText('Search chores'), 'kitchen');
    fireEvent.press(screen.getByLabelText('Select all'));
    expect(screen.getByText('1 selected')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Search chores'), '');
    expect(screen.getByText('1 selected')).toBeTruthy();
  });
});

describe('what a row shows', () => {
  it('names the category and the person when there are any', () => {
    show([
      chore('a', 'Brush Witch', {
        categoryId: 'pets',
        assignment: { kind: 'fixed', memberId: 'emily' },
      } as Partial<Chore>),
    ]);

    expect(screen.getByText('Category pets')).toBeTruthy();
    expect(screen.getByText('Emily')).toBeTruthy();
  });

  it('says Anyone rather than naming whoever is up next in a rotation', () => {
    /*
     * A rotating chore belongs to everyone in turn. Naming the current holder
     * would read as ownership, which is the same reason the phone list leaves
     * it unmarked.
     */
    show([
      chore('a', 'Bins', {
        assignment: { kind: 'rotate', memberIds: ['emily', 'jake'], every: 1 },
      } as unknown as Partial<Chore>),
    ]);

    expect(screen.getByText('Anyone')).toBeTruthy();
    expect(screen.queryByText('Emily')).toBeNull();
  });
});
