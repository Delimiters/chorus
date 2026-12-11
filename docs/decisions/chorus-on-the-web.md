# Chorus on a laptop

Emily's hands hurt using the phone, and she was considering buying an iPad.
Jake: *"I was thinking we could deploy a website and she could manage things
from there on a laptop."*

## It already ran

No port, no rewrite, no second codebase. `npx expo export --platform web`
produced every route, served clean, signed in against production and rendered
the real Today screen — thirty chores, subtasks, categories, overdue counts —
with **zero console errors**.

That is not luck. `react-native-web` and `react-dom` were already dependencies,
`web.output` was already `"static"`, `authStorage.ts` already branched to a
`webStorage` on `Platform.OS === 'web'`, and `widgetAvailable` was already
`Platform.OS === 'ios' && bridge !== null`. The iOS-only surfaces — the widget
bridge, the Live Activity — are behind guards that web simply takes the other
side of.

The engine helped more than anything: `src/core` is pure TypeScript with no
`Date`, no React and no Supabase, so the half of this app that holds the actual
rules was never platform-specific to begin with.

## Why not the iPad

Worth writing down, because it was the obvious answer and it is the worse one.

`supportsTablet` is `false`, so Chorus on an iPad today runs letterboxed in a
phone-sized window. Making it genuinely good there needs **the same responsive
layout work** the web needs — and at the end of it the device is still touch,
still held, and costs money. A laptop she already owns adds a keyboard and a
trackpad, which is the part that actually answers "my hands hurt".

Both paths need one piece of work. Only one of them needs new hardware.

## What is deployed

A static export on Vercel. `vercel.json` sets the build command and output
directory, four rewrites so `/chore/<uuid>` resolves to the `[id].html` that
expo-router emits, immutable caching for the fingerprinted bundle, and four
security headers.

Nothing secret ships. The bundle carries `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
which is designed to be public — row-level security is what actually protects
the data, exactly as on the phones. (A grep for a service-role key found one
match for `sb_secret`, which turned out to be supabase-js's own prefix-checking
code. Worth the check; worth recording that it was a false positive so the next
person does not re-run it in alarm.)

## The thing that changed when this went public

On sideloaded phones the account password being literally `password` was
unreachable by anyone. A public URL ends that: the login form is now on the
internet, and the only thing between it and the household's data is a password
in every wordlist ever assembled.

Jake was asked before anything was deployed and chose to ship now and change
the passwords after. That is recorded here rather than argued again — it is his
data and his call, and the risk is a few days of exposure on a chore list, not
a bank. **If you are reading this and the passwords are still weak, that is the
open item.**

## What this does *not* yet fix

The layout is a phone at 1440px: rows stretch the full width with the title
stranded at the left margin and the metadata far off at the right. It is
usable, readable, and not yet *easier*.

The screenshot that proves the app works also says what the real problem is:
**"2 of 32" today, and "Emily has 40 of 45 left."** Forty-five chores is why
the phone hurts, hands aside — and widening a phone layout does nothing for it.
What a laptop should earn is the things a phone cannot do at all:

- a list that uses the width — several chores legible at once without scrolling
- selecting many and acting on them together, rather than one sheet at a time
- editing in place instead of opening a screen per chore
- keyboard navigation, which is the specific thing that spares the hands

That is a separate piece of work, deliberately after this one. This PR is the
foundation: a URL that works, so the question becomes what to build on it.
