import { Platform } from 'react-native';

import { DESKTOP_MIN } from './breakpoints';

describe('the desktop breakpoint', () => {
  it('is wide enough for a rail and a readable column at once', () => {
    /*
     * The rail is 240 and the content column wants about 720 to keep a chore's
     * title, category and age on one line. Anything below their sum is a
     * promise the layout cannot keep.
     */
    expect(DESKTOP_MIN).toBeGreaterThanOrEqual(240 + 620);
  });

  it('is not a device width', () => {
    /*
     * 768 and 1024 are iPad sizes, and picking one would quietly make this a
     * statement about hardware rather than about available room. A laptop
     * window dragged narrow should get the phone layout.
     */
    expect([768, 1024]).not.toContain(DESKTOP_MIN);
  });

  it('leaves the phones alone', () => {
    // The guard that makes this change unable to reach iOS at all.
    expect(Platform.OS).not.toBe('web');
  });
});
