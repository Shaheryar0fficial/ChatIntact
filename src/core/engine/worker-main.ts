/** Service worker bootstrap: message routing, commands, context menu, hooks, and job resume. */
import { registerPageHooks } from '../../background/page-hooks';
import { t } from '../../shared/i18n';
import { log } from '../../shared/logger';
import { handle, sendToTab, type Handlers } from '../../shared/messages';
import { detectPlatform } from '../../shared/platform';
import { loadSettings } from '../../shared/settings';
import { copyCurrent, exportCurrent, outlineCurrent } from './active-tab';
import { cancelJob, resumeJob, startJob } from './batch-runner';
import { keepDownloadNames } from './chrome-downloads';
import { registry } from './export-registry';
import { writeClipboard } from './offscreen-bridge';
import { ensureContentScript, watchOptionalAccess, WorkerTab } from './tab-bridge';
import { obsidianRest } from './vault-config';

export const EXPORT_COMMAND = 'export-current-chat';

const MENU_ITEM_ID = 'chatintact-export-chat';
const SUPPORTED_HOSTS = [
  'claude.ai',
  'gemini.google.com',
  'grok.com',
  'chatgpt.com',
  'chat.deepseek.com',
  'aistudio.google.com',
] as const;

function senderTabId(sender: chrome.runtime.MessageSender): number {
  const id = sender.tab?.id;
  if (typeof id !== 'number') {
    throw new Error('The message must come from a tab');
  }
  return id;
}

async function openMessagePicker(
  requestedTabId: number | undefined,
  sender: chrome.runtime.MessageSender,
): Promise<null> {
  const sourceId = requestedTabId ?? senderTabId(sender);
  const sourceTab = await chrome.tabs.get(sourceId).catch(() => null);
  const props: chrome.tabs.CreateProperties = {
    url: chrome.runtime.getURL(`src/ui/messages/index.html?tab=${sourceId}`),
    ...(sourceTab && sourceTab.index >= 0 ? { index: sourceTab.index + 1 } : {}),
    ...(sourceTab?.id !== undefined ? { openerTabId: sourceTab.id } : {}),
  };
  await chrome.tabs.create(props);
  return null;
}

async function copyTabToClipboard(sender: chrome.runtime.MessageSender) {
  const tabId = senderTabId(sender);
  const outcome = await copyCurrent(tabId);
  if (outcome.ok) await writeClipboard(outcome.markdown);
  return outcome;
}

async function detectTabProject(tabId: number) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const service = detectPlatform(tab.url);
    if (!service) return null;
    await ensureContentScript(tabId, service);
    return await sendToTab(tabId, 'project:current', {});
  } catch (err) {
    log.info('No project for the tab', err);
    return null;
  }
}

async function runWithObsidian<T>(
  action: (rest: ReturnType<typeof obsidianRest>) => Promise<T>,
): Promise<T> {
  const prefs = await loadSettings();
  return action(obsidianRest(prefs));
}

function buildBackgroundRoutes(): Handlers<'background'> {
  const obsidianRoutes: Partial<Handlers<'background'>> = {
    'obsidian:open': ({ path }) =>
      runWithObsidian(async (rest) => {
        await rest.open(path);
        return null;
      }),
    'obsidian:check': () =>
      runWithObsidian(async (rest) => {
        await rest.check();
        const appConfig = await rest.readConfig();
        return { config: appConfig !== null };
      }),
  };

  const registryAndJobRoutes: Partial<Handlers<'background'>> = {
    'registry:count': () => registry.size().then((count) => ({ count })),
    'registry:chats': ({ platform }) => registry.chats(platform),
    'registry:clear': () => registry.clear().then(() => null),
    'job:start': ({ platform, items, tabId }) => startJob(platform, items, tabId).then(() => null),
    'job:cancel': () => cancelJob().then(() => null),
    'open:options': () => chrome.runtime.openOptionsPage().then(() => null),
  };

  const tabAndProjectRoutes: Partial<Handlers<'background'>> = {
    'platform:tab': async ({ platform }) => {
      const holder = new WorkerTab(platform);
      const id = await holder.get();
      return { tabId: id, opened: holder.state.createdTabId === id };
    },
    'platform:tab-done': async ({ tabId, opened }) => {
      if (opened) await chrome.tabs.remove(tabId).catch(() => undefined);
      return null;
    },
    'projects:list': async ({ platform }) => {
      const holder = new WorkerTab(platform);
      try {
        const id = await holder.get();
        return await sendToTab(id, 'projects:list', {});
      } finally {
        await holder.release();
      }
    },
    'project:of-tab': ({ tabId }) => detectTabProject(tabId),
  };

  const exportRoutes: Partial<Handlers<'background'>> = {
    'export:current': ({ tabId }) => exportCurrent(tabId, 'popup'),
    'export:copy': ({ tabId }) => copyCurrent(tabId),
    'export:this-tab': ({ withFiles }, sender) =>
      exportCurrent(
        senderTabId(sender),
        'command',
        withFiles === undefined ? {} : { saveAttachments: withFiles },
      ),
    'copy:this-tab': (_payload, sender) => copyTabToClipboard(sender),
    'messages:open': ({ tabId }, sender) => openMessagePicker(tabId, sender),
    'messages:list': ({ tabId }) => outlineCurrent(tabId),
    'messages:export': ({ tabId, ids, withFiles }) =>
      exportCurrent(tabId, 'popup', { saveAttachments: withFiles }, ids),
    'messages:copy': ({ tabId, ids }) => copyCurrent(tabId, ids),
  };

  return {
    ...exportRoutes,
    ...tabAndProjectRoutes,
    ...registryAndJobRoutes,
    ...obsidianRoutes,
  };
}

function resetContextMenu(): void {
  const patterns = SUPPORTED_HOSTS.map((host) => `https://${host}/*`);
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ITEM_ID,
      title: t('contextMenuExport'),
      contexts: ['page', 'selection', 'link', 'image'],
      documentUrlPatterns: patterns,
    });
  });
}

async function exportActiveTab(): Promise<void> {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id !== undefined) {
    await exportCurrent(active.id, 'command');
  }
}

/** Boots the service worker in the required startup sequence. */
export function startWorker(): void {
  handle('background', buildBackgroundRoutes());
  keepDownloadNames();

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== EXPORT_COMMAND) return;
    if (tab?.id !== undefined) {
      void exportCurrent(tab.id, 'command');
    } else {
      void exportActiveTab();
    }
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_ITEM_ID && tab?.id !== undefined) {
      void exportCurrent(tab.id, 'command');
    }
  });

  chrome.runtime.onInstalled.addListener((details) => {
    const version = chrome.runtime.getManifest().version;
    log.info(`Installed (${details.reason}), version ${version}`);
    resetContextMenu();
    void chrome.storage.local.remove('saveDialogSeen').catch(() => undefined);
  });

  void registerPageHooks();
  watchOptionalAccess(ensureContentScript);
  void resumeJob().catch((problem) => {
    log.error('Could not resume the bulk export', problem);
  });
}
