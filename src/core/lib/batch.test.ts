import { writeInBatches, WRITE_CONCURRENCY } from './batch';

const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `id-${String(i)}`, title: `Chore ${String(i)}` }));

describe('writing many rows a few at a time', () => {
  it('writes every row exactly once', async () => {
    const seen: string[] = [];
    const result = await writeInBatches(items(10), async (item) => {
      seen.push(item.id);
      return Promise.resolve();
    });

    expect(seen).toHaveLength(10);
    expect(new Set(seen).size).toBe(10);
    expect(result.failed).toEqual([]);
    expect(result.firstError).toBeNull();
  });

  it('writes a count that is not a multiple of the batch size', async () => {
    /*
     * The off-by-one that would be invisible. `slice(i, i + size)` past the
     * end returns a short array rather than throwing, so a wrong bound skips
     * or double-writes the tail and nothing surfaces.
     */
    const seen: string[] = [];
    await writeInBatches(
      items(9),
      async (item) => {
        seen.push(item.id);
        return Promise.resolve();
      },
      4,
    );

    expect(seen).toEqual(items(9).map((i) => i.id));
  });

  it('writes nothing for an empty list', async () => {
    const write = jest.fn(async () => Promise.resolve());
    const result = await writeInBatches([], write);

    expect(write).not.toHaveBeenCalled();
    expect(result.failed).toEqual([]);
  });

  it('runs a batch concurrently rather than one at a time', async () => {
    /*
     * The point of the whole function. If this ran sequentially the batching
     * would be pure ceremony — 286 round trips is most of a minute — and
     * nothing else in the suite would be able to tell.
     */
    let live = 0;
    let peak = 0;
    const release: (() => void)[] = [];

    const pending = writeInBatches(
      items(4),
      async () => {
        live += 1;
        peak = Math.max(peak, live);
        await new Promise<void>((resolve) => release.push(resolve));
        live -= 1;
      },
      4,
    );

    // All four started before any finished.
    await Promise.resolve();
    expect(peak).toBe(4);
    release.forEach((r) => {
      r();
    });
    await pending;
  });

  it('does not start the next batch until the current one settles', async () => {
    // The other half: concurrency is bounded, not unlimited.
    let live = 0;
    let peak = 0;
    const release: (() => void)[] = [];

    const pending = writeInBatches(
      items(8),
      async () => {
        live += 1;
        peak = Math.max(peak, live);
        await new Promise<void>((resolve) => release.push(resolve));
        live -= 1;
      },
      2,
    );

    await Promise.resolve();
    expect(peak).toBe(2);

    // Let everything through, a wave at a time.
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
      release.forEach((r) => {
        r();
      });
      release.length = 0;
      await Promise.resolve();
    }
    await pending;
    expect(peak).toBe(2);
  });
});

