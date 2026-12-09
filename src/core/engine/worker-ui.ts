/** Service worker UI helpers: wake lock, toolbar action badge, and chat outline preview. */
import type { Conversation, Message } from '../../model/conversation';
import type { ChatOutline } from '../../shared/messages';

type OutlineMessage = ChatOutline['messages'][number];

const WAKE_PING_MS = 20_000;
const MAX_PREVIEW_CHARS = 400;

/** Keeps Chrome's service worker alive by periodically invoking an extension API. */
export function keepAwake(): () => void {
  const handle = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  }, WAKE_PING_MS);
  return () => clearInterval(handle);
}

export type BadgeState = 'working' | 'done' | 'partial' | 'failed';

type BadgeTuple = readonly [glyph: string, fill: string, ink: string];

const PALETTE = new Map<BadgeState, BadgeTuple>([
  ['working', ['…', '#2563eb', '#ffffff']],
  ['done', ['✓', '#15803d', '#ffffff']],
  ['partial', ['!', '#ffb000', '#14161f']],
  ['failed', ['!', '#b91c1c', '#ffffff']],
]);

/**
 * Updates or clears the toolbar badge, one Chrome call after the other, and never throws:
 * a tab that has closed just ends the sequence. A final mark clears itself after
 * `clearAfterMs` (also when that is 0).
 */
export async function setBadge(
  state: BadgeState | null,
  options: { tabId?: number; clearAfterMs: number },
): Promise<void> {
  const { tabId, clearAfterMs } = options;
  const target = tabId === undefined ? {} : { tabId };
  try {
    if (state === null) {
      await chrome.action.setBadgeText({ ...target, text: '' });
      return;
    }
    const [glyph, fill, ink] = PALETTE.get(state) as BadgeTuple;
    await chrome.action.setBadgeBackgroundColor({ ...target, color: fill });
    await chrome.action.setBadgeTextColor({ ...target, color: ink });
    await chrome.action.setBadgeText({ ...target, text: glyph });
    if (state !== 'working') {
      setTimeout(() => void setBadge(null, { ...target, clearAfterMs }), clearAfterMs);
    }
  } catch {
    // The tab may have been closed.
  }
}

const PREVIEW_FILTERS: readonly (readonly [RegExp, string])[] = [
  [/```[\s\S]*?```/g, '[code]'],
  [/!?\[([^\]]*)\]\([^)]*\)/g, '$1'],
  [/[#>*_`~|]+/g, ' '],
  [/\s+/g, ' '],
];

function extractPreview(message: Message): string {
  const textParts: string[] = [];
  for (const block of message.blocks) {
    if (block.type === 'text') textParts.push(block.markdown);
  }
  let normalized = textParts.join(' ');
  for (const [pattern, replacement] of PREVIEW_FILTERS) {
    normalized = normalized.replace(pattern, replacement);
  }
  normalized = normalized.trim();
  return normalized.length > MAX_PREVIEW_CHARS
    ? `${normalized.slice(0, MAX_PREVIEW_CHARS - 1)}…`
    : normalized;
}

function toOutlineEntry(message: Message): OutlineMessage {
  const files: string[] = [];
  for (const att of message.attachments) files.push(att.name);
  return {
    id: message.id,
    role: message.role,
    createdAt: message.createdAt,
    preview: extractPreview(message),
    files,
  };
}

/** Builds a lightweight message outline for the message picker screen. */
export function outline(conversation: Conversation): ChatOutline {
  const { title, platform, messages } = conversation;
  return {
    title,
    platform,
    messages: messages.map(toOutlineEntry),
  };
}
