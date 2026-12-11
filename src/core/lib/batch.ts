/**
 * Writing many rows as one action, a few at a time.
 *
 * In `core/lib` rather than `core/chore`: nothing here knows what a chore is,
 * and the first version landed under `chore/` only because that is where the
 * extraction happened. It is the one async module in the engine, which is
 * worth noting — `core` is the pure, Date-free layer — but it qualifies on
 * the rule that actually matters: no `Date`, no React, no Supabase, nothing
 * imported from outside `core`. The write arrives as a callback, which is
 * what makes it testable, and is also why it does not need to live beside the
 * hook that supplies one.
 *
 * Extracted from `useArchiveChores` because it was a hand-rolled batching
 * loop, a `Promise.allSettled` and a failure-collection pass with no test
 * anywhere in the repo — and it exists *because* the thing it replaced lost
 * errors silently. Replacing a silent-failure path with an untested one is not
 * much of a trade.
 *
 * Pure, and takes the write as a callback, so the batching, the index
 * alignment and the failure collection can be checked without a network, a
 * `QueryClient` or a component.
 */

/**
 * How many rows are written at once.
 *
 * A few at a time rather than all at once or strictly one by one. 286
 * concurrent PATCHes is a thundering herd at the connection pool; 286
 * sequential round trips is most of a minute of staring. Four keeps the pool
 * happy and finishes 286 in a handful of seconds.
 */
export const WRITE_CONCURRENCY = 4;

export interface BulkWriteResult {
  /** Titles that did not get written, for telling the person what is left. */
  readonly failed: readonly string[];
  /**
   * The first error, for telling them *why*.
   *
   * Without it a systemic failure — an expired session, an RLS denial, no
   * network — reads as a wall of 286 chore names with no cause and no
   * suggestion, and pressing the button again produces the same wall. The
   * first one is enough: when a bulk action fails wholesale, it fails for one
   * reason.
   */
  readonly firstError: Error | null;
}

/**
 * Run `write` over `items`, `concurrency` at a time, collecting what failed.
 *
 * One failure must not abandon the rest: partly applied is the honest outcome
 * of a bulk action over a flaky connection, and it is reported rather than
 * thrown. This never rejects, however much of it fails.
 */
export async function writeInBatches<T extends { readonly title: string }>(
  items: readonly T[],
  write: (item: T) => Promise<unknown>,
  concurrency: number = WRITE_CONCURRENCY,
): Promise<BulkWriteResult> {
  const failed: string[] = [];
  let firstError: Error | null = null;
  /*
   * A concurrency of zero or less would loop for ever on a non-empty list.
   *
   * `Number.isFinite` rather than `Math.max(1, Math.floor(n))` alone, which
   * was the first version and which is `NaN` for a `NaN` input: `slice(0,
   * NaN)` is empty, `i += NaN` ends the loop immediately, and the function
   * returns `{ failed: [] }` having written nothing. A silent total loss
   * reported as complete success, in the module whose entire reason for
   * existing is that the previous one lost errors quietly.
   *
   * The fall-back is the constant, not a parameter. A `fallback` argument was
   * added here briefly and was itself unvalidated, so `writeInBatches(items,
   * write, NaN, 0)` reopened the infinite loop and `(…, NaN, NaN)` reopened
   * the silent loss — a guard with a hole in exactly the shape of the thing
   * it guards.
   */
  const size = Number.isFinite(concurrency)
    ? Math.max(1, Math.floor(concurrency))
    : WRITE_CONCURRENCY;

  for (let i = 0; i < items.length; i += size) {
    const batch = items.slice(i, i + size);
    /*
     * Each write reports its own outcome, rather than `allSettled` plus an
     * index back into the batch.
     *
     * The index version is what this was, and it is a hazard with no symptom:
     * if `settled[n]` and `batch[n]` ever drift, the failure banner names
     * chores that were written fine and stays quiet about the ones that were
     * not, while everything else about the run looks correct. Carrying the
     * title through the promise removes the correspondence instead of testing
     * it. The `catch` also covers a `write` that throws synchronously, which
     * `allSettled` over a bare `map` would not.
     */
    const outcomes = await Promise.all(
      batch.map(async (item): Promise<string | null> => {
        try {
          await write(item);
          return null;
        } catch (error) {
          firstError ??= error instanceof Error ? error : new Error(String(error));
          return item.title;
        }
      }),
    );
    for (const title of outcomes) if (title !== null) failed.push(title);
  }

  return { failed, firstError };
}
