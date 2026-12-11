/// <reference types="expo/types" />

/*
 * The web type augmentations, in a file that is actually committed.
 *
 * Expo generates `expo-env.d.ts` with this same reference and instructs you to
 * git-ignore it, so it exists on every machine that has ever run the app and
 * on no CI runner. `expo/types/react-native-web.d.ts` is what adds `hovered`
 * to `PressableStateCallbackType` — the hover affordance the side rail and the
 * chore table are built on — so `tsc` passed locally and failed in CI on every
 * commit of the desktop work, with `npm run verify` reporting 0 each time.
 *
 * Two lessons, both recorded in `docs/decisions`: a green local `verify` is not
 * a green build, and a generated file that is git-ignored is a difference
 * between machines by construction.
 */
