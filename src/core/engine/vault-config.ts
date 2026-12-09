/** Obsidian vault configuration and REST client lookup. */
import { ObsidianRest } from '../../obsidian/rest';
import { parseVaultRules, type VaultRules } from '../../obsidian/vault';
import type { Settings } from '../../shared/settings';
import { loadVaultRules } from './offscreen-bridge';

function fallbackVaultJson(
  settings: Pick<Settings, 'obsidianAttachments' | 'obsidianMarkdownLinks'>,
): string {
  return JSON.stringify({
    attachmentFolderPath: settings.obsidianAttachments,
    useMarkdownLinks: settings.obsidianMarkdownLinks,
  });
}

export function obsidianRest(
  settings: Pick<Settings, 'obsidianUrl' | 'obsidianKey'>,
): ObsidianRest {
  const { obsidianUrl, obsidianKey } = settings;
  return new ObsidianRest(obsidianUrl, obsidianKey);
}

export async function vaultRules(settings: Settings): Promise<VaultRules> {
  if (settings.destination === 'obsidian') {
    const client = obsidianRest(settings);
    const appJson = (await client.readConfig()) ?? fallbackVaultJson(settings);
    return parseVaultRules('', appJson);
  }
  return loadVaultRules();
}
