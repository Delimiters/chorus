/**
 * The app and the widget are two processes that never share a type.
 *
 * JavaScript writes the snapshot; Swift reads it. JavaScript starts the Live
 * Activity; Swift renders it. Nothing in either toolchain checks that the two
 * agree about a single field name — and when they disagree, Swift's
 * `try? JSONDecoder().decode(…)` returns nil and the widget silently shows its
 * "never been told" state forever. No crash, no log, nothing to find.
 *
 * So these read the Swift source and compare. Not elegant; it is the only thing
 * standing between a renamed field and a widget that quietly stops working.
 * Same approach as `src/core/text/limits.test.ts`, which reads the DDL.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { CHORE_WIDGET_KIND, ROUTINE_WIDGET_KIND } from './kinds';
import { routineWidgetSnapshot } from './routineSnapshot';
import { widgetSnapshot, type WidgetSnapshot } from './snapshot';

const repo = join(__dirname, '..', '..', '..');
const read = (...parts: readonly string[]) => readFileSync(join(repo, ...parts), 'utf8');

/**
 * Swift with its comments removed.
 *
 * Needed because the comments *describe* the mistakes being guarded against,
 * by name. A test looking for `dateDecodingStrategy` in the source found it in
 * the paragraph explaining why it is not there any more — the same trap as
 * `limits.test.ts`, where an English sentence mentioning another table made a
 * DDL search read the wrong one.
 */
const code = (...parts: readonly string[]) =>
  read(...parts)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

const WIDGET_SNAPSHOT = 'targets/plan/Snapshot.swift';
const WIDGET_TICK = 'targets/plan/TickIntent.swift';
const WIDGET_ATTRIBUTES = 'targets/plan/PlanActivityAttributes.swift';
const MODULE = 'modules/widget-bridge/ios/WidgetBridgeModule.swift';
const MODULE_ATTRIBUTES = 'modules/widget-bridge/ios/PlanActivityAttributes.swift';
const WIDGET_BUNDLE = 'targets/plan/ChorusWidget.swift';
const ROUTINE_SNAPSHOT = 'targets/plan/RoutineSnapshot.swift';
const ROUTINE_TICK = 'targets/plan/RoutineTickIntent.swift';
const ROUTINE_WIDGET = 'targets/plan/RoutineWidget.swift';
/** The tap hold and the two pairs of queues, shared by both widgets. */
const TAP_QUEUES = 'targets/plan/TapQueues.swift';

/**
 * Swift property names declared in a `struct`, in source order.
 *
 * Deliberately crude — it reads `let x:` and `var x:` lines and nothing else.
 * A parser would be the wrong trade here: the thing being guarded is a list of
 * eight names, and a regex that fails loudly beats a parser that handles Swift
 * generics.
 */
const propertiesOf = (source: string, structName: string): readonly string[] => {
  const start = source.indexOf(`struct ${structName}`);
  if (start < 0) throw new Error(`no struct ${structName} in that file`);

  const open = source.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`unbalanced braces reading ${structName}`);

  const body = source.slice(open, end);
  // Skip anything inside a nested struct: `Snapshot.Row` is checked separately.
  const withoutNested = body.replace(/(public )?struct \w+[^{]*\{[\s\S]*?\n {4}\}/g, '');

  return [...withoutNested.matchAll(/^\s*(?:let|var) (\w+):/gm)].map((m) => m[1] as string);
};

/**
 * Swift property names *and their declared types*, in source order.
 *
 * Names alone were not enough, and the gap was not hypothetical: `writtenAt`
 * was declared `Date` with `dateDecodingStrategy = .iso8601`, while JavaScript
 * sends `new Date().toISOString()` — which always carries three fractional
 * digits. Foundation's `.iso8601` has no `.withFractionalSeconds`, so it
 * rejected *every* snapshot, `load()` returned nil forever, and the widget
 * showed "Open Chorus" permanently with nothing logged on either side. The
 * field names matched perfectly throughout.
 */
