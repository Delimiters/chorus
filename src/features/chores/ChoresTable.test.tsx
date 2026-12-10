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
    // A real ink, so the stripe is observable. Passing `() => null` here left
    // every row's ink null in every test, so the stripe was wholly uncovered.
    (id) => (id === 'emily' ? '#D42B85' : '#2B4ACB'),
  );

function show(
  chores: readonly Chore[],
  onArchive = jest.fn(),
  extra: { showArchived?: boolean; failed?: readonly string[] } = {},
) {
  render(
    <ThemeProvider>
      <ChoresTable
        rows={rowsFor(chores)}
        onArchive={onArchive}
        busy={false}
        showArchived={extra.showArchived ?? false}
        onShowArchived={jest.fn()}
        failed={extra.failed ?? []}
      />
    </ThemeProvider>,
  );
  return onArchive;
}

/**
 * The chore titles as rendered, top to bottom.
 *
 * Read from the tree, not by mapping over the input array — the first version
 * did the latter, which returns the titles in *input* order and so could never
 * observe a sort at all.
 */
/** The row's resolved style, flattened out of the one-element array. */
function styleOf(label: string): Record<string, unknown> {
  const style = screen.getByLabelText(label).props.style as
    Record<string, unknown> | Record<string, unknown>[];
  return Array.isArray(style) ? Object.assign({}, ...style) : style;
}

function titlesInOrder(): string[] {
  return screen
    .getAllByLabelText(/^Open /)
    .map((row) => String(row.props.accessibilityLabel).replace(/^Open /, ''));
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
  /*
   * These assert the row ORDER, not the arrow.
   *
   * For one review round the only sort test checked that the glyph flipped,
   * and the archive fixtures happened to be alphabetical already — so
   * replacing the component's `sortChores(...)` call with the unsorted list
   * left the whole suite green. `sortChores` itself was thoroughly tested as a
   * pure function; nothing tested that the table actually called it. That is
   * the "correct function, composed wrong" failure this project has a
   * postmortem about.
   */
  it('orders the rows, rather than showing them as they arrived', () => {
    show([chore('a', 'Zulu'), chore('b', 'Alpha'), chore('c', 'Mike')]);

    expect(titlesInOrder()).toEqual(['Alpha', 'Mike', 'Zulu']);
  });

  it('reverses the rows when the active column is pressed again', () => {
    show([chore('a', 'Alpha'), chore('b', 'Zulu')]);

    expect(screen.getByText('↑')).toBeTruthy();
    expect(titlesInOrder()).toEqual(['Alpha', 'Zulu']);

    fireEvent.press(screen.getByLabelText('Sort by Chore'));

    expect(screen.getByText('↓')).toBeTruthy();
    expect(titlesInOrder()).toEqual(['Zulu', 'Alpha']);
  });

  it('sorts by a column other than the first', () => {
    // `setSort(col.key)` was uncovered: hard-coding it to 'title' survived.
    show([
      chore('a', 'Alpha', { categoryId: 'zoo' } as Partial<Chore>),
      chore('b', 'Zulu', { categoryId: 'admin' } as Partial<Chore>),
    ]);

    fireEvent.press(screen.getByLabelText('Sort by Category'));

    expect(titlesInOrder()).toEqual(['Zulu', 'Alpha']);
  });
});

describe('what the row shows at a glance', () => {
  it('wears the owner\u2019s ink down the left edge', () => {
    /*
     * Uncovered for a review round because the test fixture passed
     * `() => null` for every ink, so the stripe could not render in any test
     * and deleting it changed nothing.
     */
    show([
      chore('a', 'Brush Witch', {
        assignment: { kind: 'fixed', memberId: 'emily' },
      } as Partial<Chore>),
    ]);

    // `style` is a function on a Pressable, so the resolved value arrives as
    // an array of one object rather than the object itself.
    expect(styleOf('Open Brush Witch')).toEqual(
      expect.objectContaining({ borderLeftColor: '#D42B85', borderLeftWidth: 3 }),
    );
  });

  it('leaves a shared chore unstriped', () => {
    show([chore('a', 'Bins')]);

    expect(styleOf('Open Bins')).toEqual(
      expect.objectContaining({ borderLeftColor: 'transparent' }),
    );
  });
});

describe('when a bulk change does not land', () => {
  it('names the chores that did not get written', () => {
    /*
     * The old bulk path fired one mutation per chore through a single
     * observer, so every failure but the last was detached and surfaced
     * nowhere — rows just stayed put and it looked like the click had not
     * registered.
     */
    show([chore('a', 'Alpha')], jest.fn(), { failed: ['Clean Kitchen', 'Bins'] });

    expect(screen.getByText('2 chores could not be changed:')).toBeTruthy();
    expect(screen.getByText('Clean Kitchen, Bins')).toBeTruthy();
  });

  it('says it in the singular for one', () => {
    show([chore('a', 'Alpha')], jest.fn(), { failed: ['Bins'] });

    expect(screen.getByText('One chore could not be changed:')).toBeTruthy();
  });

  it('says nothing when everything landed', () => {
    show([chore('a', 'Alpha')]);

    expect(screen.queryByText(/could not be changed/)).toBeNull();
  });
});

describe('reaching the archive', () => {
  it('offers the archived filter, which used to live on the phone screen only', () => {
    /*
     * `showArchived` sat below the desktop early return for a review round, so
     * archived chores were never fetched on a laptop: Restore could never
     * light up and bulk archive was one-way, recoverable only by dragging the
     * window narrow enough to get the phone layout back.
     */
    show([chore('a', 'Alpha')]);

    expect(screen.getByLabelText('Show archived chores')).toBeTruthy();
  });
});

describe('acting on several at once', () => {
  it('archives exactly the chores that were ticked', () => {
    const onArchive = show([chore('a', 'Alpha'), chore('b', 'Bravo'), chore('c', 'Charlie')]);

    fireEvent.press(screen.getByLabelText('Select Alpha'));
    fireEvent.press(screen.getByLabelText('Select Charlie'));
    fireEvent.press(screen.getByText('Archive'));

    expect(onArchive.mock.calls[0]?.[0].map((r: { chore: Chore }) => r.chore.id)).toEqual([
      'a',
      'c',
    ]);
    expect(onArchive.mock.calls[0]?.[1]).toBe(true);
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
    expect(onArchive.mock.calls[0]?.[0].map((r: { chore: Chore }) => r.chore.id)).toEqual(['a']);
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
