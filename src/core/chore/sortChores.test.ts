import { sortChores, type SortableChore } from './sortChores';

const chore = (
  title: string,
  categoryName: string | null = null,
  whoName: string | null = null,
  scheduleText = 'Every day',
): SortableChore => ({ title, categoryName, whoName, scheduleText });

describe('ordering the chore library', () => {
  it('sorts by title', () => {
    const sorted = sortChores([chore('Vacuum'), chore('Dishes')], 'title');
    expect(sorted.map((c) => c.title)).toEqual(['Dishes', 'Vacuum']);
  });

  it('reverses when asked', () => {
    const sorted = sortChores([chore('Dishes'), chore('Vacuum')], 'title', true);
    expect(sorted.map((c) => c.title)).toEqual(['Vacuum', 'Dishes']);
  });

  it('does not mutate the array it was given', () => {
    /*
     * This array comes from a query cache. Sorting in place would reorder the
     * cached value under every other reader of that query — a defect that
     * surfaces two screens away and reads as a realtime bug.
     */
    const input = [chore('Vacuum'), chore('Dishes')];
    sortChores(input, 'title');
    expect(input.map((c) => c.title)).toEqual(['Vacuum', 'Dishes']);
  });

  it('files a missing value last in both directions', () => {
    const rows = [chore('A', null), chore('B', 'Cleaning'), chore('C', 'Admin')];

    expect(sortChores(rows, 'category').map((c) => c.title)).toEqual(['C', 'B', 'A']);
    // Reversed, the blank must NOT march to the top and push content off screen.
    expect(sortChores(rows, 'category', true).map((c) => c.title)).toEqual(['B', 'C', 'A']);
  });

  it('breaks ties by title, so each category reads alphabetically', () => {
    const rows = [chore('Vacuum', 'Cleaning'), chore('Dishes', 'Cleaning'), chore('Bins', 'Admin')];

    expect(sortChores(rows, 'category').map((c) => c.title)).toEqual(['Bins', 'Dishes', 'Vacuum']);
  });

  it('ignores case, so the list is one alphabet rather than two', () => {
    const sorted = sortChores([chore('apple'), chore('Banana'), chore('Cherry')], 'title');
    expect(sorted.map((c) => c.title)).toEqual(['apple', 'Banana', 'Cherry']);
  });

  it('sorts numbers the way people read them', () => {
    // Lexical order puts "Bin 10" before "Bin 2", which looks like a bug.
    const sorted = sortChores([chore('Bin 10'), chore('Bin 2')], 'title');
    expect(sorted.map((c) => c.title)).toEqual(['Bin 2', 'Bin 10']);
  });

  it('sorts by who, and by schedule', () => {
    const rows = [chore('A', null, 'Jake', 'Weekly'), chore('B', null, 'Emily', 'Daily')];

    expect(sortChores(rows, 'who').map((c) => c.title)).toEqual(['B', 'A']);
    expect(sortChores(rows, 'schedule').map((c) => c.title)).toEqual(['B', 'A']);
  });

  it('orders two rows that both lack the value by title', () => {
    /*
     * The ordinary case, and it had no test: the blanks test uses exactly one
     * null row, so the `left === right` arm — two uncategorised chores sorted
     * by Category, which is most of a young library — was never taken. It left
     * `src/core/chore/` at 92.5% branches against a 95% gate, so the coverage
     * job was red on merge while `verify`, lint, tsc and both jest projects
     * were green.
     */
    const rows = [chore('Vacuum', null), chore('Bins', null), chore('Dishes', null)];

    expect(sortChores(rows, 'category').map((c) => c.title)).toEqual(['Bins', 'Dishes', 'Vacuum']);
  });

  it('keeps blanks in title order when the sort is reversed', () => {
    // The `-1` arm of the same branch, and the reason blanks are settled
    // before the direction is applied: alphabetical among themselves, still
    // last overall.
    const rows = [chore('Vacuum', null), chore('Bins', null), chore('Admin', 'Admin')];

    expect(sortChores(rows, 'category', true).map((c) => c.title)).toEqual([
      'Admin',
      'Bins',
      'Vacuum',
    ]);

    // Both arms of the blank comparison: with the valued row first, the
    // comparator is asked the same question the other way round.
    const flipped = [chore('Admin', 'Admin'), chore('Vacuum', null), chore('Bins', null)];
    expect(sortChores(flipped, 'category', true).map((c) => c.title)).toEqual([
      'Admin',
      'Bins',
      'Vacuum',
    ]);
  });

  it('leaves two equal titles alone rather than tie-breaking on themselves', () => {
    /*
     * `by === 'title' ? 0` — the arm that stops the comparator recursing into
     * the same comparison. Two titles equal under `{ sensitivity: 'base' }`
     * are a genuine tie, and the sort has to be stable through it rather than
     * reordering by something it has already compared.
     */
    const rows = [chore('Dishes', 'Z'), chore('dishes', 'A')];

    // Equal keys, so input order stands: `Array.sort` is stable.
    expect(sortChores(rows, 'title').map((c) => c.categoryName)).toEqual(['Z', 'A']);
  });
});
