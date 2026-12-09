/** Reading Takeout files for Gemini chat IDs and running paced batched lookups. */
import type { ConversationSummary } from '../../model/conversation';
import { takeoutChatIds } from '../../takeout/activity';
import { readActivity } from '../../takeout/source';

export { takeoutChatIds };

export interface LookupAnswer {
  conversations: ConversationSummary[];
  missing: string[];
  failed: string[];
}

export type LookupProgress =
  | { phase: 'first'; done: number; total: number }
  | { phase: 'again'; done: number; total: number; waiting: boolean };

export interface LookupOptions {
  onFound: (conversations: ConversationSummary[]) => void;
  onProgress?: (progress: LookupProgress) => void;
  stopped?: () => boolean;
  sleep?: (ms: number) => Promise<void>;
}

const CHUNK_SIZE = 20;
const INITIAL_PARALLEL = 4;
const THROTTLED_DELAY_MS = 3_000;
const BACKOFF_SCHEDULE_MS = [30_000, 60_000, 120_000] as const;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Extract unique Gemini chat IDs (newest-used first) and latest timestamp from a Takeout file. */
export async function readTakeout(file: File): Promise<{ ids: string[]; newest: string | null }> {
  const lists = await readActivity({ kind: 'files', files: [file] });
  const collected = new Set<string>();
  let newest: string | null = null;

  for (const activity of lists) {
    if (!Array.isArray(activity)) continue;
    for (const id of takeoutChatIds(activity)) {
      collected.add(id);
    }
    for (const entry of activity as unknown[]) {
      if (typeof entry !== 'object' || entry === null) continue;
      const when = (entry as { time?: unknown }).time;
      if (typeof when === 'string' && (newest === null || when > newest)) {
        newest = when;
      }
    }
  }

  return { ids: Array.from(collected), newest };
}

/** Query Gemini for a list of chat IDs in batches, slowing down and retrying failed IDs. */
export async function lookupAll(
  ids: readonly string[],
  ask: (batch: string[], atOnce: number) => Promise<LookupAnswer>,
  options: LookupOptions,
): Promise<{ added: number; missing: number; failed: number }> {
  const isStopped = options.stopped ?? (() => false);
  const pause = options.sleep ?? defaultSleep;
  const emitProgress = options.onProgress;

  let atOnce = INITIAL_PARALLEL;
  let added = 0;
  let missing = 0;
  let pendingFailed: string[] = [];

  const runPass = async (
    targetIds: readonly string[],
    notify: (done: number) => void,
  ): Promise<number> => {
    let reached = 0;
    for (let cursor = 0; cursor < targetIds.length; cursor += CHUNK_SIZE) {
      if (isStopped()) break;
      if (cursor > 0 && atOnce === 1) {
        await pause(THROTTLED_DELAY_MS);
        if (isStopped()) break;
      }
      const batch = targetIds.slice(cursor, cursor + CHUNK_SIZE);
      const reply = await ask(batch, atOnce);
      options.onFound(reply.conversations);
      added += reply.conversations.length;
      missing += reply.missing.length;
      if (reply.failed.length > 0) {
        pendingFailed.push(...reply.failed);
        atOnce = 1;
      }
      reached = Math.min(cursor + CHUNK_SIZE, targetIds.length);
      notify(reached);
    }
    return reached;
  };

  await runPass(ids, (done) => {
    emitProgress?.({ phase: 'first', done, total: ids.length });
  });

  for (const waitMs of BACKOFF_SCHEDULE_MS) {
    if (pendingFailed.length === 0 || isStopped()) break;
    const retryBatch = pendingFailed;
    pendingFailed = [];
    atOnce = 1;
    emitProgress?.({ phase: 'again', done: 0, total: retryBatch.length, waiting: true });
    await pause(waitMs);
    const done = isStopped()
      ? 0
      : await runPass(retryBatch, (count) => {
          emitProgress?.({ phase: 'again', done: count, total: retryBatch.length, waiting: false });
        });
    if (done < retryBatch.length) {
      pendingFailed.push(...retryBatch.slice(done));
    }
  }

  return { added, missing, failed: pendingFailed.length };
}
