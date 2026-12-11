/**
 * The authenticated app.
 *
 * Refuses to render without BOTH a session and an active household. That is the
 * structural guarantee replacing the previous implementation's disconnected
 * singletons: no screen inside here can be reached with an ambiguous "who am I,
 * which household" answer. See docs/POSTMORTEM-SWIFT.md #6.
 */

import { Redirect, Stack } from 'expo-router';
import { useEffect } from 'react';

import { useBootstrapHousehold } from '@/data/hooks/useHousehold';
import { useRealtimeHousehold } from '@/data/hooks/useRealtime';
import { useReminderSync } from '@/data/hooks/useReminders';
import { useWidgetSync } from '@/data/hooks/useWidget';
import { usePushRegistration } from '@/data/hooks/usePushRegistration';
import { useReminderPolicy, useReminderStore } from '@/stores/reminderStore';
import { LoadingState } from '@/design/components';
import {
  columnContentStyle,
  CONTENT_MAX,
  EDITOR_MAX,
  useIsDesktop,
  useIsWeb,
} from '@/design/breakpoints';
import { Sidebar } from '@/features/shell/Sidebar';
import { View } from 'react-native';
import { useNoteBadge } from '@/features/notes/useUnseenNotes';
import { useColors } from '@/design/theme';
import { useActiveHouseholdId, useAuthStatus } from '@/stores/sessionStore';
import { useViewStore } from '@/stores/viewStore';
import { useNoteSeenStore } from '@/stores/noteSeenStore';
import { useRoutineStore } from '@/stores/routineStore';

/**
 * The screens in this group that are forms rather than lists.
 *
 * Kept beside the layout that applies it, because `contentStyle` is a
 * stack-wide option and this is the only place that can narrow one screen.
 */
const EDITOR_ROUTES = [
  'chore/new',
  'chore/[id]',
  'note/new',
  'note/[id]',
  'category/new',
  'category/[id]',
  'routine/new',
  'routine/[id]',
] as const;

export default function AppLayout() {
  const status = useAuthStatus();
  const householdId = useActiveHouseholdId();
  const colors = useColors();
  const { resolved, hasHousehold } = useBootstrapHousehold();

  /**
   * Both of these live here rather than on a screen: one channel and one
   * notification queue per session, not one per tab. Hooks run before the
   * guards below return, which is required — a conditional hook is not a hook —
   * and both no-op until there is a household to watch.
   */
  const hydrateReminders = useReminderStore((s) => s.hydrate);
  useEffect(() => {
    void hydrateReminders();
  }, [hydrateReminders]);

  // The grouping preference, read once per session for the same reason.
  const hydrateView = useViewStore((s) => s.hydrate);
  useEffect(() => {
    void hydrateView();
  }, [hydrateView]);

  // Which half of the Today tab you were last on, and how routines are shown.
  const hydrateRoutines = useRoutineStore((s) => s.hydrate);
  useEffect(() => {
    void hydrateRoutines();
  }, [hydrateRoutines]);

  const hydrateNotesSeen = useNoteSeenStore((s) => s.hydrate);
  useEffect(() => {
    void hydrateNotesSeen();
  }, [hydrateNotesSeen]);

  const desktop = useIsDesktop();
  /*
   * Whether the window can be resized at all, which is a different question
   * from whether it is wide right now — see `isWeb`. This one decides the
   * shape of the tree and so must not change while the app runs.
   */
  const web = useIsWeb();

  const reminderPolicy = useReminderPolicy();
  useRealtimeHousehold();
  useReminderSync({ policy: reminderPolicy });
  /*
   * After `useReminderSync`, which is what asks for permission. This only
   * reads the answer, so ordering it second means the first launch registers
   * on the same pass that the prompt is granted rather than the next one.
   */
  usePushRegistration();
  /*
   * The home-screen widget and the Live Activity.
   *
   * Here rather than on the plan screen, because both have to stay right while
   * the app is nowhere near that tab — and a tick made from the lock screen has
   * to be replayed on *any* foreground, not only one that happens to land on
   * Today.
   */
  useWidgetSync();

  if (status === 'loading') return <LoadingState />;
  if (status === 'signedOut') return <Redirect href="/sign-in" />;
  if (!resolved) return <LoadingState label="Loading your household" />;
  if (!hasHousehold) return <Redirect href="/welcome" />;
  // Selected on the next tick after the list resolves.
  if (householdId === null) return <LoadingState />;

  const stack = (
    <Stack
      screenOptions={{
        headerShown: false,
        /*
         * A reading column rather than the whole window.
         *
         * At 1440 the rows ran the full width, which put a chore's title at
         * the far left and its category and age at the far right with a hand's
         * breadth of nothing between — the eye has to travel the whole way to
         * pair them up.
         */
        contentStyle: columnContentStyle(colors.paper, { web: desktop, max: CONTENT_MAX }),
      }}
    >
      {/*
        The editors are forms, and a form wants a much narrower column than a
        table does.
        
        `FORM_MAX` was introduced for the sign-in screen and applied only
        there, which fixed the screen used twice ever and left the chore
        editor — used every day — running its single column of labelled fields
        1040pt wide. `EDITOR_MAX` rather than `FORM_MAX` because an editor is
        a different shape from a sign-in box: at 420 the twenty-odd category
        chips wrapped onto seven rows where they had taken three.
        
        Listed per route because `contentStyle` is a stack-wide option and
        these are the only screens in the group that are forms.
      */}
      {EDITOR_ROUTES.map((name) => (
        <Stack.Screen
          key={name}
          name={name}
          options={{
            contentStyle: columnContentStyle(colors.paper, { web: desktop, max: EDITOR_MAX }),
          }}
        />
      ))}
    </Stack>
  );

  /*
   * The phones keep the tree they have always had: the Stack, and nothing
   * around it. There is no breakpoint to cross on a phone, so there is nothing
   * to gain from the wrapper and a regression to risk by adding one.
   */
  if (!web) return stack;

  return <WebShell desktop={desktop}>{stack}</WebShell>;
}

