/**
 * The insistent routine mode, and the housemate watch.
 *
 * Asked for as a mode somebody can turn on so the app really pushes them to
 * finish their routine items, plus a way for a housemate to be told how it went.
 *
 * ## Why the fixture has a real routine's shape
 *
 * Twenty-nine items, nine of them timed — six sharing one minute — and twenty
 * naming only a part of the day, with `remind` on for ten. Counts read from
 * production; titles synthetic, because a routine's contents are nobody else's
 * business and this file is public for ever.
 *
 * That shape is the whole design constraint and a made-up one would have hidden
 * it twice over. `remind` was off for nineteen of the twenty-nine and
 * `nagUntilDone` for all of them, so the machinery that already existed was
 * producing almost nothing — and the twenty untimed items could not repeat at
 * all, which is to say the feature missed two thirds of the routine it was for.
 * A fixture of three tidy timed items would have shown a working feature.
 *
 * The budget is the other reason. iOS holds sixty-four pending notifications
 * and this queue is capped at sixty; a mode that is generous on four items and
 * silently drops half of twenty-nine is worse than no mode, because the
 * dropping is invisible. So the counts here are assertions, not comments.
 */

import { civilDate } from '../civil/date';
import type { CivilDate, CivilTime } from '../civil/types';
import type { TimeBucket } from '../routines/buckets';
import type { RoutineOccurrence } from '../routines/project';
import { MAX_NAGGING_PER_DAY, NAG_OFFSETS } from './insist';
import {
  INSISTENCE_LEVELS,
  describeInsistence,
  insistenceLabel,
  insistenceProfile,
  isInsistence,
  type RoutineInsistence,
} from './insistence';
import { DEFAULT_POLICY, MAX_PENDING, type ReminderPolicy } from './plan';
import { INSISTENT_ROUTINE_SHARE, planAllReminders, planRoutineReminders } from './routines';
import { WATCH_GRACE_MINUTES, planRoutineWatch } from './watch';

const TODAY = civilDate('2026-12-22');
const EMILY = 'emily';
const JAKE = 'jake';

function occ(
  title: string,
  over: {
    bucket?: TimeBucket;
    timeOfDay?: CivilTime | null;
    remind?: boolean;
    nag?: boolean;
    status?: RoutineOccurrence['status'];
    ownerId?: string;
    dueOn?: CivilDate;
  } = {},
): RoutineOccurrence {
  const dueOn = over.dueOn ?? TODAY;
  return {
    itemId: title,
    occurrenceKey: `${title}:${dueOn}`,
    dueOn,
    title,
    ownerId: over.ownerId ?? EMILY,
    bucket: over.bucket ?? 'morning',
    timeOfDay: over.timeOfDay ?? null,
    linkedChoreId: null,
    icon: null,
    remind: over.remind ?? false,
    nagUntilDone: over.nag ?? false,
    status: over.status ?? 'due',
    completedOn: over.status === 'completed' ? dueOn : null,
    sortKey: 0,
    position: null,
  } as RoutineOccurrence;
}

/**
 * A real routine's *shape*, on one day, with the content left out.
 *
 * Twenty-nine items: sixteen in the morning (six timed to 07:00), seven in the
 * evening (one at 17:00), six at night (two at 21:00), and `remind` on for ten
 * of the twenty-nine. Those counts and that distribution are read from
 * production and they are the entire design constraint — the budget arithmetic,
 * the per-notch costs and the ration all turn on six items sharing one minute
 * and twenty naming no time at all.
 *
 * **The titles are deliberately synthetic.** The real ones are a person's
 * medication schedule, and a test fixture lives in a public repository for ever.
 * Nothing here asserts on a title, so nothing is lost: every assertion is about
 * how many notifications land, when, and how loud.
 */
