/** Addresses on chatgpt.com: which chat or project a page shows, and a chat's own address. */

export const CHATGPT_ORIGIN = 'https://chatgpt.com';
export const CHATGPT_HOST = 'chatgpt.com';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CHAT_IN_PATH = new RegExp(`(?:^|/)c/(${UUID})(?:/|$)`, 'i');
const PROJECT_IN_PATH = /^\/g\/(g-p-[0-9a-f]{32})(?:$|[/-])/i;

/** The path of a ChatGPT address, or null for any other address. */
function chatgptPath(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    const page = new URL(address);
    return page.origin === CHATGPT_ORIGIN ? page.pathname : null;
  } catch {
    return null;
  }
}

/** The id of the chat a page at `address` shows, lower case. */
export function chatgptConversationId(address: string | null | undefined): string | null {
  const path = chatgptPath(address);
  return path === null ? null : (CHAT_IN_PATH.exec(path)?.[1]?.toLowerCase() ?? null);
}

/** The id (`g-p-` and 32 digits) of the project a page at `address` shows, lower case. */
export function chatgptProjectId(address: string | null | undefined): string | null {
  const path = chatgptPath(address);
  return path === null ? null : (PROJECT_IN_PATH.exec(path)?.[1]?.toLowerCase() ?? null);
}

export const chatAddress = (origin: string, id: string): string => `${origin}/c/${id}`;
