/** Addresses of grok.com pages: a chat, a project page, or a bot page. */

export const GROK_ORIGIN = 'https://grok.com';
export const GROK_ASSETS_ORIGIN = 'https://assets.grok.com';

const UUID_TEXT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IS_UUID = new RegExp(`^${UUID_TEXT}$`, 'i');
const BOT_PAGE = new RegExp(`^/bot/(${UUID_TEXT})(?:/|$)`, 'i');
const CHAT_SOMEWHERE = new RegExp(`(?:^|/)c/(${UUID_TEXT})(?:/|$)`, 'i');
const PROJECT_PAGE = new RegExp(`^/project/(${UUID_TEXT})(?:/|$)`, 'i');

/** The chat (or bot) a Grok page shows, and the answer picked out of it. */
export interface GrokAddress {
  id: string;
  responseId: string | null;
}

function grokLocation(url: string | undefined): URL | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.origin === GROK_ORIGIN ? parsed : null;
  } catch {
    return null;
  }
}

function uuidParam(parsed: URL, name: string): string | null {
  const value = parsed.searchParams.get(name);
  return value !== null && IS_UUID.test(value) ? value : null;
}

/**
 * What a Grok page shows: a bot transcript, a chat (from `/c/<uuid>` anywhere in
 * the path, or a project page's `chat` query), with the `rid` answer when one is
 * asked for. Null for every other page.
 */
export function parseGrokUrl(url: string | undefined): GrokAddress | null {
  const parsed = grokLocation(url);
  if (!parsed) return null;
  const bot = BOT_PAGE.exec(parsed.pathname);
  if (bot) return { id: `bot-${bot[1]!}`, responseId: null };
  const responseId = uuidParam(parsed, 'rid');
  const chat = CHAT_SOMEWHERE.exec(parsed.pathname);
  if (chat) return { id: chat[1]!.toLowerCase(), responseId };
  if (PROJECT_PAGE.test(parsed.pathname)) {
    const chosen = uuidParam(parsed, 'chat');
    return chosen === null ? null : { id: chosen.toLowerCase(), responseId };
  }
  return null;
}

/** The conversation id of a Grok page, or null. */
export function grokConversationId(url: string | undefined): string | null {
  return parseGrokUrl(url)?.id ?? null;
}

/** The project id of a `/project/<uuid>` page, lower-cased, or null. */
export function grokProjectId(url: string | undefined): string | null {
  const parsed = grokLocation(url);
  if (!parsed) return null;
  const project = PROJECT_PAGE.exec(parsed.pathname);
  return project ? project[1]!.toLowerCase() : null;
}

/** The chat id under which a Grok Bot's transcript is listed. */
export function grokBotChatId(agentId: string): string {
  return `bot-${agentId}`;
}

/** The agent id of a Grok Bot chat id, keeping its case; null for other chats. */
export function grokBotAgentId(chatId: string): string | null {
  return chatId.startsWith('bot-') ? chatId.slice('bot-'.length) : null;
}
