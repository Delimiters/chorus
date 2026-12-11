/**
 * The committed reference to Expo's web type augmentations.
 *
 * Deleting `types/expo-web.d.ts` breaks nothing on any machine that has run
 * the app — Expo's generated, git-ignored `expo-env.d.ts` carries the same
 * reference — and breaks `tsc` on every CI runner, which has no such file.
 * That asymmetry cost this branch a red "Typecheck & lint" on every commit
 * while `npm run verify` reported 0 locally each time.
 *
 * A test rather than a comment, because the failure is invisible from the
 * machine that causes it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const REFERENCE = join(__dirname, '..', '..', 'types', 'expo-web.d.ts');

describe('the web type augmentations', () => {
  it('are referenced from a file that is committed', () => {
    expect(existsSync(REFERENCE)).toBe(true);
    expect(readFileSync(REFERENCE, 'utf8')).toContain('<reference types="expo/types" />');
  });

  it('are what makes `hovered` a real prop', () => {
    // The thing the reference buys: `expo/types/react-native-web.d.ts` adds
    // `hovered` to `PressableStateCallbackType`, which the side rail and the
    // chore table are built on. If this ever moves, the error arrives as a
    // typecheck failure in CI and nowhere else.
    const augmentation = join(
      __dirname,
      '..',
      '..',
      'node_modules',
      'expo',
      'types',
      'react-native-web.d.ts',
    );
    expect(existsSync(augmentation)).toBe(true);
    expect(readFileSync(augmentation, 'utf8')).toContain('hovered');
  });
});
