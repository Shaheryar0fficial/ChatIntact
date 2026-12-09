/**
 * Chats that only a search turned up, and where the search left off, so a later
 * visit to the export page can show them and carry on.
 */
import type { SweepState } from '../../adapters/gemini/search';
import type { ConversationSummary } from '../../model/conversation';
import type { Platform } from '../../shared/platform';
import { readKey, usableSummaries, writeKey, WriteLine } from './local-store';

type Chat = ConversationSummary;
type Change = { title: string; updatedAt?: string | null } | 'gone';

const CAPACITY = 5_000;

/** Storage keys of one platform's search results. */
const keysOf = (platform: Platform) => ({
  chats: `searchFound:${platform}`,
  state: `searchState:${platform}`,
});

export const foundKey = (platform: Platform): string => keysOf(platform).chats;

/** Everything here writes through this single line, separate from the read list's. */
const writes = new WriteLine();

/**
 * Old entries keep their place unless a newer entry has the same id; the newer
 * ones then follow, each id once, at the spot of its last appearance.
 */
export function mergeFound(previous: readonly Chat[], more: readonly Chat[]): Chat[] {
  const lastSeenAt = new Map(more.map((chat, at) => [chat.id, at] as const));
  const newer = more.filter((chat, at) => lastSeenAt.get(chat.id) === at);
  const oldOnes = new Map(previous.map((chat) => [chat.id, chat] as const));
  const untouched = [...oldOnes.values()].filter((chat) => !lastSeenAt.has(chat.id));
  return untouched.concat(newer).slice(-CAPACITY);
}

export function loadFound(platform: Platform): Promise<Chat[]> {
  return readKey(keysOf(platform).chats).then(
    (stored) => (Array.isArray(stored) ? usableSummaries(stored) : []),
    () => [],
  );
}

export function rememberFound(platform: Platform, more: readonly Chat[]): Promise<void> {
  if (!more.length) return writes.drained();
  return writes.enqueue(async () => {
    const before = await loadFound(platform);
    return writeKey(keysOf(platform).chats, mergeFound(before, more));
  });
}

export function forgetFound(platform: Platform): Promise<void> {
  const { chats, state } = keysOf(platform);
  return writes.enqueue(() => chrome.storage.local.remove([chats, state]));
}

/** A stored value counts as a sweep state when its three parts are all lists. */
function looksLikeState(value: unknown): value is SweepState {
  if (typeof value !== 'object' || value === null) return false;
  const parts: unknown[] = [
    (value as Record<string, unknown>).asked,
    (value as Record<string, unknown>).words,
    (value as Record<string, unknown>).seen,
  ];
  return !parts.some((part) => !Array.isArray(part));
}

export function loadSearchState(platform: Platform): Promise<SweepState | null> {
  return readKey(keysOf(platform).state).then(
    (stored) => (looksLikeState(stored) ? stored : null),
    () => null,
  );
}

export function saveSearchState(platform: Platform, state: SweepState): Promise<void> {
  return writes.enqueue(() => writeKey(keysOf(platform).state, state));
}

/** What a stored chat becomes after a change, or null when it stays as it is. */
function changed(chat: Chat, change: Exclude<Change, 'gone'>): Chat | null {
  const title = change.title || chat.title;
  const updatedAt = change.updatedAt ?? chat.updatedAt;
  const same = title === chat.title && updatedAt === chat.updatedAt;
  return same ? null : { ...chat, title, updatedAt };
}

/** Keeps a found chat in step after it was deleted, renamed or changed. */
export function refreshFound(platform: Platform, id: string, now: Change): Promise<void> {
  return writes.enqueue(async () => {
    const stored = await loadFound(platform);
    const position = stored.findIndex((chat) => chat.id === id);
    if (position < 0) return;

    const list = [...stored];
    if (now === 'gone') {
      list.splice(position, 1);
    } else {
      const replacement = changed(list[position]!, now);
      if (!replacement) return;
      list[position] = replacement;
    }
    await writeKey(keysOf(platform).chats, list);
  });
}
