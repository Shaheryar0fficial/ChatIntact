import { log } from '../shared/logger';

/**
 * Scripts that run in a page's own world (not the content script's): on AI
 * Studio, public/aistudio-hook.js keeps the chat the page loads, before the app
 * starts. Registered here because the manifest's content scripts are bundled
 * and this one must stay a plain file.
 */
const HOOKS: chrome.scripting.RegisteredContentScript[] = [
  {
    id: 'chatintact-aistudio-hook',
    matches: ['https://aistudio.google.com/*'],
    js: ['aistudio-hook.js'],
    runAt: 'document_start',
    world: 'MAIN',
    allFrames: false,
  },
];

/** Registers the page scripts, or updates them; run whenever the worker starts. */
export async function registerPageHooks(): Promise<void> {
  try {
    const ids = new Set(
      (await chrome.scripting.getRegisteredContentScripts()).map((script) => script.id),
    );
    const fresh = HOOKS.filter((hook) => !ids.has(hook.id));
    const known = HOOKS.filter((hook) => ids.has(hook.id));
    if (fresh.length) await chrome.scripting.registerContentScripts(fresh);
    if (known.length) await chrome.scripting.updateContentScripts(known);
  } catch (error) {
    log.error('Could not register the page scripts', error);
  }
}