/**
 * The rail, and the one tree it lives in.
 *
 * Two things are load-bearing here, both learned the hard way.
 *
 * **The rail is above the Stack, not inside the tab group.** It began as the
 * tab bar itself, via `tabBarPosition: 'left'` — tidy, because it changed
 * nothing about routing. It was also wrong: Chores, the chart, Categories,
 * Stats and Settings are pushed routes *outside* the tab group, so opening one
 * covered the tab navigator and took the rail with it. Clicking "All chores"
 * made the navigation vanish.
 *
 * **The wrapper is always here, and only the rail comes and goes.** Returning
 * a bare `<Stack>` below the breakpoint and a `<View><Sidebar/><Stack/></View>`
 * above it reads fine and loses your work: React reconciles by type and
 * position, so changing the root across the breakpoint unmounts the navigator
 * and mounts a fresh one at the initial route. Dragging a 1200pt window down
 * to 900 — or opening devtools, or going split-screen, all of which fire the
 * same resize — threw away a half-typed chore with no warning. Keeping the
 * `View` as the root the whole time makes crossing the breakpoint a re-render.
 *
 * It is also a component rather than inline JSX for a second reason:
 * `useNoteBadge` must not run before the household resolves — `useUnseenNotes`
 * records that as a load-bearing invariant, held by the guards in `AppLayout`
 * — and a hook cannot be called after an early return. Rendering a child
 * below the guards is how the call gets to be below them.
 *
 * It does *not* stop iOS computing the badge, and an earlier version of this
 * comment claimed it did. The tab bar needs the same number, so
 * `(tabs)/_layout.tsx` calls `useNoteBadge()` on every platform and always
 * has. What moving it here fixes is the ordering, not the subscription.
 */
function WebShell({ desktop, children }: { desktop: boolean; children: React.ReactNode }) {
  const colors = useColors();
  /*
   * Held here so the rail can show it without `features/shell` importing
   * `features/notes` — features must not depend on each other, and the lint
   * rule says so.
   */
  const badge = useNoteBadge();

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.paper }}>
      {desktop ? <Sidebar noteBadge={badge} /> : null}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}
