/**
 * The desktop chore table.
 *
 * These test the three things it exists for — search, sort, and acting on
 * several at once — plus the one that is easy to get wrong and dangerous when
 * it is: that a bulk action only ever touches rows the person can see.
 */

import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Chore } from '@/data/api/chores';
import { civilDate } from '@/core/civil/date';
import { formatDayShort } from '@/features/common/format';
import { inkColor } from '@/design/inks';
import { ThemeProvider } from '@/design/theme';
import { MIN_TARGET } from '@/design/tokens';
import { buildRows, ChoresTable } from './ChoresTable';

/*
 * One `push`, not a fresh `jest.fn()` per render.
 *
 * The first version returned a new mock from every `useRouter()` call, so no
 * test in this file could observe navigation at all — including the one thing
 * the row's nesting most needed checking: that pressing a control *inside* a
 * row does not also open the chore.
 */
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));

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

let mockDone: Record<string, string> = {};

/** An unscheduled chore — the only kind this screen can tick off. */
const someday = (id: string, title: string) =>
  chore(id, title, { schedule: { rule: { kind: 'unscheduled' } } } as Partial<Chore>);

const rowsFor = (chores: readonly Chore[]) =>
  buildRows(
    chores,
    (id) => (id === null ? null : `Category ${id}`),
    (id) => (id === 'emily' ? 'Emily' : 'Jake'),
    /*
     * Through `inkColor`, exactly as the screen does it.
     *
     * The first version hard-coded two hexes here. That made the stripe
     * observable — the version before passed `() => null` and covered nothing
     * — but it also shaped the harness unlike the only real caller, which was
     * handing over `member.accent`: an ink *name*. So the stripe test was
     * green against a value the app never produced, while Emily's row was
     * drawing CSS `pink` and Jake's rows were dropping the declaration
     * entirely. The conversion is the thing under test, so it belongs here.
     */
    (id) => inkColor(id === 'emily' ? 'pink' : 'blue', false),
    (c) => {
      const on = mockDone[c.id];
      return on === undefined ? null : civilDate(on);
    },
  );

function show(
  chores: readonly Chore[],
  onArchive = jest.fn(),
  extra: {
    showArchived?: boolean;
    failed?: readonly string[];
    busy?: boolean;
    onToggleDone?: jest.Mock;
    onNew?: jest.Mock;
  } = {},
) {
  const rendered = render(
    <ThemeProvider>
      <ChoresTable
        rows={rowsFor(chores)}
        onArchive={onArchive}
        onToggleDone={extra.onToggleDone ?? jest.fn()}
        onNew={extra.onNew ?? jest.fn()}
        busy={extra.busy ?? false}
        showArchived={extra.showArchived ?? false}
        onShowArchived={jest.fn()}
        failed={extra.failed ?? []}
      />
    </ThemeProvider>,
  );
  return Object.assign(onArchive, { rerenderWith: rendered.rerender });
}

beforeEach(() => {
  mockDone = {};
  mockPush.mockClear();
});

/**
 * The row container's resolved style, by testID.
 *
 * Not by label any more. The row used to carry `accessibilityLabel={`Open
 * …`}` and `accessibilityRole="button"`, which hid every control inside it
 * from a screen reader — ARIA treats a button's contents as presentational.
 * The row is now an unannounced container and the *title* is the labelled
 * link, so the stripe lives somewhere a label no longer reaches.
 */
function rowStyleOf(title: string): Record<string, unknown> {
  const style = screen.getByTestId(`row:${title}`).props.style as
    Record<string, unknown> | Record<string, unknown>[];
  return Array.isArray(style) ? Object.assign({}, ...style) : style;
}

/** The row's resolved style, flattened out of the one-element array. */
function styleOf(label: string): Record<string, unknown> {
  const style = screen.getByLabelText(label).props.style as
    Record<string, unknown> | Record<string, unknown>[];
  return Array.isArray(style) ? Object.assign({}, ...style) : style;
}