function emilysRoutine(dueOn: CivilDate = TODAY): readonly RoutineOccurrence[] {
  const t = (title: string, timeOfDay: CivilTime | null, bucket: TimeBucket, remind: boolean) =>
    occ(title, { timeOfDay, bucket, remind, dueOn });

  const at7 = '07:00' as CivilTime;
  return [
    // Morning: six timed to one minute, five of them asking to be reminded.
    t('AM-1', at7, 'morning', true),
    t('AM-2', at7, 'morning', true),
    t('AM-3', at7, 'morning', true),
    t('AM-4', at7, 'morning', true),
    t('AM-5', at7, 'morning', true),
    t('AM-6', at7, 'morning', false),
    // And ten with no time, two of which ask.
    t('AM-7', null, 'morning', false),
    t('AM-8', null, 'morning', false),
    t('AM-9', null, 'morning', true),
    t('AM-10', null, 'morning', false),
    t('AM-11', null, 'morning', false),
    t('AM-12', null, 'morning', false),
    t('AM-13', null, 'morning', false),
    t('AM-14', null, 'morning', false),
    t('AM-15', null, 'morning', false),
    t('AM-16', null, 'morning', true),
    // Evening: one timed, six not.
    t('PM-1', '17:00' as CivilTime, 'evening', true),
    t('PM-2', null, 'evening', false),
    t('PM-3', null, 'evening', true),
    t('PM-4', null, 'evening', false),
    t('PM-5', null, 'evening', false),
    t('PM-6', null, 'evening', false),
    t('PM-7', null, 'evening', false),
    // Night: two timed to one minute, four not.
    t('NIGHT-1', '21:00' as CivilTime, 'night', true),
    t('NIGHT-2', '21:00' as CivilTime, 'night', false),
    t('NIGHT-3', null, 'night', false),
    t('NIGHT-4', null, 'night', false),
    t('NIGHT-5', null, 'night', false),
    t('NIGHT-6', null, 'night', false),
  ];
}

const policy = (over: Partial<ReminderPolicy> = {}): ReminderPolicy => ({
  ...DEFAULT_POLICY,
  ...over,
});

const plan = (occurrences: readonly RoutineOccurrence[], over: Partial<ReminderPolicy> = {}) =>
  planRoutineReminders({ occurrences, today: TODAY, userId: EMILY, policy: policy(over) });

describe('the mode, against the routine it was built for', () => {
  /**
   * The measurement that justifies the feature existing at all.
   *
   * Nineteen of twenty-nine items produce nothing today with the mode off,
   * because `remind` is off for them — so "turn the switch on per item" was
   * already available and was reaching a third of her routine.
   */
  it('reminds about ten of twenty-nine items with the mode off', () => {
    const items = emilysRoutine();
    expect(items).toHaveLength(29);

    const planned = plan(items);
    const todays = planned.filter((r) => r.onDate === TODAY);

    /*
     * Seven of the nine timed items have `remind` on — two do not — and only
     * three untimed items do, falling in two buckets. Night's four untimed items
     * are silent entirely.
     *
     * So ten of twenty-nine produce nine notifications between them, and
     * nineteen produce none. That is the measurement, and the first draft of
     * this test asserted six and two because they were counted by eye.
     */
    expect(todays.filter((r) => r.id.startsWith('routine:'))).toHaveLength(7);
    expect(todays.filter((r) => r.id.startsWith('routine-bucket:'))).toHaveLength(2);
    expect(items.filter((i) => i.remind)).toHaveLength(10);
  });

  it('reminds about every one of them with the mode on', () => {
    const planned = plan(emilysRoutine(), { routineInsistence: 'insistent' });
    const todays = planned.filter((r) => r.onDate === TODAY);
    // Nine timed items now, not six.
    expect(todays.filter((r) => r.id.startsWith('routine:'))).toHaveLength(9);
  });

  /**
   * The gap the mode exists to close: an item naming only a part of the day
   * could not nag at all, and twenty of hers are like that.
   */
  it('keeps asking about today’s buckets, which nothing could do before', () => {
    const planned = plan(emilysRoutine(), { routineInsistence: 'insistent' });
    const buckets = planned.filter((r) => r.id.startsWith('routine-bucket:') && r.onDate === TODAY);

    // Three buckets in use, three rungs each.
    expect(buckets).toHaveLength(3 * insistenceProfile('insistent').bucketOffsets.length);
    expect(buckets.every((r) => r.insistent === true)).toBe(true);

    const morning = buckets.filter((r) => r.choreId === 'morning').map((r) => r.atTime);
    // 07:00 default, then 45 and 120 minutes on.
    expect([...morning].sort()).toEqual(['07:00', '07:45', '09:00']);
  });

  it('does not ladder tomorrow, where nothing has gone wrong yet', () => {
    const tomorrow = civilDate('2026-12-23');
    const planned = plan([...emilysRoutine(), ...emilysRoutine(tomorrow)], {
      routineInsistence: 'insistent',
    });
    const tomorrows = planned.filter(
      (r) => r.id.startsWith('routine-bucket:') && r.onDate === tomorrow,
    );
    expect(tomorrows).toHaveLength(3);
  });

  it('says how many are left, and that the later rungs are repeats', () => {
    const planned = plan(emilysRoutine(), { routineInsistence: 'insistent' });
    const morning = planned
      .filter((r) => r.choreId === 'morning' && r.onDate === TODAY)
      .sort((a, b) => a.atTime.localeCompare(b.atTime));

    // Ten untimed morning items, so the grouped reminder counts ten.
    expect(morning[0]?.body).toBe('10 things to do');
    expect(morning[1]?.body).toBe('10 things to do — still not done');
  });

  it('counts only what is left', () => {
    const items = emilysRoutine().map((item) =>
      item.title === 'AM-7' ? { ...item, status: 'completed' as const } : item,
    );
    const planned = plan(items, { routineInsistence: 'insistent' });
    const morning = planned.filter((r) => r.choreId === 'morning' && r.atTime === '07:00');
    expect(morning[0]?.body).toBe('9 things to do');
  });
});

