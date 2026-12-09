/**
 * The chat services ChatIntact supports and how to recognise their pages.
 * Loaded by src/manifest.ts outside the bundler too, so it imports nothing.
 */

export type Platform = 'claude' | 'gemini' | 'grok' | 'chatgpt' | 'deepseek' | 'aistudio';

/** Names as shown to the user. */
export const PLATFORM_LABEL: Record<Platform, string> = {
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  chatgpt: 'ChatGPT',
  deepseek: 'DeepSeek',
  aistudio: 'AI Studio',
};

const BY_HOST = new Map<string, Platform>([
  ['claude.ai', 'claude'],
  ['gemini.google.com', 'gemini'],
  ['grok.com', 'grok'],
  ['chatgpt.com', 'chatgpt'],
  ['chat.deepseek.com', 'deepseek'],
  ['aistudio.google.com', 'aistudio'],
]);

/** The service a page belongs to, judged by its exact secure host name; null for anything else. */
export function detectPlatform(url: string | null | undefined): Platform | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  // The host name alone: an explicit port does not change which service it is.
  return BY_HOST.get(parsed.hostname) ?? null;
}