/**
 * The chore titles as rendered, top to bottom.
 *
 * Read from the tree, not by mapping over the input array — the first version
 * did the latter, which returns the titles in *input* order and so could never
 * observe a sort at all.
 */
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
    expect(rowStyleOf('Brush Witch')).toEqual(
      expect.objectContaining({ borderLeftColor: inkColor('pink', false), borderLeftWidth: 3 }),
    );
  });

  it('is handed a colour rather than the name of one', () => {
    /*
     * The defect the fixture used to hide. `member.accent` is an `InkName`,
     * and the screen passed it through raw: 'pink' is a CSS keyword that
     * renders #FFC0CB instead of the curated #C2185B, and 'ochre', 'rust' and
     * 'slate' are not colours at all, so the browser dropped the declaration
     * and the stripe fell back to `currentColor`.
     *
     * Asserting the *shape* rather than one hex, because that is the thing
     * that was wrong: a bare ink name reaching `borderLeftColor` has to fail
     * here whichever ink it is.
     */
    show([
      chore('a', 'Brush Witch', {
        assignment: { kind: 'fixed', memberId: 'emily' },
      } as Partial<Chore>),
    ]);

    const stripe: unknown = rowStyleOf('Brush Witch').borderLeftColor;
    expect(typeof stripe).toBe('string');
    expect(stripe).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('shows a finished one-time chore as finished', () => {
    /*
     * The phone moves a ticked-off one-time chore into its own section at half
     * opacity with a line through it — "a finished one-time chore is done, not
     * active". The table listed it at full opacity, identical to outstanding
     * work, while the counts above it excluded the row entirely: three
     * finished chores meant a header reading seven over ten rows.
     */
    mockDone = { a: '2026-03-15' };
    show([
      chore('a', 'Deep clean', {
        schedule: {
          rule: { kind: 'once', dueOn: '2026-03-10', granularity: 'day' },
          startsOn: '2026-03-10',
          endsOn: null,
        },
      } as unknown as Partial<Chore>),
    ]);

    expect(rowStyleOf('Deep clean').opacity).toBe(0.5);
    expect(styleOf('Open Deep clean')).toBeTruthy();
    expect(screen.getByText('Deep clean').props.style).toEqual(
      expect.objectContaining({ textDecorationLine: 'line-through' }),
    );
  });

  it('leaves a shared chore unstriped', () => {
    show([chore('a', 'Bins')]);

    expect(rowStyleOf('Bins')).toEqual(expect.objectContaining({ borderLeftColor: 'transparent' }));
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

  it('selects without also opening the chore', () => {
    // Same nesting, same hazard: a checkbox that navigates makes bulk
    // selection unusable.
    show([chore('a', 'Bins')]);

    fireEvent.press(screen.getByLabelText('Select Bins'));

    expect(screen.getByText('1 selected')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('opens the chore from its title', () => {
    // And the row's own press still works, exactly once.
    show([chore('a', 'Bins')]);

    fireEvent.press(screen.getByLabelText('Open Bins'));

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/chore/a');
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

  it('deselect-all leaves the selections the search has hidden', () => {
    /*
     * The mirror of select-all, and it was not symmetric: the select arm
     * unioned only the visible ids while the deselect arm replaced the whole
     * set. So selecting a chore, searching past it, then clearing the visible
     * rows silently dropped it too — and the count after clearing the search
     * read 0 where the documented rule says 1.
     */
    show([chore('a', 'Clean Kitchen'), chore('b', 'Walk the dog')]);

    fireEvent.press(screen.getByLabelText('Select Walk the dog'));
    fireEvent.changeText(screen.getByLabelText('Search chores'), 'kitchen');
    fireEvent.press(screen.getByLabelText('Select all'));
    // One, not two: the count is of what is actionable, which is what is on
    // screen. 'Walk the dog' is selected and hidden.
    expect(screen.getByText('1 selected')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Deselect all'));
    fireEvent.changeText(screen.getByLabelText('Search chores'), '');

    // 'Walk the dog' was never on screen for the deselect, so it stands.
    expect(screen.getByText('1 selected')).toBeTruthy();
  });

  it('archives a mixed selection rather than silently restoring it', () => {
    /*
     * `anyArchived` drove both the label and the argument, so one archived
     * row caught in a selection of active ones flipped the whole action to
     * Restore: the one got un-archived, the rest were no-opped, and the
     * selection cleared with nothing to show what happened. Archived rows are
     * dimmed and carry no badge, so catching one is easy.
     */
    const onArchive = show(
      [chore('a', 'Alpha'), chore('b', 'Bravo', { archived: true })],
      jest.fn(),
      { showArchived: true },
    );

    fireEvent.press(screen.getByLabelText('Select all'));

    expect(screen.getByText('Archive')).toBeTruthy();
    expect(screen.queryByText('Restore')).toBeNull();

    fireEvent.press(screen.getByText('Archive'));
    expect(onArchive.mock.calls[0]?.[1]).toBe(true);
  });

  it('does not offer the opposite action over the rows it just acted on', () => {
    /*
     * The Restore trap. Restore needs "Show archived" on, and the list with
     * archived included keeps those rows after they are restored — so a
     * version that held the selection left nine rows selected, `allArchived`
     * flipped to false, and an **Archive** button appeared in the pixel the
     * Restore button had occupied. One more click re-archived everything you
     * had just restored.
     */
    const onArchive = show([chore('a', 'Alpha', { archived: true })], jest.fn(), {
      showArchived: true,
    });

    fireEvent.press(screen.getByLabelText('Select Alpha'));
    fireEvent.press(screen.getByText('Restore'));

    expect(onArchive.mock.calls[0]?.[1]).toBe(false);
    // Nothing selected, so nothing to press again by accident.
    expect(screen.queryByText('Archive')).toBeNull();
    expect(screen.queryByText('Restore')).toBeNull();
  });

  it('says what it is doing while the writes land, instead of going quiet', () => {
    /*
     * `disabled={busy}` was unreachable: the selection is cleared in the same
     * handler, so `actionable.length` was 0 on the next render and the whole
     * bar unmounted before `busy` could be observed. 286 writes take several
     * seconds, during which the selection vanished and nothing else changed.
     */
    const onArchive = show([chore('a', 'Alpha'), chore('b', 'Bravo')]);

    fireEvent.press(screen.getByLabelText('Select all'));
    fireEvent.press(screen.getByText('Archive'));

    onArchive.rerenderWith(
      <ThemeProvider>
        <ChoresTable
          rows={rowsFor([chore('a', 'Alpha'), chore('b', 'Bravo')])}
          onArchive={onArchive}
          onToggleDone={jest.fn()}
          onNew={jest.fn()}
          busy
          showArchived={false}
          onShowArchived={jest.fn()}
          failed={[]}
        />
      </ThemeProvider>,
    );

    expect(screen.getByText('Writing\u2026')).toBeTruthy();
    // And nothing to press twice while it is in flight.
    expect(screen.queryByText('Archive')).toBeNull();
    expect(screen.queryByText('Clear')).toBeNull();
  });
});

describe('ticking a Someday chore off', () => {
  /*
   * Missing entirely on a laptop for one review round, which meant an
   * unscheduled chore created on the web could never be completed anywhere:
   * Someday chores produce no occurrences, so Today has nothing to tick, and
   * the editor has no checkbox. Created and permanently outstanding.
   */
  it('offers a tick on an unscheduled chore', () => {
    const onToggleDone = jest.fn();
    show([someday('a', 'Fix the gate')], jest.fn(), { onToggleDone });

    fireEvent.press(screen.getByLabelText('Mark Fix the gate done'));

    expect(onToggleDone.mock.calls[0]?.[0].chore.id).toBe('a');
    expect(onToggleDone.mock.calls[0]?.[1]).toBe(true);
  });

  it('offers to put it back once it is done', () => {
    const onToggleDone = jest.fn();
    mockDone = { a: '2026-03-15' };
    show([someday('a', 'Fix the gate')], jest.fn(), { onToggleDone });

    fireEvent.press(screen.getByLabelText('Mark Fix the gate not done'));

    expect(onToggleDone.mock.calls[0]?.[1]).toBe(false);
  });

  it('names the day it was done, rather than printing the stored date', () => {
    /*
     * `doneOn` is a `CivilDate` — a branded `'2026-03-15'` — and the first
     * version interpolated it straight into the cell, so the table read "Done
     * 2026-03-15" where the comment above it promised "Done 3 Dec" and where
     * the phone row calls `formatDayShort`. The same fact, two ways, depending
     * on the width of the window.
     */
    mockDone = { a: '2026-03-15' };
    show([someday('a', 'Fix the gate')]);

    expect(screen.getByText(`Done ${formatDayShort(civilDate('2026-03-15'))}`)).toBeTruthy();
    expect(screen.queryByText('Done 2026-03-15')).toBeNull();
  });

  it('sits in a row tall enough to hold it', () => {
    /*
     * The row has to be at least `MIN_TARGET` tall, or the 44pt hit areas
     * inside it overlap their neighbours'.
     *
     * The first version of the tick skipped the negative margin `TARGET`
     * carried, so a Someday row stood a third taller than the rest. The fix
     * for *that* was to copy the negative margin — which made every pair of
     * adjacent rows overlap by 6pt, with the later sibling winning hit
     * testing: clicking the bottom few points of a row opened the chore below
     * it, and in the Schedule column ticked the row below off. Both go away
     * if the row is simply tall enough.
     */
    show([someday('a', 'Fix the gate')]);

    const row = rowStyleOf('Fix the gate');
    const padding = typeof row.paddingVertical === 'number' ? row.paddingVertical : 0;
    // 22pt of content, plus the padding above and below it.
    expect(22 + 2 * padding).toBeGreaterThanOrEqual(MIN_TARGET);

    // And with the row that tall, nothing needs pulling back into it.
    expect(styleOf('Mark Fix the gate done').marginVertical).toBeUndefined();
    expect(styleOf('Select Fix the gate').marginVertical).toBeUndefined();
  });

  it('ticks without also opening the chore', () => {
    /*
     * The tick is nested inside a row that is itself pressable, and the row
     * opens the chore. If the press reached both — which it would on the web
     * if react-native-web dispatched a bubbling DOM click rather than
     * negotiating the press — ticking an unscheduled chore off would throw you
     * out of the table and into the editor.
     */
    const onToggleDone = jest.fn();
    show([someday('a', 'Fix the gate')], jest.fn(), { onToggleDone });

    fireEvent.press(screen.getByLabelText('Mark Fix the gate done'));

    expect(onToggleDone).toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('offers no tick on a repeating chore', () => {
    // A daily chore is ticked off on Today, on the day it is due. A checkbox
    // here would be ambiguous about which occurrence it meant.
    show([chore('a', 'Bins')]);

    expect(screen.queryByLabelText('Mark Bins done')).toBeNull();
  });
});

describe('the hit areas, on a surface that is not necessarily a mouse', () => {
  /*
   * `tapTargets.test.ts` is the standing guard and says plainly what it cannot
   * see: a control sized by padding alone, or by nothing. Both of those were
   * in this file — the bulk Archive and Clear controls wrapped bare `Text`
   * with no padding at all, at roughly 18pt, and the sort headers were 11pt
   * uppercase labels at roughly 14. The guard was silent because it scans
   * `minHeight` literals and neither control wrote one.
   *
   * These read the resolved style off the rendered control instead, which is
   * the only way to check a control the source scan is blind to. "Web" is not
   * "has a mouse": `DESKTOP_MIN` is 1084, so a 1024pt iPad gets the phone
   * layout — but a 12.9" one in landscape clears it, and so does any browser
   * window dragged wide on a touchscreen laptop. Every one of these is
   * reachable with a thumb.
   */
  const floorOfStyle = (style: Record<string, unknown>): number => {
    const min = style.minHeight ?? style.height;
    return typeof min === 'number' ? min : 0;
  };
  const floorOf = (label: string): number => floorOfStyle(styleOf(label));

  it.each([
    'New chore',
    'Show archived chores',
    'Sort by Chore',
    'Sort by Category',
    'Sort by Who',
    'Sort by Schedule',
    'Select all',
    'Select Bins',
    // The title is a link now rather than text inside a button, so it is a
    // control in its own right and has to be one you can hit.
    'Open Bins',
  ])('%s is at least MIN_TARGET tall', (label) => {
    show([chore('a', 'Bins')]);

    expect(floorOf(label)).toBeGreaterThanOrEqual(MIN_TARGET);
  });

  it('the bulk controls are too, once there is a selection', () => {
    show([chore('a', 'Bins')]);
    fireEvent.press(screen.getByLabelText('Select Bins'));

    expect(floorOf('Archive selected')).toBeGreaterThanOrEqual(MIN_TARGET);
    expect(floorOf('Clear selection')).toBeGreaterThanOrEqual(MIN_TARGET);
  });

  it('so is the Someday tick', () => {
    show([
      chore('a', 'Fix the gate', { schedule: { rule: { kind: 'unscheduled' } } } as Partial<Chore>),
    ]);

    expect(floorOf('Mark Fix the gate done')).toBeGreaterThanOrEqual(MIN_TARGET);
  });

  it('actually reads a height, rather than passing on a missing one', () => {
    // The positive control. The row *container* sets no floor — its height
    // comes from its contents — so if `floorOf` started returning a number
    // for everything, this would catch it.
    show([chore('a', 'Bins')]);

    expect(floorOfStyle(rowStyleOf('Bins'))).toBe(0);
  });
});

describe('adding the forty-sixth chore', () => {
  it('offers a way to start one', () => {
    /*
     * `AddChoreButton` sits below the desktop early return, so the screen
     * whose entire purpose is managing the library offered no way to add to
     * it — `/chore/new` was reachable only from Today or by typing the URL.
     */
    const onNew = jest.fn();
    show([chore('a', 'Bins')], jest.fn(), { onNew });

    fireEvent.press(screen.getByLabelText('New chore'));

    expect(onNew).toHaveBeenCalled();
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
