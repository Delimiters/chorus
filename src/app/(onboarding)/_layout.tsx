/**
 * Onboarding group: signed in, but not yet in a household.
 *
 * Guards both directions — no session sends you to auth, and having a household
 * already sends you to the app.
 */

import { Redirect, Stack } from 'expo-router';

import { useBootstrapHousehold } from '@/data/hooks/useHousehold';
import { LoadingState } from '@/design/components';
import { FORM_MAX, useIsWeb } from '@/design/breakpoints';
import { useColors } from '@/design/theme';
import { useAuthStatus } from '@/stores/sessionStore';

export default function OnboardingLayout() {
  const status = useAuthStatus();
  const colors = useColors();
  const web = useIsWeb();
  const { resolved, hasHousehold } = useBootstrapHousehold();

  if (status === 'loading') return <LoadingState />;
  if (status === 'signedOut') return <Redirect href="/sign-in" />;
  if (!resolved) return <LoadingState />;
  if (hasHousehold) return <Redirect href="/(app)/(tabs)" />;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        /*
         * A column, not the whole window. `marginHorizontal: 'auto'` is a
         * react-native-web extension that React Native proper does not
         * support, which is why it is behind `web` rather than applied
         * unconditionally.
         */
        contentStyle: web
          ? {
              backgroundColor: colors.paper,
              width: '100%',
              maxWidth: FORM_MAX,
              marginHorizontal: 'auto',
            }
          : { backgroundColor: colors.paper },
      }}
    />
  );
}
