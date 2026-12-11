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

const BACKGROUND = `
  body { background-color: #F3F2EE; }
  @media (prefers-color-scheme: dark) {
    body { background-color: #121219; }
  }
`;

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
        {/*
          Paper before React mounts.

          Nothing in the tree paints a background until the bundle has booted
          and the theme has resolved, so the first paint is the browser's
          white — a flash on every cold load, and a bright one against the
          dark theme. These are `colors.paper` from `tokens.ts` for each
          ground; they are duplicated here rather than imported because this
          file is static HTML emitted at export time, with no theme context to
          read. The `theme-color` metas above carry the same two values.
        */}
        <style dangerouslySetInnerHTML={{ __html: BACKGROUND }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
