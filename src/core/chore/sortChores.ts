/**
 * Ordering a chore library you are managing, rather than one you are doing.
 *
 * Today sorts by what is due. This screen is the opposite question — "where is
 * the thing I want to change" — so the orders here are the ones you would sort
 * a filing cabinet by, and they are stable: equal keys keep their previous
 * relative order, so re-sorting by one column and back leaves the list as it
 * was rather than reshuffling ties.
 */

export type ChoreSort = 'title' | 'category' | 'who' | 'schedule';

export interface SortableChore {
  readonly title: string;
  /** Resolved for display — the category's name, not its id. */
  readonly categoryName: string | null;
  /** Resolved for display — a member's name, or null when nobody owns it. */
  readonly whoName: string | null;
  readonly scheduleText: string;
}

/**
 * Where a null sorts.
 *
 * Always last, in both directions. A chore with no category is not "before A"
 * or "after Z" — it is *missing* the thing being sorted by, and the useful
 * behaviour is that reversing the sort does not march the blanks up to the top
 * where they push the content you are looking for off the screen.
 */
function compareText(a: string, b: string): number {
  // `localeCompare` so "Ä" files next to "A" rather than after "Z", and so
  // case does not split the list into two alphabets. `numeric` so "Bin 2"
  // comes before "Bin 10", which is how people read them.
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

function keyOf(chore: SortableChore, by: ChoreSort): string | null {
  switch (by) {
    case 'title':
      return chore.title;
    case 'category':
      return chore.categoryName;
    case 'who':
      return chore.whoName;
    case 'schedule':
      return chore.scheduleText;
  }
}

/**
 * Sorts a copy, never the input.
 *
 * `Array.prototype.sort` mutates, and the array handed in here comes straight
 * from a TanStack Query cache — sorting it in place would reorder the cached
 * value under every other reader of that query, which is the kind of defect
 * that shows up two screens away and looks like a realtime bug.
 */
export function sortChores<T extends SortableChore>(
  chores: readonly T[],
  by: ChoreSort,
  descending = false,
): readonly T[] {
  const direction = descending ? -1 : 1;
  return [...chores].sort((a, b) => {
    const left = keyOf(a, by);
    const right = keyOf(b, by);

    /*
     * Blanks are settled before the direction is applied, so they stay last
     * both ways round. The first version multiplied the null result by the
     * direction too, which marched every uncategorised chore to the top the
     * moment you reversed the sort — pushing the rows you were looking at off
     * the screen. Caught by the test that asserts both directions, which is
     * why it asserts both.
     */
    if (left === null || right === null) {
      if (left === right) return compareText(a.title, b.title);
      return left === null ? 1 : -1;
    }

    const primary = compareText(left, right);
    // Title breaks every tie, so sorting by category gives alphabetical runs
    // within each category rather than whatever order the rows arrived in.
    if (primary !== 0) return primary * direction;
    /*
     * Unconditionally, with no special case for a title sort.
     *
     * There was one — `by === 'title' ? 0 : …` — and it was a branch that
     * could not be observed: when `by` is 'title', `left` and `right` *are*
     * the titles, so reaching here means they already compared equal and the
     * tie-break returns 0 anyway. Mutation testing found it, by removing the
     * branch and staying green. A branch no test can distinguish is a branch
     * that reads like coverage without being any.
     */
    return compareText(a.title, b.title);
  });
}
