import { matchesSearch } from './search';

describe('finding a chore by typing', () => {
  it('matches a plain substring', () => {
    expect(matchesSearch('kitch', 'Clean Kitchen')).toBe(true);
  });

  it('ignores case and stray whitespace', () => {
    expect(matchesSearch('  CLEAN   kitchen ', 'Clean Kitchen')).toBe(true);
  });

  it('matches words in any order', () => {
    /*
     * The reason this is word-wise rather than one `includes` of the whole
     * query: people type the distinctive word first. A substring match would
     * report "no such chore", which is a lie about the data rather than about
     * the typing.
     */
    expect(matchesSearch('kitchen clean', 'Clean Kitchen')).toBe(true);
  });

  it('requires every word, not any', () => {
    // "clean garage" must not surface every chore with "clean" in it.
    expect(matchesSearch('clean garage', 'Clean Kitchen')).toBe(false);
  });

  it('searches the other fields too, so a category finds its chores', () => {
    expect(matchesSearch('pets', 'Brush Witch', 'Pets')).toBe(true);
  });

  it('treats an absent field as no text, not as the word "null"', () => {
    /*
     * This passes because `join` renders null as the empty string. An earlier
     * version of the source filtered nulls out first and this test was written
     * as if it covered that filter — it did not: deleting the filter left the
     * test green, which is how the dead code was found.
     *
     * Asserted both ways round so it pins the behaviour rather than the
     * removed implementation.
     */
    expect(matchesSearch('null', 'Brush Witch', null)).toBe(false);
    expect(matchesSearch('brush', 'Brush Witch', null)).toBe(true);
  });

  it('an empty query matches everything, so the list starts whole', () => {
    expect(matchesSearch('', 'Clean Kitchen')).toBe(true);
    expect(matchesSearch('   ', 'Clean Kitchen')).toBe(true);
  });

  it('is not fuzzy', () => {
    /*
     * Deliberate. At household scale an edit-distance match surfaces three
     * things you did not mean for every one you did.
     */
    expect(matchesSearch('badroom', 'Clean Bedroom')).toBe(false);
  });
});
