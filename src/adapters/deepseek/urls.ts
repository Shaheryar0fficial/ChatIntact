/** Addresses on chat.deepseek.com, and the time format its sessions use. */

export const DEEPSEEK_ORIGIN = 'https://chat.deepseek.com';
export const DEEPSEEK_FILES_ORIGIN = 'https://files.deepseeksvc.com';
export const DEEPSEEK_HOST = 'chat.deepseek.com';

const CHAT_PATH = /^\/a\/chat\/s\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\/|$)/i;

/** The id of the chat open in a tab at `address`, lower case; null on any other page. */
export function deepseekConversationId(address: string | null | undefined): string | null {
  if (!address) return null;
  let page: URL;
  try {
    page = new URL(address);
  } catch {
    return null;
  }
  if (page.origin !== DEEPSEEK_ORIGIN) return null;
  return CHAT_PATH.exec(page.pathname)?.[1]?.toLowerCase() ?? null;
}

export const chatAddress = (origin: string, id: string): string => `${origin}/a/chat/s/${id}`;

/**
 * Where a stored file can be fetched from. A signed path that is already an address
 * stays; otherwise it hangs below the files host's `/api`. Images ask for a JPEG preview.
 */
export function deepseekFileUrl(signedPath: string, image: boolean, filesOrigin: string): string {
  const absolute = /^https?:\/\//.test(signedPath);
  const base = absolute ? signedPath : `${filesOrigin}/api${signedPath}`;
  const joiner = base.includes('?') ? '&' : '?';
  return base + joiner + (image ? 'ty=p&fmt=jpeg' : 'ty=r');
}

/** ISO text of a time in seconds; null unless it is a number above zero. */
export function isoFromSeconds(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}
