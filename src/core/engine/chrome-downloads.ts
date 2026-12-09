/** Chrome downloads lifecycle, Save As detection, filename restoration, retries, and cleanup. */
import { log } from '../../shared/logger';

export interface DownloadRequest {
  url: string;
  filename: string;
  conflictAction: 'uniquify' | 'overwrite';
}

export interface DownloadResult {
  finalPath: string;
  saveDialogSuspected: boolean;
}

export interface StoredDownloadTargets {
  byUrl: Record<string, DownloadRequest>;
  byId: Record<string, DownloadRequest>;
}

export interface TargetStore {
  load(): Promise<StoredDownloadTargets | undefined>;
  save(data: StoredDownloadTargets): Promise<void>;
}

export interface RetryDeps {
  download?: (
    request: DownloadRequest,
    onSaveDialogSuspected?: () => void,
  ) => Promise<DownloadResult>;
  discard?: (id: number) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

export class DownloadInterruptedError extends Error {
  readonly reason: string;
  readonly saveDialogSuspected: boolean;
  readonly downloadId?: number;

  constructor(reason: string, downloadId?: number) {
    super(`Download interrupted: ${reason}`);
    this.name = 'DownloadInterruptedError';
    this.reason = reason;
    this.saveDialogSuspected = reason === 'USER_CANCELED';
    if (downloadId !== undefined) this.downloadId = downloadId;
  }
}

const TARGETS_KEY = 'downloadTargets';
const MAX_TRACKED = 50;
const DIALOG_CHECK_DELAY_MS = 5_000;
const RETRYABLE_EXACT = new Set([
  'SERVER_FAILED',
  'SERVER_NO_RANGE',
  'SERVER_CONTENT_LENGTH_MISMATCH',
]);

function normalizePath(value: string): string {
  return value.normalize('NFC').replace(/\\/g, '/');
}

function splitPathParts(normalized: string): { dir: string; base: string; ext: string } {
  const slash = normalized.lastIndexOf('/');
  const dir = slash >= 0 ? normalized.slice(0, slash + 1) : '';
  const name = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = name.lastIndexOf('.');
  if (dot > 0) {
    return { dir, base: name.slice(0, dot), ext: name.slice(dot) };
  }
  return { dir, base: name, ext: '' };
}

function stemOf(normalized: string): string {
  const slash = normalized.lastIndexOf('/');
  const dot = normalized.lastIndexOf('.');
  return dot > slash + 1 ? normalized.slice(0, dot) : normalized;
}

/** True if Chrome saved at the requested relative path or with a ` (N)` uniqueness suffix. */
export function isExpectedLocation(finalPath: string, requested: string): boolean {
  const actual = normalizePath(finalPath);
  const wanted = normalizePath(requested);
  if (actual.endsWith(`/${wanted}`)) return true;

  const { dir, base, ext } = splitPathParts(wanted);
  if (ext && !actual.endsWith(ext)) return false;
  const withoutExt = ext ? actual.slice(0, actual.length - ext.length) : actual;
  const suffixMatch = / \((\d+)\)$/.exec(withoutExt);
  if (!suffixMatch) return false;
  const beforeCounter = withoutExt.slice(0, suffixMatch.index);
  return beforeCounter.endsWith(`/${dir}${base}`);
}

/** True when the file landed in the requested folder (ignoring filename tweaks). */
export function isInExpectedFolder(finalPath: string, requested: string): boolean {
  const actual = normalizePath(finalPath);
  const wanted = normalizePath(requested);
  const wantedSlash = wanted.lastIndexOf('/');
  const wantedDir = wantedSlash >= 0 ? wanted.slice(0, wantedSlash + 1) : '';
  if (wantedDir === '') return true;

  const actualSlash = actual.lastIndexOf('/');
  const actualDir = actualSlash >= 0 ? actual.slice(0, actualSlash + 1) : '';
  return actualDir.endsWith(`/${wantedDir}`);
}

/** True when only the file extension changed while the folder and stem remained intact. */
export function isExtensionChangedOnly(finalPath: string, requested: string): boolean {
  const actual = normalizePath(finalPath);
  const wanted = normalizePath(requested);
  if (actual.endsWith(`/${wanted}`)) return false;
  return stemOf(actual).endsWith(`/${stemOf(wanted)}`);
}

/** True when a still-unnamed download looks blocked behind a Save As prompt. */
export function waitsForSaveDialog(
  item: Pick<chrome.downloads.DownloadItem, 'state' | 'filename' | 'bytesReceived' | 'totalBytes'>,
  url: string,
): boolean {
  if (item.state !== 'in_progress' || item.filename !== '') return false;
  return (
    url.startsWith('blob:') ||
    url.startsWith('data:') ||
    item.bytesReceived > 0 ||
    item.totalBytes > 0
  );
}

const sessionTargetStore: TargetStore = {
  async load(): Promise<StoredDownloadTargets | undefined> {
    const stored = await chrome.storage.session.get(TARGETS_KEY);
    return stored[TARGETS_KEY] as StoredDownloadTargets | undefined;
  },
  async save(data: StoredDownloadTargets): Promise<void> {
    await chrome.storage.session.set({ [TARGETS_KEY]: data });
  },
};

function putBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_TRACKED) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function isRequestObject(value: unknown): value is DownloadRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.url === 'string' &&
    typeof candidate.filename === 'string' &&
    (candidate.conflictAction === 'uniquify' || candidate.conflictAction === 'overwrite')
  );
}

