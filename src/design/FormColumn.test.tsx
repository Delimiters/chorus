/**
 * The form column, and — more importantly — that every editor route uses it.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { FormColumn } from './FormColumn';
import { EDITOR_MAX } from './breakpoints';
import { ThemeProvider } from './theme';

/*
 * What the mocked `react-native` reports. `var`, because `jest.mock` is
 * hoisted above the imports and the factory closes over this binding.
 */
// eslint-disable-next-line no-var
var env = { os: 'ios' };

jest.mock('react-native', () => {
  const actual = jest.requireActual<typeof import('react-native')>('react-native');
  const platform = Object.create(actual.Platform as object) as object;
  Object.defineProperty(platform, 'OS', { get: () => env.os });
  return new Proxy(actual, {
    get(target, prop, receiver) {
      if (prop === 'Platform') return platform;
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
});

const shown = () =>
  render(
    <ThemeProvider>
      <FormColumn>
        <Text>The form</Text>
      </FormColumn>
    </ThemeProvider>,
  );

afterEach(() => {
  env.os = 'ios';
});

describe('the column an editor renders in', () => {
  it('caps its width on web', () => {
    env.os = 'web';
    shown();

    const style = screen.getByTestId('form-column').props.style as Record<string, unknown>;
    expect(style.maxWidth).toBe(EDITOR_MAX);
    expect(style.marginHorizontal).toBe('auto');
  });

  it('adds no wrapper at all on a phone', () => {
    /*
     * Not merely "no maxWidth". `marginHorizontal: 'auto'` is a
     * react-native-web extension React Native proper does not support, and an
     * extra flex container around every editor is a layout risk on the
     * platform this app actually ships on.
     */
    env.os = 'ios';
    shown();

    const style = screen.getByText('The form').parent?.props.style as
      Record<string, unknown> | undefined;
    expect(style?.maxWidth).toBeUndefined();
  });

  it('renders its children either way', () => {
    env.os = 'web';
    shown();
    expect(screen.getByText('The form')).toBeTruthy();
  });
});

/*
 * The guard that matters.
 *
 * The first version of this fix listed the eight editor routes by hand in
 * `(app)/_layout.tsx` — a second copy of something the filesystem already
 * says, which is the defect the rail's route table had and which
 * `Sidebar.test.tsx` fixed by reading the directory. Adding
 * `src/app/(app)/member/[id].tsx` would have left that editor silently
 * rendering at 1040pt, one route at a time.
 */
describe('every editor route on disk', () => {
  const APP = join(__dirname, '..', 'app', '(app)');

  /** The route groups whose screens are forms rather than lists. */
  const EDITOR_GROUPS = ['chore', 'note', 'category', 'routine'];

  const routeFiles = EDITOR_GROUPS.flatMap((group) =>
    readdirSync(join(APP, group))
      .filter((name) => name.endsWith('.tsx') && !name.includes('.test.'))
      .map((name) => [`${group}/${name}`, join(APP, group, name)] as const),
  );

  it('finds the routes, so this cannot pass by scanning nothing', () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(8);
  });

  it.each(routeFiles)('%s renders inside a FormColumn', (_name, file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const source = (require('node:fs') as typeof import('node:fs')).readFileSync(file, 'utf8');
    expect(source).toContain('<FormColumn>');
  });
});