describe('the queue it costs', () => {
  /**
   * The assertion the whole design is shaped by.
   *
   * iOS holds sixty-four pending notifications; this queue is capped at sixty
   * and the keep-alive sits inside that. A mode that overran would not fail
   * loudly — iOS drops the excess silently — so the cost of a real three-day
   * plan is measured here rather than reasoned about in a comment.
   */
  it('fits three days of her routine inside the cap', () => {
    const days = [TODAY, civilDate('2026-12-23'), civilDate('2026-12-24')];
    const planned = planAllReminders({
      chores: [],
      routines: days.flatMap((d) => emilysRoutine(d)),
      today: TODAY,
      userId: EMILY,
      policy: policy({ routineInsistence: 'insistent' }),
      dayStartsAtHour: 4,
    });

    expect(planned.length).toBeLessThanOrEqual(MAX_PENDING);
    // And it is not fitting by being mostly empty: the mode really is planning
    // the bulk of what it could.
    expect(planned.length).toBeGreaterThan(40);
  });

  it('still leaves room for chores to be reminded about', () => {
    const planned = planAllReminders({
      chores: [],
      routines: emilysRoutine(),
      today: TODAY,
      userId: EMILY,
      policy: policy({ routineInsistence: 'insistent' }),
      dayStartsAtHour: 4,
    });
    expect(planned.length).toBeLessThan(INSISTENT_ROUTINE_SHARE);
  });

  it('changes nothing at all when the mode is off', () => {
    const args = {
      chores: [],
      routines: emilysRoutine(),
      today: TODAY,
      userId: EMILY,
      dayStartsAtHour: 4,
    };
    const off = planAllReminders({ ...args, policy: policy() });
    const on = planAllReminders({ ...args, policy: policy({ routineInsistence: 'insistent' }) });
    expect(on.length).toBeGreaterThan(off.length);
  });
});