const typesOf = (source: string, structName: string): Readonly<Record<string, string>> => {
  const start = source.indexOf(`struct ${structName}`);
  if (start < 0) throw new Error(`no struct ${structName} in that file`);

  const open = source.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const body = source.slice(open, end);
  const withoutNested = body.replace(/(public )?struct \w+[^{]*\{[\s\S]*?\n {4}\}/g, '');

  const types: Record<string, string> = {};
  for (const match of withoutNested.matchAll(/^\s*(?:let|var) (\w+): *([\w?[\].]+)/gm)) {
    types[match[1] as string] = match[2] as string;
  }
  return types;
};

describe('the snapshot the widget reads', () => {
  const swift = read(WIDGET_SNAPSHOT);

  it('declares exactly the fields this module writes', () => {
    const sample: WidgetSnapshot = widgetSnapshot([], '2026-10-22' as never, {}, 'now');

    expect(propertiesOf(swift, 'Snapshot')).toEqual(Object.keys(sample));
  });

  it('declares exactly the row fields this module writes', () => {
    const sample = widgetSnapshot(
      [
        {
          position: 1,
          addedBy: null,
          item: {
            occurrenceKey: 'k',
            choreTitle: 't',
            status: 'due',
            assignee: { kind: 'anyone' },
          } as never,
        },
      ],
      '2026-10-22' as never,
      {},
      'now',
    );

    expect(propertiesOf(swift, 'Row')).toEqual(Object.keys(sample.rows[0] as object));
  });

  it('types every field the way JSON actually arrives', () => {
    /*
     * Every one of these is `String`, `Int`, `Bool` or an array of them —
     * nothing that needs a decoding strategy. A `Date` here is the specific
     * failure described on `typesOf` above: it type-checks on both sides, the
     * field names agree, and the whole document silently fails to decode.
     */
    expect(typesOf(swift, 'Snapshot')).toEqual({
      day: 'String',
      doneCount: 'Int',
      totalCount: 'Int',
      rows: '[Row]',
      writtenAt: 'String',
    });

    expect(typesOf(swift, 'Row')).toEqual({
      id: 'String',
      title: 'String',
      done: 'Bool',
      ink: 'String?',
      inkDark: 'String?',
    });
  });

  it('asks for no decoding strategy, because there is nothing to decode', () => {
    /*
     * Belt and braces with the type check above: a strategy appearing here is
     * the clue that somebody reintroduced a `Date`.
     */
    const withoutComments = code(WIDGET_SNAPSHOT);
    expect(withoutComments).not.toContain('dateDecodingStrategy');
    expect(withoutComments).not.toContain('dateEncodingStrategy');
  });

  it('reads the file the module writes, from the group the module uses', () => {
    /*
     * The literals, not the variable names. An app writing
     * plan-snapshot.json into one container while the widget reads
     * plan.json from another is the failure this exists for, and both
     * sides would be individually correct.
     */
    const bridge = read(MODULE);
    for (const literal of ['"group.com.delimiters.chorus"', '"plan-snapshot.json"']) {
      expect(swift).toContain(literal);
      expect(bridge).toContain(literal);
    }
  });

  it('drains the same queue the home-screen tick writes', () => {
    expect(read(TAP_QUEUES)).toContain('"pendingTicks"');
    expect(read(MODULE)).toContain('"pendingTicks"');
  });

  it('drains the same un-tick queue the home-screen undo writes', () => {
    /*
     * The un-tick half had no pin at all for one review round: renaming the
     * key on either side left every test green while **every undo a person
     * made was discarded for ever**, with nothing logged on either side. That
     * is verbatim the failure this file exists to prevent, on the half of the
     * widget with no other safety net.
     */
    expect(read(TAP_QUEUES)).toContain('"pendingUnticks"');
    expect(read(MODULE)).toContain('"pendingUnticks"');
  });

  it('offers both halves of the two-call protocol for un-ticks too', () => {
    const bridge = code(MODULE);
    expect(bridge).toContain('Function("pendingUnticks")');
    expect(bridge).toContain('Function("acknowledgeUnticks")');
  });

  it('reads and acknowledges ticks separately, never in one destructive call', () => {
    /*
     * One call that returned the queue *and* cleared it lost ticks twice over:
     * on a cold start every key looked up nothing and was dropped as archived,
     * and offline the completion rejected with nothing left to retry. The
     * protocol is read, write, then forget.
     */
    const bridge = read(MODULE);
    expect(bridge).toContain('Function("pendingTicks")');
    expect(bridge).toContain('Function("acknowledgeTicks")');
    expect(code(MODULE)).not.toContain('takePendingTicks');
  });
});

describe('the widget bundle', () => {
  const bundle = code(WIDGET_BUNDLE);

  it('registers the Live Activity unconditionally', () => {
    /*
     * `PlanActivity()` sat inside `if #available(iOS 16.2, *)`. That compiles —
     * `WidgetBundleBuilder.buildOptional` accepts an availability clause — by
     * wrapping the widget in SwiftUI's type-erased `LimitedAvailabilityWidget`,
     * which is what the system must look through to find the
     * `ActivityConfiguration` for a running activity's attributes. It did not
     * find it: the card appeared as the system's blank container with the app's
     * name and nothing in it, and nothing was logged anywhere.
     *
     * The check was also unreachable. This target's deployment target is iOS
     * 18.0, so no availability clause below that can be false in it.
     */
    const body = bundle.slice(bundle.indexOf('struct ChorusWidgetBundle'));
    expect(body).toContain('PlanActivity()');
    expect(body).not.toContain('#available');
  });

  it('shows what is left, holding only the row just tapped', () => {
    /*
     * The widget's list is "what remains" — a finished row is not shown, so a
     * chore ticked at breakfast stops holding a third of a three-row face all
     * day. The one exception is the row under your finger, for the ten seconds
     * the undo is reachable from the home screen.
     *
     * There is no Swift test harness in this repo, so this reads the source.
     * Weak, and the available mechanism — the same one that pins the widget
     * bundle registering the Live Activity unconditionally. Without it,
     * deleting the filter is a silent return to the complaint.
     */
    const bundle = code(WIDGET_BUNDLE);
    expect(bundle).toContain('snapshot.rows.filter { !$0.done || $0.id == entry.holding }');
    // Two timeline entries are what retire the held row without spending a
    // reload; one entry would leave it there until something else happened.
    expect(bundle).toContain('PlanEntry(date: held.until, snapshot: snapshot, holding: nil)');
  });

  it('holds a just-tapped row for as long as the app says', () => {
    /*
     * Ten seconds, Jake's call over the app's five: reaching for an undo on a
     * home screen you have just mis-tapped is slower than catching a toast in
     * an app you are already looking at.
     */
    expect(code(TAP_QUEUES)).toContain('let holdSeconds: TimeInterval = 10');
  });

  it('has exactly one @main, on the bundle', () => {
    // Two in one target do not compile, and whichever lost would take its
    // surface off the phone silently.
    const mains = (code(WIDGET_BUNDLE).match(/@main/g) ?? []).length;
    expect(mains).toBe(1);
    expect(bundle).toMatch(/@main\s+struct ChorusWidgetBundle: WidgetBundle/);
  });
});

describe('the Live Activity attributes', () => {
  it('are byte-identical in the app and the extension', () => {
    /*
     * ActivityKit routes an activity to its configuration by the *name* of the
     * attributes type and decodes the other process's ContentState. Two copies
     * that differ produce an activity that starts and renders the system
     * placeholder, reporting nothing anywhere.
     */
    expect(read(MODULE_ATTRIBUTES)).toBe(read(WIDGET_ATTRIBUTES));
  });

  it('declare exactly the state the bridge sends', () => {
    /*
     * The bridge's `showActivity` names its arguments; ContentState names its
     * fields. These are two separate lists in two files and nothing but this
     * makes them agree.
     */
    const state = propertiesOf(read(WIDGET_ATTRIBUTES), 'ContentState');
    const call = read(MODULE).match(/AsyncFunction\("showActivity"\)[\s\S]*?->/);
    expect(call).not.toBeNull();

    /*
     * Exact and ordered, not "contains each". `src/data/widget.ts` passes
     * these positionally, so an argument inserted in the middle of the Swift
     * signature would shift every one after it — and a one-directional
     * "does the signature mention each field" check passes happily through
     * that.
     */
    const args = [...(call?.[0] ?? '').matchAll(/(\w+): [\w?[\]]+/g)].map((m) => m[1] as string);
    expect(args).toEqual(['day', ...state]);
    expect(state).toEqual(['title', 'occurrenceKey', 'remaining', 'total', 'ink', 'inkDark']);
  });
});

/**
 * The second widget, and the places the two can silently collide.
 *
 * Two WidgetKit surfaces in one extension share an App Group container, a
 * `UserDefaults` suite and a widget bundle. Each of those is a namespace where
 * a copied literal would make one widget quietly read or write the other's
 * state — and the whole failure mode of this file is "no crash, no log, nothing
 * to find", so the collisions are pinned as explicitly as the field names.
 */
describe('the snapshot the routine widget reads', () => {
  const swift = read(ROUTINE_SNAPSHOT);

  const sample = routineWidgetSnapshot([], 'me', '2026-03-16' as never, null, 'now');

  it('declares exactly the fields this module writes', () => {
    expect(propertiesOf(swift, 'RoutineSnapshot')).toEqual(Object.keys(sample));
  });

  it('declares exactly the row fields this module writes', () => {
    const withRow = routineWidgetSnapshot(
      [
        {
          occurrenceKey: 'k',
          title: 't',
          ownerId: 'me',
          dueOn: '2026-03-16',
          bucket: 'morning',
          status: 'due',
          sortKey: 0,
          position: null,
        } as never,
      ],
      'me',
      '2026-03-16' as never,
      null,
      'now',
    );
    expect(withRow.rows).toHaveLength(1);
    expect(propertiesOf(swift, 'Row')).toEqual(Object.keys(withRow.rows[0] as object));
  });

  it('types every field the way JSON actually arrives', () => {
    expect(typesOf(swift, 'RoutineSnapshot')).toEqual({
      day: 'String',
      doneCount: 'Int',
      totalCount: 'Int',
      ink: 'String?',
      inkDark: 'String?',
      rows: '[Row]',
      writtenAt: 'String',
    });

    /*
     * `bucket` is a `String` and not an enum, deliberately. The app sends the
     * display name — "Morning" — because Swift cannot call `describeBucket`,
     * and an enum here would be a second copy of that table in the extension.
     */
    expect(typesOf(swift, 'Row')).toEqual({
      id: 'String',
      title: 'String',
      done: 'Bool',
      bucket: 'String',
    });
  });

  it('asks for no decoding strategy, because there is nothing to decode', () => {
    const withoutComments = code(ROUTINE_SNAPSHOT);
    expect(withoutComments).not.toContain('dateDecodingStrategy');
    expect(withoutComments).not.toContain('dateEncodingStrategy');
  });

  it('reads the file the module writes, from the group the module uses', () => {
    const bridge = read(MODULE);
    expect(swift).toContain('"routine-snapshot.json"');
    expect(bridge).toContain('"routine-snapshot.json"');
    // The group comes from `Snapshot.appGroup`, so the two cannot drift.
    expect(code(ROUTINE_SNAPSHOT)).toContain('Snapshot.appGroup');
    expect(bridge).toContain('"group.com.delimiters.chorus"');
  });

  /**
   * **The two snapshots must be different files.**
   *
   * One file holding both would mean every chore tick rewrote the routine's
   * bytes and asked WidgetKit to redraw a widget whose content had not
   * changed — and iOS budgets roughly 40-70 reloads a day across *all* of an
   * app's widgets. Copying the literal is the one-character way to get there.
   */
  it('is not the chore widget’s file', () => {
    expect(code(ROUTINE_SNAPSHOT)).not.toContain('"plan-snapshot.json"');
  });

  it('drains its own queues, which the bridge offers both halves of', () => {
    const bridge = code(MODULE);
    for (const literal of ['"pendingRoutineTicks"', '"pendingRoutineUnticks"']) {
      expect(read(TAP_QUEUES)).toContain(literal);
      expect(read(MODULE)).toContain(literal);
    }
    for (const fn of [
      'Function("writeRoutineSnapshot")',
      'Function("pendingRoutineTicks")',
      'Function("acknowledgeRoutineTicks")',
      'Function("pendingRoutineUnticks")',
      'Function("acknowledgeRoutineUnticks")',
    ]) {
      expect(bridge).toContain(fn);
    }
  });
});

describe('the two widgets’ namespaces', () => {
  const queues = code(TAP_QUEUES);

  /**
   * Four distinct `UserDefaults` keys for the four queues.
   *
   * A routine key landing in `pendingTicks` would be replayed through
   * `useToggleCompletion`, which looks it up among chore occurrences, finds
   * nothing, and **acknowledges it as archived** — the tap is discarded with
   * nothing logged on either side. That is the exact shape of the bug the
   * two-call protocol exists to prevent, reachable by copying one string.
   */
  it('keep four distinct tap queues', () => {
    const keys = [...queues.matchAll(/pendingKey: "(\w+)",\s*untickKey: "(\w+)"/g)].flatMap((m) => [
      m[1] as string,
      m[2] as string,
    ]);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
  });

  /** And two distinct holds, or a tap on one widget would retire the other's row. */
  it('keep two distinct tap holds', () => {
    const keys = [...queues.matchAll(/keyName: "(\w+)",\s*untilName: "(\w+)"/g)].flatMap((m) => [
      m[1] as string,
      m[2] as string,
    ]);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
  });

  /**
   * **Distinct `kind` strings.**
   *
   * WidgetKit routes a placed widget to its configuration by `kind`. Two
   * `StaticConfiguration`s sharing one would leave whichever the bundle
   * resolved second unreachable — a widget that appears in the gallery and
   * renders the other one's content, with nothing logged.
   */
  /**
   * **Every reload is scoped to one kind.**
   *
   * `reloadAllTimelines()` undid the reason the two snapshots are separate
   * files: a chore tick rewrote only `plan-snapshot.json` and then asked the
   * routine widget to redraw content that had not moved. iOS budgets roughly
   * 40-70 reloads a day across *all* of an app's widgets, so with both placed
   * the budget went twice as fast — the stale-all-evening failure the split is
   * justified by. It compiles and works either way, which is why it is pinned.
   */
  it('never reload every widget at once', () => {
    for (const file of [MODULE, WIDGET_TICK, ROUTINE_TICK]) {
      expect(code(file)).not.toContain('reloadAllTimelines');
    }
    expect(code(WIDGET_TICK)).toContain('reloadTimelines(ofKind: "ChorusWidget")');
    expect(code(ROUTINE_TICK)).toContain('reloadTimelines(ofKind: "ChorusRoutineWidget")');
  });

  /**
   * And the kinds JavaScript asks for are the kinds Swift is configured under.
   *
   * Two independent string literals in two languages. A typo is a widget that
   * never redraws when the app publishes, with nothing logged — and the app's
   * own type system cannot see the Swift side at all.
   */
  it('are reloaded by the kinds they are configured under', () => {
    const declared = [
      ...code(WIDGET_BUNDLE).matchAll(/StaticConfiguration\(kind: "(\w+)"/g),
      ...code(ROUTINE_WIDGET).matchAll(/StaticConfiguration\(kind: "(\w+)"/g),
    ].map((m) => m[1] as string);

    expect([...declared].sort()).toEqual([CHORE_WIDGET_KIND, ROUTINE_WIDGET_KIND].sort());
  });

  it('are configured under different kinds', () => {
    const kinds = [
      ...code(WIDGET_BUNDLE).matchAll(/StaticConfiguration\(kind: "(\w+)"/g),
      ...code(ROUTINE_WIDGET).matchAll(/StaticConfiguration\(kind: "(\w+)"/g),
    ].map((m) => m[1] as string);
    expect(kinds).toHaveLength(2);
    expect(new Set(kinds).size).toBe(2);
  });

  it('are both registered in the bundle, unconditionally', () => {
    const body = code(WIDGET_BUNDLE);
    const bundle = body.slice(body.indexOf('struct ChorusWidgetBundle'));
    /*
     * A widget missing from this list is simply not offered in the gallery,
     * with nothing logged — and `#available` here is worse: it compiles by
     * wrapping the surface in SwiftUI's type-erased
     * `LimitedAvailabilityWidget`, which is what ActivityKit could not see
     * through on build 66.
     */
    expect(bundle).toContain('ChorusWidget()');
    expect(bundle).toContain('RoutineWidget()');
    expect(bundle).toContain('PlanActivity()');
    expect(bundle).not.toContain('#available');
  });

  /**
   * The routine widget shows what is left, holding only the row just tapped.
   *
   * The same rule and the same source-reading weakness as the chore widget's:
   * there is no Swift test harness in this repo. Without it, deleting the
   * filter is a silent return to *"once you check something it just stays on
   * there indefinitely"*.
   */
  it('both show what is left, holding only the row just tapped', () => {
    for (const file of [WIDGET_BUNDLE, ROUTINE_WIDGET]) {
      expect(code(file)).toContain('.filter { !$0.done || $0.id == entry.holding }');
    }
    // Two timeline entries are what retire the held row without spending a
    // reload; one entry would leave it there until something else happened.
    expect(code(ROUTINE_WIDGET)).toContain(
      'RoutineEntry(date: held.until, snapshot: snapshot, holding: nil)',
    );
  });

  /** Both offer an undo, which the chore widget had to learn twice. */
  it('both tick and un-tick from the home screen', () => {
    expect(code(ROUTINE_TICK)).toContain('struct RoutineTickIntent: AppIntent');
    expect(code(ROUTINE_TICK)).toContain('struct RoutineUntickIntent: AppIntent');
    expect(code(ROUTINE_WIDGET)).toContain('RoutineUntickIntent(occurrenceKey: row.id)');
  });

  /**
   * **Each widget's intents reach for its own queue and its own hold.**
   *
   * The sharpest copy-paste in this feature. `RoutineTickIntent` was written
   * from `TickIntent`, and both now take their queue from a named instance —
   * so a surviving `TapQueue.plan` in the routine intent would put a routine
   * occurrence key into `pendingTicks`. The app would then replay it through
   * `useToggleCompletion`, which looks it up among *chore* occurrences, finds
   * nothing, and **acknowledges it as archived**: the tap is discarded, with
   * nothing logged on either side.
   *
   * Which is the same failure the distinct-queue-keys test above guards from
   * the other end, and worth guarding twice: one is about the literals, this is
   * about which of them each file reaches for.
   */
  it('each reach only for their own queue and hold', () => {
    const chore = code(WIDGET_TICK);
    expect(chore).toContain('TapQueue.plan');
    expect(chore).toContain('TapHold.plan');
    expect(chore).not.toContain('TapQueue.routine');
    expect(chore).not.toContain('TapHold.routine');

    const routine = code(ROUTINE_TICK);
    expect(routine).toContain('TapQueue.routine');
    expect(routine).toContain('TapHold.routine');
    expect(routine).not.toContain('TapQueue.plan');
    expect(routine).not.toContain('TapHold.plan');
  });

  /** And each widget's timeline reads its own hold, for the same reason. */
  it('each read only their own hold when building a timeline', () => {
    expect(code(WIDGET_BUNDLE)).toContain('TapHold.plan.current(now: now)');
    expect(code(ROUTINE_WIDGET)).toContain('TapHold.routine.current(now: now)');
  });

  /** And each writes only its own snapshot. */
  it('each move only their own snapshot when tapped', () => {
    expect(code(WIDGET_TICK)).toContain('Snapshot.markDone');
    expect(code(WIDGET_TICK)).not.toContain('RoutineSnapshot');
    expect(code(ROUTINE_TICK)).toContain('RoutineSnapshot.markDone');
  });

  /** One `@main`, still on the bundle. Two in a target do not compile. */
  it('add no second @main', () => {
    for (const file of [ROUTINE_WIDGET, ROUTINE_TICK, ROUTINE_SNAPSHOT, TAP_QUEUES]) {
      expect(code(file)).not.toContain('@main');
    }
  });
});