/** Tracks in-flight download target names across resumes and service worker restarts. */
export class DownloadTargets {
  private readonly store: TargetStore;
  private readonly urlMap = new Map<string, DownloadRequest>();
  private readonly idMap = new Map<number, DownloadRequest>();
  private pendingSave: Promise<void> = Promise.resolve();

  constructor(store: TargetStore = sessionTargetStore) {
    this.store = store;
  }

  private persist(): void {
    const snapshot: StoredDownloadTargets = {
      byUrl: Object.fromEntries(this.urlMap),
      byId: Object.fromEntries(Array.from(this.idMap, ([id, req]) => [String(id), req])),
    };
    this.pendingSave = this.pendingSave
      .then(() => this.store.save(snapshot))
      .catch(() => undefined);
  }

  starting(request: DownloadRequest): void {
    putBounded(this.urlMap, request.url, request);
    this.persist();
  }

  started(id: number, request: DownloadRequest): void {
    putBounded(this.idMap, id, request);
    this.persist();
  }

  finished(url: string, id?: number): void {
    this.urlMap.delete(url);
    if (id !== undefined) this.idMap.delete(id);
    this.persist();
  }

  known(id: number, url: string, ours: boolean): DownloadRequest | undefined {
    const direct = this.idMap.get(id);
    if (direct) return direct;
    if (!ours) return undefined;
    const matched = this.urlMap.get(url);
    if (matched) {
      putBounded(this.idMap, id, matched);
      this.persist();
    }
    return matched;
  }

  async recall(id: number, url: string): Promise<DownloadRequest | undefined> {
    await this.pendingSave;
    let raw: unknown;
    try {
      raw = await this.store.load();
    } catch {
      return undefined;
    }
    if (typeof raw !== 'object' || raw === null) return undefined;
    const bag = raw as { byId?: Record<string, unknown>; byUrl?: Record<string, unknown> };
    const candidate = bag.byId?.[String(id)] ?? bag.byUrl?.[url];
    if (!isRequestObject(candidate)) return undefined;
    putBounded(this.idMap, id, candidate);
    this.persist();
    return candidate;
  }
}

const activeTargets = new DownloadTargets();

/** Registers the filename listener that re-applies target paths when Chrome resumes downloads. */
export function keepDownloadNames(): void {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    const ours = item.byExtensionId === chrome.runtime.id;
    const found = activeTargets.known(item.id, item.url, ours);
    if (found) {
      suggest({ filename: found.filename, conflictAction: found.conflictAction });
      return;
    }
    if (!ours) {
      suggest();
      return;
    }
    void activeTargets.recall(item.id, item.url).then(
      (restored) => {
        if (restored) {
          suggest({ filename: restored.filename, conflictAction: restored.conflictAction });
        } else {
          suggest();
        }
      },
      () => {
        suggest();
      },
    );
    return true;
  });
}

function logLocationWarnings(finalPath: string, requested: string): boolean {
  const extChanged = isExtensionChangedOnly(finalPath, requested);
  const unexpected = !isExpectedLocation(finalPath, requested) && !extChanged;
  const elsewhere = unexpected && !isInExpectedFolder(finalPath, requested);
  if (extChanged) {
    log.warn(`Chrome changed the file extension ${finalPath}`);
  }
  if (unexpected && !elsewhere) {
    log.warn(`Chrome changed the file name ${finalPath}`);
  }
  if (elsewhere) {
    log.warn(`File saved outside the expected folder ${finalPath}`);
  }
  return elsewhere;
}