describe('when some of the writes fail', () => {
  it('keeps going and names what did not land', async () => {
    const result = await writeInBatches(
      items(6),
      async (item) =>
        item.id === 'id-1' || item.id === 'id-4'
          ? Promise.reject(new Error('timeout'))
          : Promise.resolve(),
      4,
    );

    expect(result.failed).toEqual(['Chore 1', 'Chore 4']);
  });

  it('writes the rows after a failure rather than abandoning them', async () => {
    // A bare `Promise.all` over the writes would abandon every later batch on
    // the first rejection, and the person would be told nothing about them.
    const written: string[] = [];
    await writeInBatches(
      items(8),
      async (item) => {
        if (item.id === 'id-0') return Promise.reject(new Error('timeout'));
        written.push(item.id);
        return Promise.resolve();
      },
      4,
    );

    expect(written).toHaveLength(7);
    expect(written).toContain('id-7');
  });

  it('names the row that failed, not the one beside it', async () => {
    /*
     * The correspondence between a result and its row. The first version
     * indexed back into the batch from `allSettled`, which is right until it
     * is not: if the two drift, the failure banner names chores that were
     * written fine and stays quiet about the ones that were not, and
     * everything else about the run looks correct.
     */
    const result = await writeInBatches(
      [
        { title: 'First' },
        { title: 'Second' },
        { title: 'Third' },
        { title: 'Fourth' },
        { title: 'Fifth' },
      ],
      async (item) =>
        item.title === 'Third' ? Promise.reject(new Error('no')) : Promise.resolve(),
      2,
    );

    expect(result.failed).toEqual(['Third']);
  });

  it('reports every failure, not just the last', async () => {
    // The defect the bulk path exists to fix, one layer down: a loop of
    // `mutate()` through a single observer reported only the final result.
    const result = await writeInBatches(items(5), async () => Promise.reject(new Error('down')), 2);

    expect(result.failed).toHaveLength(5);
  });

  it('reports a write that throws synchronously rather than escaping', async () => {
    // `allSettled` over a bare `map` would let this one through: the throw
    // happens while building the array, before any promise exists.
    const result = await writeInBatches(items(2), () => {
      throw new Error('bad call');
    });

    expect(result.failed).toEqual(['Chore 0', 'Chore 1']);
  });

  it('never rejects, however much fails', async () => {
    await expect(
      writeInBatches(items(3), async () => Promise.reject(new Error('down'))),
    ).resolves.toEqual({
      failed: ['Chore 0', 'Chore 1', 'Chore 2'],
      firstError: new Error('down'),
    });
  });

  it('carries an error, so a wall of titles has a cause', async () => {
    /*
     * Without this, an expired session reads as 286 chore names and nothing
     * else: no message, no suggestion, and pressing the button again produces
     * the same wall. When a bulk action fails wholesale it fails for one
     * reason, so one of them is enough.
     *
     * "An error", not "the first by index". Writes in a batch run
     * concurrently, so `firstError ??=` records whichever `catch` runs first
     * — with real network writes that is the one that failed fastest, not the
     * one earliest in the list. A test asserting `'no: id-0'` would pass only
     * because a fixture that rejects synchronously settles in input order,
     * and would be stating a guarantee the code does not make.
     */
    const result = await writeInBatches(items(4), async (item) =>
      Promise.reject(new Error(`no: ${item.id}`)),
    );

    expect(result.firstError).toBeInstanceOf(Error);
    expect(result.failed.some((title) => result.firstError?.message.includes('id'))).toBe(true);
  });

  it('carries the error from whichever write failed, not a made-up one', async () => {
    // One failure, so there is no ambiguity about which error it should be.
    const result = await writeInBatches(items(4), async (item) =>
      item.id === 'id-2' ? Promise.reject(new Error('RLS denied')) : Promise.resolve(),
    );

    expect(result.firstError?.message).toBe('RLS denied');
    expect(result.failed).toEqual(['Chore 2']);
  });

  it('wraps a thrown non-Error so the caller always gets a message', async () => {
    const result = await writeInBatches(items(1), () => {
      throw 'just a string';
    });

    expect(result.firstError?.message).toBe('just a string');
  });
});

describe('the batch size', () => {
  it('defaults to the shared constant', async () => {
    let peak = 0;
    let live = 0;
    const release: (() => void)[] = [];

    const pending = writeInBatches(items(WRITE_CONCURRENCY * 2), async () => {
      live += 1;
      peak = Math.max(peak, live);
      await new Promise<void>((resolve) => release.push(resolve));
      live -= 1;
    });

    await Promise.resolve();
    expect(peak).toBe(WRITE_CONCURRENCY);
    for (let i = 0; i < 4; i += 1) {
      await Promise.resolve();
      release.forEach((r) => {
        r();
      });
      release.length = 0;
      await Promise.resolve();
    }
    await pending;
  });

  it('treats a nonsense size as one rather than looping for ever', async () => {
    // `i += 0` never advances. A guard rather than a crash, because the only
    // way to reach it is a caller bug and hanging is the worst failure mode.
    const seen: string[] = [];
    const result = await writeInBatches(
      items(3),
      async (item) => {
        seen.push(item.id);
        return Promise.resolve();
      },
      0,
    );

    expect(seen).toHaveLength(3);
    expect(result.failed).toEqual([]);
  });

  it.each([NaN, Number.POSITIVE_INFINITY])(
    'still writes everything when the size is %p',
    async (size) => {
      /*
       * The silent total loss. `Math.max(1, Math.floor(NaN))` is `NaN`, so
       * `slice(0, NaN)` is empty and `i += NaN` ends the loop on the first
       * pass: nothing written, `{ failed: [] }` returned, and the caller
       * reports complete success. Exactly the failure this module exists to
       * prevent, introduced by the guard meant to prevent it.
       */
      const seen: string[] = [];
      const result = await writeInBatches(
        items(5),
        async (item) => {
          seen.push(item.id);
          return Promise.resolve();
        },
        size,
      );

      expect(seen).toHaveLength(5);
      expect(result.failed).toEqual([]);
    },
  );
});
