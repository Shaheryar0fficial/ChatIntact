/** Platform tab lifecycle, content script injection, and optional host script registration. */
import deepseekScript from '../../content/deepseek.ts?script';
import { CodedError } from '../../shared/errors';
import { log } from '../../shared/logger';
import { sendToTab } from '../../shared/messages';
import { hasPlatformAccess, optionalHosts } from '../../shared/optional-hosts';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';

const PLATFORM_ORIGIN: Record<Platform, string> = {
  claude: 'https://claude.ai',
  gemini: 'https://gemini.google.com',
  grok: 'https://grok.com',
  chatgpt: 'https://chatgpt.com',
  deepseek: 'https://chat.deepseek.com',
  aistudio: 'https://aistudio.google.com',
};

interface OptionalScriptSpec {
  platform: Platform;
  registration: chrome.scripting.RegisteredContentScript;
}

const OPTIONAL_SCRIPTS: readonly OptionalScriptSpec[] = [
  {
    platform: 'deepseek',
    registration: {
      id: 'deepseek',
      matches: ['https://chat.deepseek.com/*'],
      js: [deepseekScript],
      runAt: 'document_idle',
    },
  },
];

const PING_ATTEMPTS = 16;
const PING_INTERVAL_MS = 200;
const TAB_WAIT_INTERVAL_MS = 500;
const DEFAULT_TAB_TIMEOUT_MS = 60_000;

let syncQueue: Promise<void> = Promise.resolve();

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function sameStringList(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return a.every((item, idx) => item === b[idx]);
}

/** Returns the script bundle list for an optional platform, or undefined for built-in sites. */
export function optionalScriptFiles(platform: Platform): string[] | undefined {
  const entry = OPTIONAL_SCRIPTS.find((spec) => spec.platform === platform);
  return entry?.registration.js ? [...entry.registration.js] : undefined;
}

/** Reconciles registered dynamic content scripts with granted optional host permissions. */
export function syncOptionalScripts(): Promise<void> {
  syncQueue = syncQueue
    .then(async () => {
      const existing = await chrome.scripting.getRegisteredContentScripts();
      const byId = new Map(existing.map((script) => [script.id, script]));

      for (const { platform, registration } of OPTIONAL_SCRIPTS) {
        const allowed = await hasPlatformAccess(platform);
        const current = byId.get(registration.id);

        if (allowed && !current) {
          await chrome.scripting.registerContentScripts([registration]);
          log.info(`Registered the content script for ${platform}`);
        } else if (allowed && current && !sameStringList(current.js, registration.js)) {
          await chrome.scripting.updateContentScripts([registration]);
        } else if (!allowed && current) {
          await chrome.scripting.unregisterContentScripts({ ids: [registration.id] });
          log.info(`Unregistered the content script for ${platform}`);
        }
      }
    })
    .catch((err) => {
      log.warn('Could not register content scripts', err);
    });
  return syncQueue;
}

/** Watches permission grants/revocations to register scripts and inject into open tabs. */
export function watchOptionalAccess(
  inject: (tabId: number, platform: Platform) => Promise<void>,
): void {
  chrome.permissions.onAdded.addListener((permissions) => {
    const addedOrigins = new Set(permissions.origins ?? []);
    void syncOptionalScripts().then(async () => {
      for (const { platform, registration } of OPTIONAL_SCRIPTS) {
        const origins = optionalHosts(platform);
        if (!origins.some((origin) => addedOrigins.has(origin))) continue;
        if (!(await hasPlatformAccess(platform))) continue;

        for (const pattern of registration.matches ?? []) {
          const tabs = await chrome.tabs.query({ url: pattern }).catch(() => []);
          for (const tab of tabs) {
            if (tab.id === undefined || tab.discarded) continue;
            await inject(tab.id, platform).catch(() => undefined);
          }
        }
      }
    });
  });

  chrome.permissions.onRemoved.addListener(() => {
    void syncOptionalScripts();
  });

  void syncOptionalScripts();
}