/** Starts a single Chrome download and waits until it finishes or fails. */
export function downloadAndWait(
  request: DownloadRequest,
  onSaveDialogSuspected?: () => void,
): Promise<DownloadResult> {
  return new Promise<DownloadResult>((resolve, reject) => {
    let downloadId: number | undefined;
    let done = false;
    let dialogFlag = false;
    let probeTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      done = true;
      if (probeTimer !== undefined) {
        clearTimeout(probeTimer);
        probeTimer = undefined;
      }
      chrome.downloads.onChanged.removeListener(handleChange);
      activeTargets.finished(request.url, downloadId);
    };

    const fail = (err: unknown) => {
      if (done) return;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const succeed = (item: chrome.downloads.DownloadItem) => {
      if (done) return;
      cleanup();
      const elsewhere = logLocationWarnings(item.filename, request.filename);
      resolve({ finalPath: item.filename, saveDialogSuspected: dialogFlag || elsewhere });
    };

    const inspect = async () => {
      if (done || downloadId === undefined) return;
      try {
        const [item] = await chrome.downloads.search({ id: downloadId });
        if (done) return;
        if (!item) {
          fail(new Error('Download disappeared'));
          return;
        }
        if (item.state === 'complete') {
          succeed(item);
        } else if (item.state === 'interrupted') {
          fail(new DownloadInterruptedError(item.error ?? 'UNKNOWN', item.id));
        }
      } catch (err) {
        fail(err);
      }
    };

    const handleChange = (delta: chrome.downloads.DownloadDelta) => {
      if (done || downloadId === undefined || delta.id !== downloadId || !delta.state) return;
      void inspect();
    };

    chrome.downloads.onChanged.addListener(handleChange);
    activeTargets.starting(request);

    chrome.downloads
      .download({
        url: request.url,
        filename: request.filename,
        conflictAction: request.conflictAction,
        saveAs: false,
      })
      .then((id) => {
        if (done) return;
        downloadId = id;
        activeTargets.started(id, request);
        probeTimer = setTimeout(() => {
          if (done || downloadId === undefined) return;
          void chrome.downloads.search({ id: downloadId }).then(
            ([item]) => {
              if (done || !item) return;
              if (waitsForSaveDialog(item, request.url)) {
                dialogFlag = true;
                log.warn('Download is waiting for a Save As dialog');
                onSaveDialogSuspected?.();
              }
            },
            () => undefined,
          );
        }, DIALOG_CHECK_DELAY_MS);
        void inspect();
      }, fail);
  });
}

function isRetryableReason(reason: string): boolean {
  return reason.startsWith('NETWORK_') || RETRYABLE_EXACT.has(reason);
}

async function defaultDiscard(id: number): Promise<void> {
  await chrome.downloads.cancel(id).catch(() => undefined);
  await chrome.downloads.erase({ id }).catch(() => undefined);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** Downloads a file, retrying transient network/server interruptions with exponential backoff. */
export async function downloadWithRetry(
  request: DownloadRequest,
  onSaveDialogSuspected?: () => void,
  deps: RetryDeps = {},
): Promise<DownloadResult> {
  const runDownload = deps.download ?? downloadAndWait;
  const discard = deps.discard ?? defaultDiscard;
  const sleep = deps.sleep ?? defaultSleep;
  const maxRetries = deps.retries ?? 3;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runDownload(request, onSaveDialogSuspected);
    } catch (err) {
      if (!(err instanceof DownloadInterruptedError) || !isRetryableReason(err.reason)) {
        throw err;
      }
      if (err.downloadId !== undefined) {
        await discard(err.downloadId);
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      log.warn(`Download interrupted, trying again ${err.reason}`);
      await sleep(1000 * 2 ** attempt);
    }
  }
}

/** Removes a previously downloaded file belonging to this extension from disk and history. */
export async function removeDownloaded(path: string): Promise<void> {
  const target = normalizePath(path);
  const extMatch = /\.([A-Za-z0-9]{1,10})$/.exec(target);
  const query: chrome.downloads.DownloadQuery = {
    state: 'complete',
    exists: true,
    ...(extMatch ? { filenameRegex: `\\.${extMatch[1]}$` } : {}),
  };

  const items = await chrome.downloads.search(query);
  const suffix = `/${target}`;
  for (const item of items) {
    if (item.byExtensionId !== chrome.runtime.id) continue;
    if (!normalizePath(item.filename).endsWith(suffix)) continue;
    await chrome.downloads.removeFile(item.id).catch(() => undefined);
    await chrome.downloads.erase({ id: item.id }).catch(() => undefined);
  }
}
