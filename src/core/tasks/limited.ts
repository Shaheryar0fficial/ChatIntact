/** How many file downloads run side by side. */
export const PARALLEL_FILES = 4;

/**
 * Runs `work` on each entry with at most `width` running at once, starting them in
 * list order. Once anything fails nothing new starts; the call waits for the busy
 * workers and then rejects with the earliest failure.
 */
export async function runLimited<T>(
  entries: readonly T[],
  width: number,
  work: (entry: T, position: number) => unknown,
): Promise<void> {
  const lanes = Math.max(1, Math.min(width, entries.length));
  let cursor = 0;
  let failed = false;
  let firstFailure: unknown;

  const lane = async () => {
    while (!failed && cursor < entries.length) {
      const position = cursor++;
      try {
        await work(entries[position] as T, position);
      } catch (problem) {
        if (!failed) {
          failed = true;
          firstFailure = problem;
        }
      }
    }
  };

  const running: Promise<void>[] = [];
  for (let n = 0; n < lanes; n++) running.push(lane());
  await Promise.all(running);
  if (failed) throw firstFailure;
}
