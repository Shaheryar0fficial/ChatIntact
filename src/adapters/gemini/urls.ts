/** Addresses of gemini.google.com pages: chats, Gems, notebooks, accounts. */

export const GEMINI_ORIGIN = 'https://gemini.google.com';

const ACCOUNT = /^\/u\/(\d+)(?=\/|$)/;
const APP_CHAT = /^\/app\/([0-9a-f]{16})(?:\/|$)/;
const GEM_CHAT = /^\/gem\/([^/]+)\/([0-9a-f]{16})(?:\/|$)/;
const NOTEBOOK = /^\/notebook\/([0-9a-f-]{36})(?:\/|$)/i;

/** What a Gemini chat page shows: the chat, the account, and its Gem. */
export interface GeminiAddress {
  id: string;
  accountPrefix: string;
  gemId: string | null;
}

function geminiLocation(url: string | undefined): URL | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.origin === GEMINI_ORIGIN ? parsed : null;
  } catch {
    return null;
  }
}

/** The account prefix at the start of a path (`/u/2`), or empty. */
export function accountPrefixOf(url: string | undefined): string {
  if (!url) return '';
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return '';
  }
  const account = ACCOUNT.exec(pathname);
  return account ? `/u/${account[1]!}` : '';
}

function withoutAccount(pathname: string): string {
  const account = ACCOUNT.exec(pathname);
  return account ? pathname.slice(account[0].length) : pathname;
}

/**
 * A chat address: `/app/<16 hex>` or `/gem/<gem>/<16 hex>`, after an optional
 * `/u/<n>`. Null for anything else.
 */
export function parseGeminiUrl(url: string | undefined): GeminiAddress | null {
  const parsed = geminiLocation(url);
  if (!parsed) return null;
  const account = ACCOUNT.exec(parsed.pathname);
  const rest = withoutAccount(parsed.pathname);
  const app = APP_CHAT.exec(rest);
  if (app) {
    return { id: app[1]!, accountPrefix: account ? `/u/${account[1]!}` : '', gemId: null };
  }
  const gem = GEM_CHAT.exec(rest);
  if (gem) {
    return { id: gem[2]!, accountPrefix: account ? `/u/${account[1]!}` : '', gemId: gem[1]! };
  }
  return null;
}

/** The chat id of a Gemini page, or null. */
export function geminiConversationId(url: string | undefined): string | null {
  return parseGeminiUrl(url)?.id ?? null;
}

/** The notebook id of a `/notebook/<uuid>` page, lower-cased, or null. */
export function geminiNotebookId(url: string | undefined): string | null {
  const parsed = geminiLocation(url);
  if (!parsed) return null;
  const found = NOTEBOOK.exec(withoutAccount(parsed.pathname));
  return found ? found[1]!.toLowerCase() : null;
}
