/**
 * Auth group. Redirects away if a session already exists, so the back gesture
 * cannot land somebody on the sign-in screen while signed in.
 */

import { Redirect, Stack } from 'expo-router';

import { FORM_MAX, useIsWeb } from '@/design/breakpoints';
import { useColors } from '@/design/theme';
import { useAuthStatus } from '@/stores/sessionStore';

export default function AuthLayout() {
  const status = useAuthStatus();
  const colors = useColors();
  const web = useIsWeb();

  if (status === 'signedIn') return <Redirect href="/" />;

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
