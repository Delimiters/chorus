/**
 * The static HTML shell, pinned to the design tokens it has to repeat.
 *
 * `src/app/+html.tsx` is emitted at export time with no React and no theme
 * context, so it cannot import a colour — it has to write the hex. That is a
 * duplicated constant, which is the exact shape of the `SIDEBAR_WIDTH` /
 * `RAIL_WIDTH` defect a review found one round earlier: two copies of a number
 * that must agree, with nothing making them.
 *
 * So the file is read and compared against the real palette. Changing
 * `palette.light.paper` without changing the shell now fails here, rather than
 * showing up as a flash of the old colour on every cold load.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { palette } from './tokens';

const SHELL = readFileSync(join(__dirname, '..', 'app', '+html.tsx'), 'utf8');

const hexesAfter = (pattern: RegExp): string[] =>
  [...SHELL.matchAll(pattern)].map(([, hex]) => (hex ?? '').toUpperCase());

describe('the colours the web shell paints before React boots', () => {
  it('reads the shell at all', () => {
    // The failure mode of a file-reading test: a wrong path, an empty string,
    // and two green ticks that mean the comparison never happened.
    expect(SHELL).toContain('<title>Chorus</title>');
    expect(SHELL.length).toBeGreaterThan(500);
  });

  it('uses the real paper colours for the pre-boot background', () => {
    expect(hexesAfter(/background-color:\s*(#[0-9A-Fa-f]{6})/g)).toEqual([
      palette.light.paper.toUpperCase(),
      palette.dark.paper.toUpperCase(),
    ]);
  });

  it('uses them for the browser chrome too', () => {
    // `theme-color` frames the app in the OS and in a standalone window; a
    // stale value there is the same mismatch one layer out.
    expect(hexesAfter(/name="theme-color"\s+content="(#[0-9A-Fa-f]{6})"/g)).toEqual([
      palette.light.paper.toUpperCase(),
      palette.dark.paper.toUpperCase(),
    ]);
  });

  it('keeps pinch-zoom available', () => {
    /*
     * This build exists for somebody whose hands hurt and who may well want
     * the text bigger. `user-scalable=no` is the one viewport setting that
     * would take that away, and it is the one people copy in by habit.
     */
    const viewport = /name="viewport"\s+content="([^"]+)"/.exec(SHELL)?.[1] ?? '';

    // Read off the meta, not the whole file — the first version searched the
    // source and failed on the *comment* above the meta, which says in words
    // that `user-scalable=no` is not set.
    expect(viewport).toContain('width=device-width');
    expect(viewport).not.toContain('user-scalable=no');
    expect(viewport).not.toContain('maximum-scale');
  });
});
