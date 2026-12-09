/** Lifecycle and typed RPC wrappers for the extension's offscreen document. */
import { parseVaultRules, type VaultRules } from '../../obsidian/vault';
import { log } from '../../shared/logger';
import { send } from '../../shared/messages';
import type { OffscreenFiles } from '../../sinks/offscreen-sinks';
import type { AnswerOf, AskOf, TypeOf } from '../messaging/routes';

const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
const OFFSCREEN_JUSTIFICATION =
  'Create blob URLs for generated files and ZIP archives so they can be downloaded, write exports into the folder the user picked, and copy a chat to the clipboard when the user asks.';

let pendingCreation: Promise<void> | null = null;

async function hasOffscreenDocument(): Promise<boolean> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [url],
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) return;
  if (!pendingCreation) {
    log.info('Creating the offscreen document');
    pendingCreation = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: ['BLOBS', 'CLIPBOARD'] as chrome.offscreen.Reason[],
        justification: OFFSCREEN_JUSTIFICATION,
      })
      .finally(() => {
        pendingCreation = null;
      });
  }
  await pendingCreation;
}

async function callOffscreen<K extends TypeOf<'offscreen'>>(
  type: K,
  payload: AskOf<'offscreen', K>,
): Promise<AnswerOf<'offscreen', K>> {
  await ensureOffscreenDocument();
  return send('offscreen', type, payload);
}

export async function createBlobUrl(text: string, mime: string): Promise<string> {
  const { url } = await callOffscreen('blob:create', { text, mime });
  return url;
}

export async function createDocxUrl(markdown: string, title: string): Promise<string> {
  const { url } = await callOffscreen('docx:create', { markdown, title });
  return url;
}

export async function revokeBlobUrl(url: string): Promise<void> {
  if (!(await hasOffscreenDocument())) return;
  await send('offscreen', 'blob:revoke', { url });
}

export async function sniffImageType(url: string, keep = false): Promise<string | null> {
  const { mime } = await callOffscreen('file:sniff', { url, keep });
  return mime;
}

export async function writeClipboard(text: string): Promise<void> {
  await callOffscreen('clipboard:write', { text });
}

export async function loadVaultRules(): Promise<VaultRules> {
  const { name, appJson } = await callOffscreen('vault:rules', {});
  return parseVaultRules(name, appJson);
}

export const offscreenFiles: OffscreenFiles = {
  prepareFolder: (folderPath, overwrite) =>
    callOffscreen('folder:prepare', { folderPath, overwrite }),
  writeToFolder: (path, source) => callOffscreen('folder:write', { path, source }),
  removeFromFolder: (path) => callOffscreen('folder:remove', { path }),
  readFromFolder: async (path) => (await callOffscreen('folder:read', { path })).text,
  openZip: async () => (await callOffscreen('zip:open', {})).id,
  addToZip: (id, path, source) => callOffscreen('zip:add', { id, path, source }),
  closeZipToUrl: async (id) => (await callOffscreen('zip:close-to-url', { id })).url,
  closeZipToFolder: (id, path, overwrite) =>
    callOffscreen('zip:close-to-folder', { id, path, overwrite }),
  discardZip: async (id) => {
    if (!(await hasOffscreenDocument())) return;
    await send('offscreen', 'zip:discard', { id });
  },
  revokeBlobUrl,
};