async function requireAccess(platform: Platform): Promise<void> {
  if (!(await hasPlatformAccess(platform))) {
    throw new CodedError('platform-access', `No access to ${PLATFORM_LABEL[platform]} yet`);
  }
}

function contentScriptFilesFor(platform: Platform): string[] {
  const optional = optionalScriptFiles(platform);
  if (optional) return optional;

  const host = new URL(PLATFORM_ORIGIN[platform]).hostname;
  const manifest = chrome.runtime.getManifest();
  const match = (manifest.content_scripts ?? []).find((entry) =>
    (entry.matches ?? []).some((pattern) => pattern.includes(host)),
  );
  return match?.js ? [...match.js] : [];
}

/** Ensures a responsive content script is attached to `tabId`, injecting it if needed. */
export async function ensureContentScript(tabId: number, platform: Platform): Promise<void> {
  await requireAccess(platform);
  try {
    await sendToTab(tabId, 'ping', {});
    return;
  } catch {
    // Not alive yet; inject below.
  }

  log.info(`Injecting content script into tab ${tabId}`);
  const files = contentScriptFilesFor(platform);
  await chrome.scripting.executeScript({ target: { tabId }, files });

  let lastError: unknown;
  for (let attempt = 0; attempt < PING_ATTEMPTS; attempt += 1) {
    try {
      await sendToTab(tabId, 'ping', {});
      return;
    } catch (err) {
      lastError = err;
      if (attempt < PING_ATTEMPTS - 1) {
        await wait(PING_INTERVAL_MS);
      }
    }
  }
  throw lastError;
}

async function waitForContentScript(
  tabId: number,
  platform: Platform,
  timeoutMs = DEFAULT_TAB_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      await sendToTab(tabId, 'ping', {});
      return;
    } catch {
      // Keep polling until loaded or timed out.
    }

    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) {
      throw new CodedError('tab-not-loaded', 'The platform tab was closed');
    }
    if (tab.status === 'complete') {
      await ensureContentScript(tabId, platform);
      return;
    }
    if (Date.now() >= deadline) {
      throw new CodedError('tab-not-loaded', `The ${platform} tab did not load`);
    }
    await wait(TAB_WAIT_INTERVAL_MS);
  }
}

export interface WorkerTabState {
  tabId?: number;
  createdTabId?: number;
}

/** Finds or opens a background tab for a platform so adapters run with site cookies. */
export class WorkerTab {
  readonly platform: Platform;
  readonly state: WorkerTabState;

  constructor(platform: Platform, state: WorkerTabState = {}) {
    this.platform = platform;
    this.state = state;
  }

  async get(): Promise<number> {
    const origin = PLATFORM_ORIGIN[this.platform];

    if (this.state.tabId !== undefined) {
      const existing = await chrome.tabs.get(this.state.tabId).catch(() => null);
      if (existing && !existing.discarded && (existing.url ?? '').startsWith(origin)) {
        return this.state.tabId;
      }
    }

    await requireAccess(this.platform);

    const candidates = (await chrome.tabs.query({ url: `${origin}/*` }))
      .filter((tab): tab is chrome.tabs.Tab & { id: number } => {
        return tab.id !== undefined && !tab.discarded;
      })
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));

    let chosenId: number;
    if (candidates[0]) {
      chosenId = candidates[0].id;
    } else {
      const created = await chrome.tabs.create({ url: `${origin}/`, active: false });
      if (created.id === undefined) {
        throw new Error('Could not open a platform tab');
      }
      this.state.createdTabId = created.id;
      try {
        await waitForContentScript(created.id, this.platform);
      } catch (err) {
        await this.release();
        throw err;
      }
      chosenId = created.id;
    }

    await ensureContentScript(chosenId, this.platform);
    this.state.tabId = chosenId;
    return chosenId;
  }

  async release(): Promise<void> {
    const createdId = this.state.createdTabId;
    delete this.state.tabId;
    delete this.state.createdTabId;
    if (createdId !== undefined) {
      await chrome.tabs.remove(createdId).catch(() => undefined);
    }
  }
}
