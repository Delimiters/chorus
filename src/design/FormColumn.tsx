/**
 * A form, in a column the width of a form.
 *
 * The chore editor is one column of labelled fields. At 1040 — the width the
 * `(app)` stack gives every screen so the chore *table* can use it — the label
 * sits at the far left of a field whose cursor is a hand's breadth away, which
 * is the complaint this exists for.
 *
 * A component the editor routes opt into, rather than a `contentStyle` on
 * eight `<Stack.Screen>` declarations in the layout, for three reasons:
 *
 * 1. Declared screens are hoisted to the front of expo-router's route list, so
 *    declaring `chore/new` first would have made it the stack's initial route
 *    — a reset or a `popToTop` would land on the new-chore form instead of
 *    Today.
 * 2. It keys off `useIsWeb()` rather than `useIsDesktop()`. The layout's
 *    version used `desktop`, so it did nothing between 640 and 1083pt — a
 *    half-screen browser window, or an iPad in Safari — which is squarely
 *    inside the range the bug was about.
 * 3. The layout version needed a hand-written list of the eight editor routes,
 *    a second copy of something the filesystem already says. That is the
 *    defect the rail's route table had, one route at a time.
 *
 * Phones get the children unchanged: `marginHorizontal: 'auto'` is a
 * react-native-web extension React Native proper does not support, and there
 * is nothing to centre on a 390pt screen anyway.
 */

import type { PropsWithChildren } from 'react';
import { View } from 'react-native';

import { EDITOR_MAX, useIsWeb } from '@/design/breakpoints';
import { useColors } from '@/design/theme';

export function FormColumn({ children }: PropsWithChildren) {
  const web = useIsWeb();
  const colors = useColors();

  if (!web) return <>{children}</>;

  return (
    <View
      testID="form-column"
      style={{
        flex: 1,
        width: '100%',
        maxWidth: EDITOR_MAX,
        marginHorizontal: 'auto',
        backgroundColor: colors.paper,
      }}
    >
      {children}
    </View>
  );
}
