import { describe, expect, it } from 'vitest';
import { PARALLEL_FILES, runLimited } from '../../src/core/tasks/limited';

const tick = () => new Promise<void>((done) => setTimeout(done, 1));

describe('runLimited', () => {
  it('runs four downloads at a time by default constant', () => {
    expect(PARALLEL_FILES).toBe(4);
  });

  it('never exceeds the width and starts in order', async () => {
    let busy = 0;
    let peak = 0;
    const started: number[] = [];
    await runLimited([10, 20, 30, 40, 50, 60, 70], 3, async (value, position) => {
      started.push(position);
      busy++;
      peak = Math.max(peak, busy);
      await tick();
      busy--;
      expect(value).toBe((position + 1) * 10);
    });
    expect(peak).toBe(3);
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('treats a width below one as one', async () => {
    let busy = 0;
    let peak = 0;
    await runLimited(['x', 'y', 'z'], 0, async () => {
      peak = Math.max(peak, ++busy);
      await tick();
      busy--;
    });
    expect(peak).toBe(1);
  });

  it('resolves for an empty list', async () => {
    await expect(runLimited([], 5, () => Promise.resolve())).resolves.toBeUndefined();
  });

  it('stops starting work after a failure and reports the first one', async () => {
    const seen: string[] = [];
    const run = runLimited(['ok', 'bad', 'worse', 'later', 'never'], 2, async (item) => {
      seen.push(item);
      await tick();
      if (item === 'bad') throw new Error('bad one');
      if (item === 'worse') throw new Error('worse one');
    });
    await expect(run).rejects.toThrow('bad one');
    expect(seen).not.toContain('never');
  });
});
