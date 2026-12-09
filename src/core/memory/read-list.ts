/**
 * The chat list last read from a platform, kept so the export page can show it
 * again at once, plus the newest Takeout time seen for that platform.
 */
import type { ConversationList, ConversationSummary } from '../../model/conversation';
import type { Platform } from '../../shared/platform';
import { readKey, usableSummaries, writeKey, WriteLine } from './local-store';

export interface CachedList {
  conversations: ConversationSummary[];
  incomplete?: boolean;
  gone?: string[];
}

const MOST_CHATS = 10_000;
const MOST_GONE = 2_000;

/** List writes and Takeout-time writes share this one line. */
const line = new WriteLine();

export const listKey = (platform: Platform): string => `listed:${platform}`;
const takeoutKey = (platform: Platform): string => `takeoutUntil:${platform}`;

/** Builds a CachedList with its keys always in the same order, leaving out empty ones. */
function shape(chats: ConversationSummary[], incomplete: boolean, gone?: string[]): CachedList {
  const out: CachedList = { conversations: chats };
  if (incomplete) out.incomplete = true;
  if (gone) out.gone = gone;
  return out;
}

export async function loadList(platform: Platform): Promise<CachedList | null> {
  let raw: unknown;
  try {
    raw = await readKey(listKey(platform));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.conversations)) return null;
  const gone = Array.isArray(record.gone)
    ? (record.gone as unknown[]).filter((id): id is string => typeof id === 'string')
    : undefined;
  return shape(
    usableSummaries(record.conversations as unknown[]),
    Boolean(record.incomplete),
    gone,
  );
}

/**
 * Combines a fresh read with what was kept. A read that went all the way replaces
 * the kept chats; a partial one goes in front of them.
 */
export function mergeList(read: ConversationList, cached: CachedList | null): CachedList {
  const removed = new Set(cached?.gone ?? []);
  const fresh = read.conversations.filter((chat) => !removed.has(chat.id));
  const readIsPartial = Boolean(read.incomplete);
  const keptGone = cached?.gone?.length ? cached.gone : undefined;

  const complete = !read.reachedKnown && !read.incomplete;
  if (complete || !cached) return shape(fresh, readIsPartial, keptGone);

  const freshIds = new Set(fresh.map((chat) => chat.id));
  const older = cached.conversations.filter((chat) => !freshIds.has(chat.id));
  const chats = [...fresh, ...older].slice(0, MOST_CHATS);
  const keepOldFlag = Boolean(read.reachedKnown) || Boolean(read.incomplete?.stopped);
  const incomplete = keepOldFlag ? Boolean(cached.incomplete) : readIsPartial;
  return shape(chats, incomplete, keptGone);
}

export function saveList(platform: Platform, list: CachedList): Promise<void> {
  return line.enqueue(() => writeKey(listKey(platform), list));
}

export function forgetList(platform: Platform): Promise<void> {
  return line.enqueue(() => chrome.storage.local.remove(listKey(platform)));
}

/** Keeps the stored list in step with one chat that was deleted or renamed. */
export function refreshListed(
  platform: Platform,
  id: string,
  now: { title: string } | 'gone',
): Promise<void> {
  return line.enqueue(async () => {
    const kept = await loadList(platform);
    if (!kept) return;
    if (now === 'gone') {
      const gone = kept.gone ?? [];
      if (gone.includes(id)) return;
      const chats = kept.conversations.filter((chat) => chat.id !== id);
      const next = shape(chats, Boolean(kept.incomplete), [...gone, id].slice(-MOST_GONE));
      await writeKey(listKey(platform), next);
      return;
    }
    const at = kept.conversations.findIndex((chat) => chat.id === id);
    const current = kept.conversations[at];
    if (!current || !now.title || current.title === now.title) return;
    const chats = [...kept.conversations];
    chats[at] = { ...current, title: now.title };
    await writeKey(listKey(platform), { ...kept, conversations: chats });
  });
}

export async function loadTakeoutUntil(platform: Platform): Promise<string | null> {
  try {
    const value = await readKey(takeoutKey(platform));
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Stores `time` unless a later (by string order) time is already stored. */
export function rememberTakeoutUntil(platform: Platform, time: string): Promise<void> {
  return line.enqueue(async () => {
    const stored = await loadTakeoutUntil(platform);
    if (stored === null || time > stored) await writeKey(takeoutKey(platform), time);
  });
}
