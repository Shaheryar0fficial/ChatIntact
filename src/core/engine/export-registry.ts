/** Persistent history of exported chats/projects and issued folder names. */
import type { Platform } from '../../shared/platform';
import { titleFromFolder } from '../../util/filename';

export type RecordDestination = 'downloads' | 'folder' | 'obsidian' | 'zip';

export interface ExportRecord {
  updatedAt: string | null;
  exportedAt: string;
  destination: RecordDestination;
  folder: string;
  missingFiles?: number;
  incomplete?: true;
  files?: string[];
}

export interface RegistryData {
  records: Record<string, ExportRecord>;
  issued: string[];
}

export interface RegistryStore {
  load(): Promise<unknown>;
  save(data: RegistryData): Promise<void>;
}

const REGISTRY_STORAGE_KEY = 'registry';
const VALID_DESTINATIONS = new Set<string>(['downloads', 'folder', 'obsidian', 'zip']);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidExportRecord(value: unknown): value is ExportRecord {
  if (!isPlainRecord(value)) return false;
  const updatedOk = value.updatedAt === null || typeof value.updatedAt === 'string';
  const exportedOk = typeof value.exportedAt === 'string';
  const destOk = typeof value.destination === 'string' && VALID_DESTINATIONS.has(value.destination);
  const folderOk = typeof value.folder === 'string';
  return updatedOk && exportedOk && destOk && folderOk;
}

/** Validates and cleans stored registry data, discarding malformed entries. */
export function normalizeRegistry(stored: unknown): RegistryData {
  const clean: RegistryData = { records: {}, issued: [] };
  if (!isPlainRecord(stored)) return clean;

  if (isPlainRecord(stored.records)) {
    for (const [key, entry] of Object.entries(stored.records)) {
      if (isValidExportRecord(entry)) {
        clean.records[key] = entry;
      }
    }
  }

  if (Array.isArray(stored.issued)) {
    for (const item of stored.issued) {
      if (typeof item === 'string') clean.issued.push(item);
    }
  }

  return clean;
}

export const chromeRegistryStore: RegistryStore = {
  async load(): Promise<unknown> {
    const bag = await chrome.storage.local.get(REGISTRY_STORAGE_KEY);
    return bag[REGISTRY_STORAGE_KEY];
  },
  async save(data: RegistryData): Promise<void> {
    await chrome.storage.local.set({ [REGISTRY_STORAGE_KEY]: data });
  },
};

export interface RegistryChatEntry {
  id: string;
  title: string;
  updatedAt: string | null;
  missingFiles?: number;
  incomplete?: true;
}

/** Serialized store wrapper tracking exported items and case-insensitive folder reservations. */
export class Registry {
  private readonly store: RegistryStore;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(store: RegistryStore = chromeRegistryStore) {
    this.store = store;
  }

  private async readFresh(): Promise<RegistryData> {
    await this.tail.catch(() => undefined);
    return normalizeRegistry(await this.store.load());
  }

  private mutate<T>(fn: (data: RegistryData) => T): Promise<T> {
    const next = this.tail
      .catch(() => undefined)
      .then(async () => {
        const data = normalizeRegistry(await this.store.load());
        const result = fn(data);
        await this.store.save(data);
        return result;
      });
    this.tail = next.catch(() => undefined);
    return next;
  }

  async record(platform: Platform, id: string): Promise<ExportRecord | undefined> {
    const data = await this.readFresh();
    return data.records[`${platform}:${id}`];
  }

  async isUnchanged(
    platform: Platform,
    id: string,
    updatedAt: string | null | undefined,
  ): Promise<boolean> {
    if (!updatedAt) return false;
    const entry = await this.record(platform, id);
    if (!entry) return false;
    return entry.updatedAt === updatedAt && !entry.missingFiles && !entry.incomplete;
  }

  reserveFolder(path: string, reuse = false): Promise<string> {
    return this.mutate((data) => {
      const taken = new Set(data.issued);
      let chosen = path;
      if (!reuse) {
        let copy = 2;
        while (taken.has(chosen.toLowerCase())) {
          chosen = `${path} (${copy})`;
          copy += 1;
        }
      }
      const lower = chosen.toLowerCase();
      if (!taken.has(lower)) data.issued.push(lower);
      return chosen;
    });
  }

  remember(platform: Platform, id: string, entry: ExportRecord): Promise<void> {
    return this.mutate((data) => {
      data.records[`${platform}:${id}`] = entry;
    });
  }

  async chats(platform: Platform): Promise<RegistryChatEntry[]> {
    const data = await this.readFresh();
    const prefix = `${platform}:`;
    const bestById = new Map<string, ExportRecord>();

    for (const [key, entry] of Object.entries(data.records)) {
      if (!key.startsWith(prefix)) continue;
      const body = key.slice(prefix.length);
      const atIdx = body.indexOf('@');
      const chatId = atIdx === -1 ? body : body.slice(0, atIdx);
      if (!chatId || chatId.startsWith('project:')) continue;

      const existing = bestById.get(chatId);
      if (!existing || entry.exportedAt > existing.exportedAt) {
        bestById.set(chatId, entry);
      }
    }

    const list: RegistryChatEntry[] = [];
    for (const [id, entry] of bestById) {
      const item: RegistryChatEntry = {
        id,
        title: titleFromFolder(entry.folder),
        updatedAt: entry.updatedAt,
      };
      if (entry.missingFiles) item.missingFiles = entry.missingFiles;
      if (entry.incomplete) item.incomplete = true;
      list.push(item);
    }
    return list;
  }

  async size(): Promise<number> {
    const data = await this.readFresh();
    return Object.keys(data.records).length;
  }

  clear(): Promise<void> {
    return this.mutate((data) => {
      data.records = {};
      data.issued = [];
    });
  }
}

export const registry = new Registry(chromeRegistryStore);
