/**
 * Finding one chore among forty-five.
 *
 * The phone has no search on the chore list, which is survivable at ten chores
 * and the main reason the list is painful at forty-five. This is the matching
 * rule, kept in `core` so it is pure, testable and shared by whatever renders
 * it.
 */

/** Fold case and collapse runs of whitespace, so "  Clean  KITCHEN " matches. */
function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Does every word in the query appear somewhere in the haystack?
 *
 * Word-wise rather than substring, so "kitchen clean" finds "Clean Kitchen".
 * Typing words in the order they happen to come to mind is how people search
 * their own lists, and a plain `includes` of the whole query would fail that —
 * which reads as "the chore isn't there" rather than "you typed it backwards".
 *
 * Deliberately not fuzzy. A household has tens of chores, not thousands, and
 * an edit-distance match that surfaces "Clean Bedroom" for "clean badrom" also
 * surfaces three things you did not mean for every one you did.
 */
export function matchesSearch(query: string, ...fields: readonly (string | null)[]): boolean {
  const words = normalise(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;

  /*
   * No `.filter(f => f !== null)` here, though an earlier version had one and
   * a test that appeared to cover it. `Array.prototype.join` renders null and
   * undefined as the empty string rather than as "null", so the filter was
   * dead code and the test passed for a reason unrelated to what it claimed.
   * Caught by mutation: deleting the filter changed nothing.
   */
  const haystack = normalise(fields.join(' '));
  return words.every((word) => haystack.includes(word));
}
