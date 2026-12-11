/**
 * The `kind` each widget is configured under.
 *
 * WidgetKit routes two things by this string: a placed widget to its
 * configuration, and a scoped reload to the widgets that need it. So it is a
 * cross-process contract like the snapshot field names, and it lives here for
 * the same reason — `contract.test.ts` reads both these values and the Swift
 * `StaticConfiguration(kind:)` literals and fails if they stop agreeing.
 *
 * A mismatch has no symptom on either side on its own: the app asks WidgetKit
 * to reload a kind nothing is registered under, WidgetKit does nothing, and the
 * widget simply never updates when the app publishes.
 */

/** Today's plan. */
export const CHORE_WIDGET_KIND = 'ChorusWidget';

/** Your personal routine. */
export const ROUTINE_WIDGET_KIND = 'ChorusRoutineWidget';
