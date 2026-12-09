/**
 * Small helpers for the chat lists kept in chrome.storage.local: reading one key,
 * writing one key, and a one-at-a-time line for writes.
 */
import type { ConversationSummary } from '../../model/conversation';

/** Reads one key; whatever is stored there, or undefined when nothing is. */
export async function readKey(key: string): Promise<unknown> {
  const found = await chrome.storage.local.get(key);
  return found[key];
}

export async function writeKey(key: string, value: unknown): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

/** A summary the lists can use: its id, title and url are text. */
export function isUsableSummary(entry: unknown): entry is ConversationSummary {
  if (typeof entry !== 'object' || entry === null) return false;
  const { id, title, url } = entry as Record<string, unknown>;
  return typeof id === 'string' && typeof title === 'string' && typeof url === 'string';
}

export function usableSummaries(entries: readonly unknown[]): ConversationSummary[] {
  return entries.filter(isUsableSummary);
}

/**
 * Runs jobs strictly one after another. A job that fails does not stop the line;
 * its error goes nowhere. `enqueue` and `drained` give a promise that settles once
 * every job handed in so far is over.
 */
export class WriteLine {
  private last: Promise<void> = Promise.resolve();

  enqueue(job: () => Promise<unknown>): Promise<void> {
    const ignore = () => undefined;
    this.last = this.last.then(job).then(ignore, ignore);
    return this.last;
  }

  drained(): Promise<void> {
    return this.last;
  }
}
