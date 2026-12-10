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
});
