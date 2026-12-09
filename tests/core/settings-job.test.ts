import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isJobActive,
  itemKey,
  jobCounts,
  type JobItem,
  type JobState,
} from '../../src/core/job/run-record';
import {
  DEFAULT_SETTINGS,
  NOTE_EXTENSION,
  effectiveSettings,
  exportRootFolder,
  exportsAsZip,
  loadSettings,
  normalizeSettings,
  obsidianMode,
  saveSettings,
  type Settings,
} from '../../src/core/settings/preferences';

afterEach(() => vi.unstubAllGlobals());

const with_ = (patch: Partial<Settings>): Settings => ({ ...DEFAULT_SETTINGS, ...patch });

describe('normalizeSettings', () => {
  it('gives the defaults for junk', () => {
    for (const junk of [null, undefined, 7, 'x', [], true]) {
      expect(normalizeSettings(junk)).toEqual(DEFAULT_SETTINGS);
    }
  });
  it('keeps valid values in the standard order and drops unknown fields', () => {
    const out = normalizeSettings({ writeHandoff: false, extra: 1, noteFormat: 'html' });
    expect(Object.keys(out)).toEqual(Object.keys(DEFAULT_SETTINGS));
    expect(out.writeHandoff).toBe(false);
    expect(out.noteFormat).toBe('html');
    expect('extra' in out).toBe(false);
  });
  it('rejects wrong types, bad words and bad numbers', () => {
    const out = normalizeSettings({
      obsidian: 'yes',
      rootFolder: 3,
      destination: 'cloud',
      writeReport: 'weekly',
      delayBetweenChatsMs: -5,
    });
    expect(out).toEqual(DEFAULT_SETTINGS);
    for (const delay of [Number.NaN, Infinity, '9']) {
      expect(normalizeSettings({ delayBetweenChatsMs: delay }).delayBetweenChatsMs).toBe(800);
    }
    expect(normalizeSettings({ delayBetweenChatsMs: 0 }).delayBetweenChatsMs).toBe(0);
    expect(normalizeSettings({ delayBetweenChatsMs: 2.5 }).delayBetweenChatsMs).toBe(2.5);
    expect(normalizeSettings({ rootFolder: '' }).rootFolder).toBe('');
  });
  it('has the documented extensions', () => {
    expect(NOTE_EXTENSION).toEqual({ markdown: 'md', html: 'html', json: 'json', docx: 'docx' });
  });
});

describe('stored settings', () => {
  function fakeStorage(initial: Record<string, unknown>) {
    const data = { ...initial };
    const get = vi.fn((key: string) => Promise.resolve(key in data ? { [key]: data[key] } : {}));
    const set = vi.fn((items: Record<string, unknown>) => {
      Object.assign(data, items);
      return Promise.resolve();
    });
    vi.stubGlobal('chrome', { storage: { local: { get, set } } });
    return { data, get, set };
  }

  it('loads and normalizes', async () => {
    fakeStorage({ settings: { saveThinking: false, noteFormat: 'pdf' } });
    const loaded = await loadSettings();
    expect(loaded.saveThinking).toBe(false);
    expect(loaded.noteFormat).toBe('markdown');
  });
  it('saves a patch on top and returns it', async () => {
    const store = fakeStorage({});
    const saved = await saveSettings({ destination: 'folder', delayBetweenChatsMs: -1 });
    expect(saved.destination).toBe('folder');
    expect(saved.delayBetweenChatsMs).toBe(800);
    expect(store.data.settings).toEqual(saved);
    expect(store.set).toHaveBeenCalledOnce();
  });
});

describe('derived settings', () => {
  it('exportsAsZip', () => {
    const run = (bulk: boolean, hasFiles: boolean, s: Partial<Settings> = {}) =>
      exportsAsZip(with_(s), { bulk, hasFiles });
    expect(run(true, false)).toBe(true);
    expect(run(false, true)).toBe(true);
    expect(run(false, true, { saveAttachments: false })).toBe(false);
    expect(run(false, false)).toBe(false);
    expect(run(true, true, { destination: 'folder' })).toBe(false);
  });
  it('obsidianMode and effectiveSettings', () => {
    const vault = with_({ destination: 'obsidian', noteFormat: 'json' });
    expect(obsidianMode(vault)).toBe(true);
    expect(effectiveSettings(vault)).toEqual({
      ...vault,
      noteFormat: 'markdown',
      onFolderExists: 'overwrite',
    });
    expect(obsidianMode(with_({ destination: 'folder', obsidian: true }))).toBe(true);
    expect(obsidianMode(with_({ destination: 'folder' }))).toBe(false);
    expect(obsidianMode(with_({ obsidian: true }))).toBe(false);
    const plain = with_({});
    expect(effectiveSettings(plain)).toBe(plain);
  });
  it('exportRootFolder', () => {
    expect(exportRootFolder(with_({ rootFolder: 'Mine' }))).toBe('Mine');
    expect(exportRootFolder(with_({ rootFolder: 'Mine', destination: 'folder' }))).toBe('');
  });
});

describe('job record', () => {
  const item = (status: JobItem['status'], extra: Partial<JobItem> = {}): JobItem => ({
    id: 'c1',
    title: 'Chat',
    updatedAt: null,
    status,
    ...extra,
  });

  it('counts items, with running as pending', () => {
    const counts = jobCounts({
      items: [item('done'), item('running'), item('pending'), item('error'), item('skipped')],
    });
    expect(JSON.stringify(counts)).toBe(
      '{"total":5,"done":1,"warning":0,"error":1,"skipped":1,"pending":2}',
    );
  });
  it('keys items by project and id', () => {
    expect(itemKey(item('done'))).toBe('/c1');
    expect(itemKey(item('done', { projectId: 'p9' }))).toBe('p9/c1');
  });
  it('knows when a run is active', () => {
    const job = (status: JobState['status']) => ({ status }) as JobState;
    expect(isJobActive(job('running'))).toBe(true);
    expect(isJobActive(job('cancelling'))).toBe(true);
    expect(isJobActive(job('stopped'))).toBe(false);
    expect(isJobActive(null)).toBe(false);
    expect(isJobActive(undefined)).toBe(false);
  });
});
