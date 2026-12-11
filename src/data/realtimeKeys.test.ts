/**
 * What a realtime event is allowed to refetch.
 *
 * The household channel used to invalidate `qk.household(id)` for every event
 * on every table. Narrowing that to a per-table map made one checkbox tick
 * cheap and introduced a new way to be wrong: a query whose table nobody
 * mapped, which is stale until the app is backgrounded and brought forward
 * again.
 *
 * So the tests here are mostly *structural*. They are not "does this map
 * contain what I typed" — they fail when a query key or a subscribed table is
 * added without somebody deciding what it depends on.
 */

import { civilDate } from '@/core/civil/date';
import { qk } from './queryKeys';
import {
  filterFor,
  keysForTables,
  REALTIME_KEYS,
  TABLES,
  type RealtimeTable,
} from './realtimeKeys';

const HOUSEHOLD = 'house-1';
const FROM = civilDate('2026-03-15');
const TO = civilDate('2026-03-21');

/** Does `prefix` match `key` the way `invalidateQueries` matches it? */
function invalidates(prefix: readonly unknown[], key: readonly unknown[]): boolean {
  return prefix.length <= key.length && prefix.every((part, i) => part === key[i]);
}

const everyRealtimeKey = keysForTables(TABLES, HOUSEHOLD);

describe('the table list', () => {
  it('is exactly the keys of the map, so a table cannot be subscribed with no mapping', () => {
    expect([...TABLES].sort()).toEqual(Object.keys(REALTIME_KEYS).sort());
    // Non-vacuity: an empty map would satisfy the equality above.
    expect(TABLES.length).toBeGreaterThan(10);
  });

  it('never invalidates outside the household it is listening to', () => {
    const other = keysForTables(TABLES, 'house-2');
    for (const key of everyRealtimeKey) {
      expect(invalidates(qk.household(HOUSEHOLD), key)).toBe(true);
    }
    // And the mirror: nothing keyed to one household reaches the other.
    for (const key of other) {
      expect(invalidates(qk.household(HOUSEHOLD), key)).toBe(false);
    }
  });
});

describe('each table', () => {
  it('maps a completion to completions, and to nothing else under the household', () => {
    const keys = keysForTables(['chore_completions'], HOUSEHOLD);
    expect(keys).toEqual([qk.completionsAll(HOUSEHOLD)]);

    /*
     * The point of the narrowing, stated as a test. These three are the
     * expensive neighbours: each is an active query on the Today tab and each
     * was a PostgREST round trip on every tick.
     */
    for (const untouched of [qk.notes(HOUSEHOLD), qk.members(HOUSEHOLD), qk.chores(HOUSEHOLD)]) {
      expect(keys.some((key) => invalidates(key, untouched))).toBe(false);
    }
  });

  /**
   * The household row, which was refreshed by nothing for one review round.
   *
   * `public.households` has been published to realtime since the first
   * migration and was subscribed by nobody, so a day-break or time-zone change
   * reached the other phone only when some *other* table's event happened to
   * trigger the whole-household invalidation. Narrowing that invalidation took
   * the accident away and left nothing in its place — and this value decides
   * which civil date every chore and routine buckets into.
   */
  it('maps the household row, and filters it on its own primary key', () => {
    const keys = keysForTables(['households'], HOUSEHOLD);
    expect(keys).toEqual([qk.householdRow(HOUSEHOLD)]);

    /*
     * `id`, not `household_id`. This is the one subscribed table that *is* a
     * household rather than belonging to one, and a Postgres filter naming a
     * column the table does not have matches nothing and reports nothing.
     */
    expect(filterFor('households', HOUSEHOLD)).toBe(`id=eq.${HOUSEHOLD}`);
    expect(filterFor('chores', HOUSEHOLD)).toBe(`household_id=eq.${HOUSEHOLD}`);
  });

  it('refreshing the household row does not refresh everything under it', () => {
    /*
     * The reason `householdRow` exists. `qk.household(id)` is the prefix of
     * every key in this file, so mapping the table to it would restore the
     * whole-household invalidation under a new name.
     */
    const keys = keysForTables(['households'], HOUSEHOLD);
    for (const untouched of [
      qk.notes(HOUSEHOLD),
      qk.chores(HOUSEHOLD),
      qk.completionsAll(HOUSEHOLD),
    ]) {
      expect(keys.some((key) => invalidates(key, untouched))).toBe(false);
    }
  });

  it('maps a chore to the windowed list and the unwindowed one-time list', () => {
    const keys = keysForTables(['chores'], HOUSEHOLD);
    expect(keys.some((key) => invalidates(key, qk.chores(HOUSEHOLD)))).toBe(true);
    expect(keys.some((key) => invalidates(key, qk.oneTimeChores(HOUSEHOLD)))).toBe(true);
  });

  /**
   * The entry a per-table map is easiest to get wrong.
   *
   * `share_routine` is a column on `household_members`, so turning sharing on
   * changes which of your housemate's routine items RLS returns — the rows move
   * without `routine_items` being written at all. Map this to `members` alone
   * and your housemate's routine appears on your phone only after a
   * background-and-return.
   */
  it('maps a membership change to routines and invites as well as members', () => {
    const keys = keysForTables(['household_members'], HOUSEHOLD);
    for (const affected of [
      qk.members(HOUSEHOLD),
      qk.routineList(HOUSEHOLD, { archived: false }),
      qk.invites(HOUSEHOLD),
    ]) {
      expect(keys.some((key) => invalidates(key, affected))).toBe(true);
    }
  });

  it('coalesces two tables that feed one prefix into one invalidation', () => {
    expect(keysForTables(['chore_subtasks', 'chore_subtask_ticks'], HOUSEHOLD)).toEqual([
      qk.subtasks(HOUSEHOLD),
    ]);
  });

  it('unions a burst that spans tables', () => {
    // What a linked routine tick emits: both completion tables, one transaction.
    const keys = keysForTables(['routine_completions', 'chore_completions'], HOUSEHOLD);
    expect(keys).toHaveLength(2);
    expect(keys.some((key) => invalidates(key, qk.completions(HOUSEHOLD, FROM, TO)))).toBe(true);
    expect(keys.some((key) => invalidates(key, qk.routineCompletions(HOUSEHOLD, FROM, TO)))).toBe(
      true,
    );
  });
});

