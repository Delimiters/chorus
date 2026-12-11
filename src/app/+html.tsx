/**
 * The HTML shell for the web build. Web only — expo-router never bundles this
 * into the native app.
 *
 * It exists because the export's default shell emits `<title></title>`, so
 * every tab and every bookmark read as a bare URL. On a phone the app has an
 * icon and a name; in a browser the title *is* the name, and Emily is the
 * person who has it open in a tab all day.
 */

import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        {/*
          `shrink-to-fit=no` and no `user-scalable=no`: pinch-zoom stays
          available, because this is the build that exists for somebody whose
          hands hurt and who may well want the text bigger.
        */}
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>Chorus</title>
        <meta name="description" content="The household chore list." />
        {/*
          Matches the paper and ink grounds in `tokens.ts`, so the browser
          chrome and the standalone title bar do not frame the app in white.
        */}
        <meta name="theme-color" content="#F3F2EE" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#121219" media="(prefers-color-scheme: dark)" />
        {/*
          Required: react-native-web renders scrolling containers, and without
          this the body scrolls as well, which gives the whole app a second
          scrollbar and a rubber-band at the wrong level.
        */}
        <ScrollViewStyleReset />
      </head>
      <body>{children}</body>
    </html>
  );
}
