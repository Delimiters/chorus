/**
 * How hard the app pushes about your routine.
 *
 * Jake: *"I think maybe there should be a dial for how aggressive it is."*
 *
 * A dial rather than a switch because the right amount is a personal and a
 * changing thing — somebody tuning it down after a hard week should not have to
 * choose between "all of it" and "none of it", which is the choice a boolean
 * offers and the reason boolean nag settings get switched off for good.
 *
 * ## Why these four notches
 *
 * Measured against a real routine: twenty-nine items, nine timed (six of
 * them at 07:00), twenty naming only a part of the day. The numbers below are
 * the cost of each notch for that routine, and `adhd.test.ts` asserts them,
 * because iOS holds sixty-four pending notifications and silently drops the
 * rest. A notch that overran would not fail loudly.
 *
 * | notch | everything reminds | bucket rungs | timed ladders | days ahead |
 * |---|---|---|---|---|
 * | `off` | no | 1 | per item | 3 |
 * | `gentle` | **yes** | 1 | per item | 3 |
 * | `insistent` | yes | **3** | per item | 3 |
 * | `relentless` | yes | **5** | **yes, rationed** | **2** |
 *
 * **`gentle` is not a small change**, which is the point of it existing.
 * `remind` was off for nineteen of her twenty-nine items, so the step from
 * `off` to `gentle` takes the routine from nine notifications a day to twelve
 * covering everything — without adding a single repeat. Most people who want
 * "please actually tell me" want that and nothing more.
 *
 * **`relentless` buys its extra asking by shortening the horizon.** Laddering
 * the timed items as well costs eighteen slots, which does not fit beside three
 * days of everything else; two days does. At the loudest notch what matters is
 * today, and the keep-alive tops the queue up as the days roll.
 *
 * Pure and `Date`-free like the rest of `core`.
 */

/** The notches, quietest first. Order is meaningful — the UI renders it. */
export const INSISTENCE_LEVELS = ['off', 'gentle', 'insistent', 'relentless'] as const;

export type RoutineInsistence = (typeof INSISTENCE_LEVELS)[number];

/** What one notch actually does, so no caller re-derives it from the name. */
export interface InsistenceProfile {
  /**
   * Remind about every item, ignoring its own `remind` switch.
   *
   * The single most valuable thing the dial does, and the reason `gentle`
   * exists: turning `remind` on twenty-nine times is the friction nobody gets
   * through, so two thirds of a long routine stays silent for ever.
   */
  readonly remindEverything: boolean;
  /**
   * Minutes after a bucket's reminder time at which to ask again.
   *
   * Always starts at 0 — that is the ordinary grouped reminder — so a single
   * entry means "no repeats". Widening rather than evenly spaced: close while
   * you have just been asked, further apart once it is clear you are busy.
   */
  readonly bucketOffsets: readonly number[];
  /**
   * Ladder every timed item too, not only the ones that asked.
   *
   * Rationed by `MAX_NAGGING_PER_DAY` exactly as the per-item switch is, and
   * sharing the same count — six of her items are timed to 07:00, and six
   * ladders from one minute would be thirty-six notifications for one morning.
   */
  readonly ladderTimed: boolean;
  /**
   * Whether the repeats break through a Focus mode.
   *
   * Off at `gentle`, which is what makes it gentle: it is the *coverage* notch,
   * not a louder one. Marking everything Time Sensitive is the notification
   * equivalent of writing in capitals, and iOS lets the whole category be
   * switched off in a single tap.
   */
  readonly audible: boolean;
  /** Days ahead to plan. Shorter at the loudest notch; see the header. */
  readonly horizonDays: number;
}

const PROFILES: Readonly<Record<RoutineInsistence, InsistenceProfile>> = {
  off: {
    remindEverything: false,
    bucketOffsets: [0],
    ladderTimed: false,
    audible: false,
    horizonDays: 3,
  },
  gentle: {
    remindEverything: true,
    bucketOffsets: [0],
    ladderTimed: false,
    audible: false,
    horizonDays: 3,
  },
  insistent: {
    remindEverything: true,
    bucketOffsets: [0, 45, 120],
    ladderTimed: false,
    audible: true,
    horizonDays: 3,
  },
  relentless: {
    remindEverything: true,
    bucketOffsets: [0, 20, 45, 90, 150],
    ladderTimed: true,
    audible: true,
    horizonDays: 2,
  },
};

export function insistenceProfile(level: RoutineInsistence): InsistenceProfile {
  return PROFILES[level];
}

/** Whether a stored or incoming value is one of the notches. */
export function isInsistence(value: unknown): value is RoutineInsistence {
  return (INSISTENCE_LEVELS as readonly unknown[]).includes(value);
}

/**
 * What the dial says it will do, in the reader's terms.
 *
 * In `core` rather than the settings screen because it has to stay true to
 * `PROFILES`, and a sentence written beside a switch drifts from the switch —
 * `docs/DECISIONS.md` has an entry about settings copy describing effects
 * rather than reasoning, and this is the mechanism for keeping it honest.
 */
export function describeInsistence(level: RoutineInsistence): string {
  const profile = PROFILES[level];
  const repeats = profile.bucketOffsets.length - 1;

  if (level === 'off') return 'Only the items you have switched on individually.';

  const parts = ['Reminds you about everything in your routine'];
  if (repeats > 0) {
    parts.push(
      repeats === 1
        ? 'and asks once more about each part of the day'
        : `and asks ${String(repeats)} more times about each part of the day`,
    );
  }
  if (profile.ladderTimed) parts.push('with a repeating alert on timed items');
  const sentence = `${parts.join(', ')}.`;

  const loud = profile.audible ? ' Makes a sound and breaks through Focus.' : '';
  const horizon =
    profile.horizonDays < 3
      ? ` Plans ${String(profile.horizonDays)} days ahead rather than 3.`
      : '';
  return `${sentence}${loud}${horizon}`;
}