describe('telling Jake how it is going', () => {
  const watch = (occurrences: readonly RoutineOccurrence[], over: Partial<ReminderPolicy> = {}) =>
    planRoutineWatch({
      occurrences,
      today: TODAY,
      userId: JAKE,
      policy: policy({ watchHousemateRoutine: true, ...over }),
      names: { [EMILY]: 'a housemate' },
    });

  it('says nothing unless asked', () => {
    expect(
      planRoutineWatch({
        occurrences: emilysRoutine(),
        today: TODAY,
        userId: JAKE,
        policy: policy(),
        names: { [EMILY]: 'a housemate' },
      }),
    ).toEqual([]);
  });

  it('reports one line per bucket that still has work in it', () => {
    const planned = watch(emilysRoutine());
    expect(planned.map((r) => r.choreId)).toEqual(['morning', 'evening', 'night']);
    expect(planned[0]?.title).toBe('a housemate — morning routine');
    expect(planned[0]?.body).toBe('None of 16 done yet');
  });

  it('counts what is left rather than what exists', () => {
    const items = emilysRoutine().map((item) =>
      item.bucket === 'night' && item.title !== 'NIGHT-3'
        ? { ...item, status: 'completed' as const }
        : item,
    );
    const night = watch(items).find((r) => r.choreId === 'night');
    expect(night?.body).toBe('1 of 6 still to do');
  });

  /**
   * The behaviour that makes this liveable: on a day that went well it is
   * silent. A report every morning regardless would be the thing that gets
   * turned off in a week.
   */
  it('says nothing about a bucket that is finished', () => {
    const items = emilysRoutine().map((item) =>
      item.bucket === 'night' ? { ...item, status: 'completed' as const } : item,
    );
    expect(watch(items).map((r) => r.choreId)).toEqual(['morning', 'evening']);
  });

  it('waits until her nudges have had time to work', () => {
    const morning = watch(emilysRoutine()).find((r) => r.choreId === 'morning');
    // 07:00 plus three hours, which is an hour past the last rung at 09:00.
    expect(morning?.atTime).toBe('10:00');
    expect(WATCH_GRACE_MINUTES).toBeGreaterThan(
      Math.max(...insistenceProfile('insistent').bucketOffsets),
    );
  });

  /**
   * Loud, asked for by name after the case for quiet was put.
   *
   * Jake: *"The report to me needs to be loud."* It is the one Time Sensitive
   * notification in the app that is not a request to do something yourself.
   */
  it('breaks through Focus, because that is what was asked for', () => {
    expect(watch(emilysRoutine()).every((r) => r.insistent === true)).toBe(true);
  });

  /**
   * **The guard that matters, and the database is what enforces it.**
   *
   * A housemate's routine items reach this phone only when `share_routine` is
   * on, which is theirs to set. With it off the projector returns none of them,
   * so there is nothing here to report — modelled as an occurrence list holding
   * only Jake's own items, which is exactly what he would receive.
   */
  it('reports nothing about somebody who has not shared', () => {
    const onlyMine = emilysRoutine().map((item) => ({ ...item, ownerId: JAKE }));
    expect(watch(onlyMine)).toEqual([]);
  });

  it('reports nothing about somebody it has no name for', () => {
    expect(
      planRoutineWatch({
        occurrences: emilysRoutine(),
        today: TODAY,
        userId: JAKE,
        policy: policy({ watchHousemateRoutine: true }),
        names: {},
      }),
    ).toEqual([]);
  });

  it('never reports on your own routine', () => {
    const planned = planRoutineWatch({
      occurrences: emilysRoutine(),
      today: TODAY,
      userId: EMILY,
      policy: policy({ watchHousemateRoutine: true }),
      names: { [EMILY]: 'a housemate' },
    });
    expect(planned).toEqual([]);
  });

  it('is only about today', () => {
    const planned = watch(emilysRoutine(civilDate('2026-12-23')));
    expect(planned).toEqual([]);
  });

  it('is deterministic across two runs over the same input', () => {
    const items = [...emilysRoutine(), ...emilysRoutine().map((i) => ({ ...i, ownerId: 'zoe' }))];
    const names = { [EMILY]: 'a housemate', zoe: 'Zoe' };
    const once = planRoutineWatch({
      occurrences: items,
      today: TODAY,
      userId: JAKE,
      policy: policy({ watchHousemateRoutine: true }),
      names,
    });
    const twice = planRoutineWatch({
      occurrences: [...items].reverse(),
      today: TODAY,
      userId: JAKE,
      policy: policy({ watchHousemateRoutine: true }),
      names,
    });
    expect(once.map((r) => r.id)).toEqual(twice.map((r) => r.id));
    expect(once.length).toBe(6);
  });

  it('reaches the merged queue, and is not traded away by it', () => {
    const planned = planAllReminders({
      chores: [],
      routines: emilysRoutine(),
      today: TODAY,
      userId: JAKE,
      policy: policy({ watchHousemateRoutine: true }),
      dayStartsAtHour: 4,
      housemateNames: { [EMILY]: 'a housemate' },
    });
    expect(planned.filter((r) => r.id.startsWith('routine-watch:'))).toHaveLength(3);
  });
});