/**
 * Every query key, classified.
 *
 * `qk` is enumerated at runtime rather than listed by hand, so adding a query
 * key fails this test until somebody has decided whether a realtime event
 * should reach it. That is the whole guard: the failure mode the narrowing
 * introduced is a key nobody thought about, and a hand-written list is exactly
 * what would not have contained it.
 *
 * Keys are called with no arguments beyond the household. The trailing segments
 * come out `undefined`, which is harmless here — every assertion is about
 * prefixes.
 */
describe('coverage of the query keys', () => {
  /**
   * The keys no realtime event refreshes, and why each is all right.
   *
   * `refetchOnWindowFocus` is the backstop for all of them: a stale active
   * query refetches when the app comes forward.
   */
  const NOT_REALTIME: Readonly<Record<string, string>> = {
    me: 'Your own profile, outside the household prefix. Changes only when you change it.',
    myHouseholds: 'Which households you belong to. Changed by joining, which reloads anyway.',
    household:
      'A prefix, not a query. The household row is `householdRow`, one segment deeper, ' +
      'which the `households` table maps to — so this exists only for the broad ' +
      'invalidations that item CRUD still uses.',
    routines:
      'A grouping prefix over the item list and the completions, never a query of its own. ' +
      'Both of its children are mapped; invalidating the parent to refresh either one is ' +
      'exactly the over-reach the split exists to prevent.',
    categories:
      'Not a published table, so no event exists to map. Edited rarely and from one screen, ' +
      'which invalidates it itself.',
  };

  type Factory = (...args: unknown[]) => readonly unknown[];

  const factories = Object.entries(qk as Record<string, unknown>).filter(
    (entry): entry is [string, Factory] => typeof entry[1] === 'function',
  );

  /**
   * Builds a key without knowing the factory's signature.
   *
   * The trailing arguments differ — two dates, a list of ids, a filter object —
   * and the tuples below are tried in order until one does not throw. That
   * keeps the enumeration automatic: a new key with an argument shape nobody
   * anticipated fails loudly here rather than being quietly skipped, which is
   * the one outcome that would make this whole describe block decorative.
   */
  const SHAPES: readonly unknown[][] = [[], [FROM, TO], ['chore-1'], [[]], [{ archived: false }]];

  function keyFor(factory: Factory): readonly unknown[] {
    for (const shape of SHAPES) {
      try {
        const key = factory(HOUSEHOLD, ...shape);
        if (Array.isArray(key)) return key;
      } catch {
        // Wrong shape for this factory. Try the next one.
      }
    }
    throw new Error('No argument shape produced a key. Add one to SHAPES.');
  }

  it('finds every key either covered by a table or explicitly excused', () => {
    // Non-vacuity: `qk` really is a bag of functions and there are a lot of them.
    expect(factories.length).toBeGreaterThan(20);

    const unclassified: string[] = [];
    for (const [name, factory] of factories) {
      const key = keyFor(factory);
      const covered = everyRealtimeKey.some((prefix) => invalidates(prefix, key));
      if (covered === name in NOT_REALTIME) unclassified.push(name);
    }

    /*
     * Both directions in one assertion, deliberately. A key that is covered
     * *and* excused is a stale comment, and a stale reason for why something
     * does not need realtime is how the next person talks themselves out of
     * mapping a table.
     */
    expect(unclassified).toEqual([]);
  });

  it('excuses nothing that does not exist', () => {
    const names = new Set(factories.map(([name]) => name));
    for (const excused of Object.keys(NOT_REALTIME)) {
      expect(names.has(excused)).toBe(true);
    }
  });
});

describe('keysForTables', () => {
  it('returns nothing for nothing, so an empty burst invalidates nothing', () => {
    expect(keysForTables([] as readonly RealtimeTable[], HOUSEHOLD)).toEqual([]);
  });
});
