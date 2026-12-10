/**
 * The desktop side rail.
 *
 * Replaces the bottom tab bar when there is room for it, and does two things
 * the tab bar could not. It puts the four primary destinations where a pointer
 * already is rather than a mile south of it — and it surfaces the five screens
 * that were only reachable by opening House and scrolling: Chores, the chart,
 * Categories, Stats and Settings.
 *
 * That second part matters more than it sounds. Emily's complaint is about
 * *managing* chores, and "All chores" was a button inside a tab, two taps and a
 * scroll from anywhere. On a laptop it is a destination.
 *
 * This renders as the navigator's `tabBar`, so routing is untouched: the same
 * four screens, the same state, the same `jumpTo`. Only the chrome differs.
 */

import { usePathname, useRouter } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { useTheme } from '@/design/theme';
import { radius, space, type } from '@/design/tokens';

export const SIDEBAR_WIDTH = 240;

/**
 * How wide the content column is allowed to get.
 *
 * 1040 holds a chore's title, its category and its age without the middle
 * opening into dead space, and is close to the 90-ish characters that
 * typography has settled on as the point where the eye starts losing the line.
 * Wider than a prose measure because these are rows with a right-hand edge
 * that has to stay findable, not paragraphs.
 */
export const CONTENT_MAX = 1040;

/**
 * The four that are tabs on a phone.
 *
 * Listed here by route rather than read off the tab navigator's state, because
 * this rail lives *above* the navigator now — see the note on `Sidebar`. The
 * `/` entry is Today, which is the tab group's index.
 */
const PRIMARY = [
  { href: '/', label: 'Today' },
  { href: '/upcoming', label: 'Upcoming' },
  { href: '/notes', label: 'Notes' },
  { href: '/house', label: 'House' },
] as const;

/** The screens that are not tabs, in the order they are worth reaching. */
const SECONDARY = [
  { href: '/chores', label: 'All chores' },
  { href: '/chart', label: 'Chore chart' },
  { href: '/categories', label: 'Categories' },
  { href: '/stats', label: 'Last four weeks' },
  { href: '/settings', label: 'Settings' },
] as const;

function NavRow({
  label,
  active,
  badge,
  onPress,
}: {
  label: string;
  active: boolean;
  badge?: string | null | undefined;
  onPress: () => void;
}) {
  const { colors } = useTheme();

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ hovered }: { hovered?: boolean }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingVertical: space.sm,
          paddingHorizontal: space.md,
          borderRadius: radius.md,
          // Hover is the affordance a tab bar never needed and a rail does:
          // nothing here looks pressable until the pointer is over it.
          backgroundColor: active
            ? colors.rule
            : hovered === true
              ? colors.inkASoft
              : 'transparent',
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          ...type.body,
          flex: 1,
          color: active ? colors.text : colors.textMuted,
          fontWeight: active ? '700' : '500',
        }}
      >
        {label}
      </Text>
      {badge !== undefined && badge !== null ? (
        <View
          style={{
            minWidth: 18,
            paddingHorizontal: 5,
            paddingVertical: 1,
            borderRadius: radius.pill,
            backgroundColor: colors.overprint,
            alignItems: 'center',
          }}
        >
          <Text style={{ ...type.mono, fontSize: 11, color: colors.surface }}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * @param noteBadge the unseen-notes count, passed in rather than fetched.
 *
 * The layout above already holds it, and a rail in `features/shell` reaching
 * into `features/notes` is the import the lint rule forbids — features must
 * not depend on each other. Passing it down also keeps this component free of
 * queries, so it renders from props alone.
 */
export function Sidebar({ noteBadge }: { noteBadge: string | null }) {
  const { colors } = useTheme();
  const router = useRouter();
  const pathname = usePathname();

  /*
   * Active state comes from the path, not from navigator state.
   *
   * This rail began as the tab bar itself, via `tabBarPosition: 'left'` —
   * tidy, because it changed nothing about routing. It was also wrong:
   * Chores, the chart, Categories, Stats and Settings are pushed routes
   * *outside* the tab group, so opening one covered the tab navigator and
   * took the rail with it. Clicking "All chores" made the navigation vanish.
   *
   * The detail routes are listed explicitly rather than matched by prefix.
   * `startsWith` looks like it would handle them and does not: the list route
   * is plural and the detail route is singular, so `/chore/abc` does not begin
   * with `/chores` — and for one review round the whole rail simply went dark
   * the moment you opened a chore, on the screen this feature exists for.
   */
  const OWNS: Record<string, readonly string[]> = {
    '/notes': ['/note/'],
    '/chores': ['/chore/'],
    '/categories': ['/category/'],
  };

  const isActive = (href: string): boolean => {
    if (href === '/') return pathname === '/' || pathname === '/index';
    if (pathname === href) return true;
    return (OWNS[href] ?? []).some((prefix) => pathname.startsWith(prefix));
  };

  return (
    <View
      style={{
        width: SIDEBAR_WIDTH,
        backgroundColor: colors.paper,
        borderRightWidth: 1,
        borderRightColor: colors.rule,
      }}
    >
      <ScrollView contentContainerStyle={{ padding: space.md, gap: space.xs }}>
        <Text
          style={{
            ...type.title,
            color: colors.text,
            paddingHorizontal: space.md,
            paddingTop: space.sm,
            paddingBottom: space.lg,
          }}
        >
          Chorus
        </Text>

        {PRIMARY.map(({ href, label }) => (
          <NavRow
            key={href}
            label={label}
            active={isActive(href)}
            badge={href === '/notes' ? noteBadge : undefined}
            onPress={() => router.navigate(href)}
          />
        ))}

        <View
          style={{
            height: 1,
            backgroundColor: colors.rule,
            marginVertical: space.md,
            marginHorizontal: space.md,
          }}
        />

        <Text
          style={{
            ...type.label,
            color: colors.textFaint,
            paddingHorizontal: space.md,
            paddingBottom: space.xs,
          }}
        >
          Manage
        </Text>

        {SECONDARY.map(({ href, label }) => (
          <NavRow
            key={href}
            label={label}
            active={isActive(href)}
            /*
             * `navigate`, not `push`. Pushing stacked a new screen each time,
             * so clicking Settings three times meant three presses of the
             * browser's Back button to leave it — a rail is a destination
             * switcher, not a trail.
             */
            onPress={() => router.navigate(href)}
          />
        ))}
      </ScrollView>
    </View>
  );
}