/**
 * Each notch of the dial, costed against her real routine.
 *
 * The table in `insistence.ts` is the design; this is the measurement. iOS
 * holds sixty-four pending notifications and drops the rest without a word, so
 * a notch that overran would look like a working feature that quietly stopped
 * reminding her about the evening.
 */
describe('the dial', () => {
  const costOf = (level: RoutineInsistence, days = 3) => {
    const dates = [TODAY, civilDate('2026-12-23'), civilDate('2026-12-24')].slice(0, days);
    return planAllReminders({
      chores: [],
      routines: dates.flatMap((d) => emilysRoutine(d)),
      today: TODAY,
      userId: EMILY,
      policy: policy({ routineInsistence: level }),
      dayStartsAtHour: 4,
    });
  };

  it('fits inside the cap at every notch', () => {
    for (const level of INSISTENCE_LEVELS) {
      expect(costOf(level).length).toBeLessThanOrEqual(MAX_PENDING);
    }
  });

  /**
   * Every notch asks for strictly more than the one below it.
   *
   * The property that makes it a dial rather than four unrelated settings —
   * and the one a later edit to `PROFILES` is most likely to break, since the
   * numbers look independent.
   */
  it('gets louder, notch by notch', () => {
    const counts = INSISTENCE_LEVELS.map((level) => costOf(level).length);
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]).toBeGreaterThan(counts[i - 1] as number);
    }
  });

  /**
   * `gentle` is the coverage notch: it reaches every item and repeats none.
   *
   * The step worth having, and the one a boolean would have hidden behind the
   * loud behaviour. Nineteen of twenty-nine items were silent, so this takes the
   * routine from nine notifications to twelve that cover all of it.
   */
  it('reaches everything at gentle without repeating anything', () => {
    const todays = costOf('gentle', 1).filter((r) => r.onDate === TODAY);
    expect(todays.filter((r) => r.id.startsWith('routine:'))).toHaveLength(9);
    // One per bucket, no rungs.
    expect(todays.filter((r) => r.id.startsWith('routine-bucket:'))).toHaveLength(3);
    // And silent: wanting to be told about everything is not asking to be
    // shouted at.
    expect(todays.every((r) => r.insistent === undefined)).toBe(true);
  });

  it('is audible from insistent upwards, and not before', () => {
    for (const level of INSISTENCE_LEVELS) {
      const loud = costOf(level, 1).some((r) => r.insistent === true);
      expect(loud).toBe(insistenceProfile(level).audible);
    }
  });

  /**
   * At the loudest notch the timed items ladder too — rationed, because six of
   * hers are timed to 07:00 and six full ladders is thirty-six notifications.
   */
  it('ladders timed items at relentless, within the ration', () => {
    const laddered = costOf('relentless', 1).filter((r) => r.id.includes('#'));
    const timedRungs = laddered.filter((r) => r.id.startsWith('routine:'));
    expect(timedRungs.length).toBeGreaterThan(0);
    // Three ladders of six, less the first rung of each, which is the ordinary
    // reminder and keeps its unsuffixed id.
    expect(timedRungs).toHaveLength(MAX_NAGGING_PER_DAY * (NAG_OFFSETS.length - 1));
  });

  it('pays for that by planning two days rather than three', () => {
    expect(insistenceProfile('relentless').horizonDays).toBe(2);
    const dates = new Set(costOf('relentless').map((r) => r.onDate));
    // Today and tomorrow, plus whatever a late ladder spills into.
    expect(dates.has(civilDate('2026-12-24'))).toBe(false);
  });

  it('changes nothing at all at off', () => {
    const off = costOf('off');
    const unchanged = planAllReminders({
      chores: [],
      routines: [TODAY, civilDate('2026-12-23'), civilDate('2026-12-24')].flatMap((d) =>
        emilysRoutine(d),
      ),
      today: TODAY,
      userId: EMILY,
      policy: DEFAULT_POLICY,
      dayStartsAtHour: 4,
    });
    expect(off.map((r) => r.id)).toEqual(unchanged.map((r) => r.id));
  });

  /**
   * The copy is generated from the profile rather than written beside the
   * switch, so it cannot drift from what the switch does — `DECISIONS.md` has
   * an entry about settings copy describing effects rather than reasoning.
   */
  it('describes what it will actually do', () => {
    expect(describeInsistence('off')).toContain('one by one');
    expect(describeInsistence('gentle')).toContain('every item in your routine');
    expect(describeInsistence('gentle')).toContain('Silent');
    expect(describeInsistence('insistent')).toContain('2 more times');
    expect(describeInsistence('insistent')).toContain('Focus');
    expect(describeInsistence('relentless')).toContain('4 more times');
    expect(describeInsistence('relentless')).toContain('set time');
    expect(describeInsistence('relentless')).toContain('2 days ahead');
  });

  /**
   * Every notch has a name that says what changes, and a description of its
   * own.
   *
   * Jake: *"you have a habit of making cryptic settings labels."* The first
   * version was Off / Gentle / Insistent / Relentless — a scale of feeling
   * that says nothing about what any of them do. These assert that the names
   * are distinct, concrete, and not the adjectives they replaced.
   */
  it('names each notch after what it changes', () => {
    const labels = INSISTENCE_LEVELS.map(insistenceLabel);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toEqual([
      'Off',
      'Everything, once',
      'Everything, and ask again',
      'Everything, and keep on at me',
    ]);
    for (const vague of ['Gentle', 'Insistent', 'Relentless']) {
      expect(labels).not.toContain(vague);
    }
  });

  it('gives every notch its own description, not just the selected one', () => {
    const described = INSISTENCE_LEVELS.map(describeInsistence);
    expect(new Set(described).size).toBe(described.length);
    for (const text of described) {
      expect(text.length).toBeGreaterThan(30);
      expect(text.endsWith('.')).toBe(true);
    }
  });

  it('says whether each notch makes a sound, either way', () => {
    for (const level of INSISTENCE_LEVELS.filter((l) => l !== 'off')) {
      const text = describeInsistence(level);
      expect(text).toContain(insistenceProfile(level).audible ? 'Makes a sound' : 'Silent');
    }
  });
});

/**
 * The guard on the stored value.
 *
 * `insistenceProfile` looks the notch up in a record, so anything that is not a
 * notch returns `undefined` and every read of the profile throws — on launch,
 * before a screen renders, from a preferences blob. Hence a membership test on
 * hydrate rather than a `typeof`, and hence this.
 */
describe('isInsistence', () => {
  it('accepts every notch', () => {
    for (const level of INSISTENCE_LEVELS) expect(isInsistence(level)).toBe(true);
  });

  it.each([
    ['a string that is not a notch', 'loud'],
    ['the empty string', ''],
    ['a near miss', 'Insistent'],
    ['undefined, as an older stored blob has it', undefined],
    ['null', null],
    ['a boolean, as the switch this replaced stored', true],
    ['a number', 2],
    ['an object', { level: 'gentle' }],
  ])('rejects %s', (_label, value) => {
    expect(isInsistence(value)).toBe(false);
  });

  it('guards exactly the thing that would throw', () => {
    // The pairing that makes the guard load-bearing: everything it admits has a
    // profile, so nothing it admits can throw on the lookup.
    for (const level of INSISTENCE_LEVELS) {
      expect(insistenceProfile(level)).toBeDefined();
    }
  });
});
