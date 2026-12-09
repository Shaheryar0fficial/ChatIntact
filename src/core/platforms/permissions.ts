/**
 * Sites the extension may read only after the user allows them. src/manifest.ts
 * imports this file outside the bundler, so every import names its `.ts` file.
 */
import type { Platform } from './services.ts';

/** Per service, the origins asked for at run time (services absent here need none). */
export const OPTIONAL_HOSTS: Partial<Record<Platform, string[]>> = {
  deepseek: ['https://chat.deepseek.com/*', 'https://files.deepseeksvc.com/*'],
};

/** Where the Obsidian Local REST API plugin may be listening. */
export const OBSIDIAN_HOSTS: string[] = [
  'https://127.0.0.1/*',
  'http://127.0.0.1/*',
  'https://localhost/*',
  'http://localhost/*',
];

export function optionalHosts(platform: Platform): string[] {
  return OPTIONAL_HOSTS[platform] ?? [];
}

type Check = (query: chrome.permissions.Permissions) => Promise<boolean>;

async function askFor(platform: Platform, check: Check): Promise<boolean> {
  const origins = optionalHosts(platform);
  if (origins.length === 0) return true;
  return check({ origins: origins.slice() });
}

/** Whether the user has already allowed the service's sites. */
export function hasPlatformAccess(platform: Platform): Promise<boolean> {
  return askFor(platform, (q) => chrome.permissions.contains(q));
}

/** Asks the user to allow the service's sites; must run from a user gesture. */
export function requestPlatformAccess(platform: Platform): Promise<boolean> {
  return askFor(platform, (q) => chrome.permissions.request(q));
}
