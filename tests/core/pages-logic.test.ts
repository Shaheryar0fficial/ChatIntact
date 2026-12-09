import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { ConversationSummary } from '../../src/model/conversation';
import type { ProjectSummary } from '../../src/model/project';
import {
  DEFAULT_FILTER,
  DEFAULT_PROJECT_FILTER,
  chatSource,
  filterConversations,
  filterProjects,
  keptFilter,
  projectCounts,
  savedStatus,
  withKept,
  type SavedRecord,
} from '../../src/core/pages/chat-filter';
import {
  lookupAll,
  readTakeout,
  type LookupAnswer,
  type LookupProgress,
} from '../../src/core/pages/takeout-lookup';

function makeChat(id: string, overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id,
    platform: 'claude',
    title: `Topic ${id}`,
    url: `https://claude.ai/chat/${id}`,
    createdAt: '2026-04-10T10:00:00.000Z',
    updatedAt: '2026-04-11T12:00:00.000Z',
    ...overrides,
  };
}

function makeProject(id: string, overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id,
    platform: 'claude',
    name: `Space ${id}`,
    description: `Notes for ${id}`,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-05T00:00:00.000Z',
    url: `https://claude.ai/project/${id}`,
    ...overrides,
  };
}

describe('chat-filter', () => {
  it('exposes exact default filter shapes and field ordering', () => {
    expect(Object.keys(DEFAULT_FILTER)).toEqual([
      'query',
      'from',
      'to',
      'status',
      'source',
      'project',
      'sort',
      'descending',
    ]);
    expect(DEFAULT_FILTER).toEqual({
      query: '',
      from: '',
      to: '',
      status: 'all',
      source: 'all',
      project: null,
      sort: 'updatedAt',
      descending: true,
    });
    expect(DEFAULT_PROJECT_FILTER).toEqual({
      query: '',
      sort: 'updatedAt',
      descending: true,
    });
  });

  it('classifies chatSource with takeout > search > saved > list precedence', () => {
    expect(chatSource(makeChat('a', { fromTakeout: true, foundBySearch: true }))).toBe('takeout');
    expect(chatSource(makeChat('b', { foundBySearch: true, savedBefore: true }))).toBe('search');
    expect(chatSource(makeChat('c', { savedBefore: true }))).toBe('saved');
    expect(chatSource(makeChat('d'))).toBe('list');
  });

  it('tallies projectCounts with empty project first and named projects sorted', () => {
    const list = [
      makeChat('1', { project: 'Zebra' }),
      makeChat('2'),
      makeChat('3', { project: 'Alpha' }),
      makeChat('4', { project: '' }),
      makeChat('5', { project: 'Alpha' }),
    ];
    expect(projectCounts(list)).toEqual([
      ['', 2],
      ['Alpha', 2],
      ['Zebra', 1],
    ]);
  });

  it('classifies savedStatus across new, saved, changed, missingFiles, and incomplete', () => {
    const chat = makeChat('x', { updatedAt: '2026-05-01T08:00:00.000Z' });
    expect(savedStatus(chat, undefined)).toBe('new');
    expect(savedStatus(chat, { updatedAt: '2026-05-01T08:00:00.000Z' })).toBe('saved');
    expect(savedStatus(chat, { updatedAt: '2026-05-01T08:00:00.000Z', missingFiles: 0 })).toBe(
      'saved',
    );
    expect(savedStatus(chat, { updatedAt: '2026-05-01T08:00:00.000Z', missingFiles: 1 })).toBe(
      'changed',
    );
    expect(savedStatus(chat, { updatedAt: '2026-05-01T08:00:00.000Z', incomplete: true })).toBe(
      'changed',
    );
    expect(savedStatus(chat, { updatedAt: '2026-04-30T08:00:00.000Z' })).toBe('changed');
    expect(savedStatus(makeChat('y', { updatedAt: null }), { updatedAt: null })).toBe('changed');
  });

  it('serializes keptFilter in exact key order and validates withKept defensively', () => {
    const kept = keptFilter({
      ...DEFAULT_FILTER,
      query: 'ignored',
      from: '2026-01-01',
      sort: 'title',
      descending: false,
      status: 'changed',
      source: 'takeout',
      project: 'Research',
    });
    expect(Object.keys(kept)).toEqual(['sort', 'descending', 'status', 'source', 'project']);
    expect(kept).toEqual({
      sort: 'title',
      descending: false,
      status: 'changed',
      source: 'takeout',
      project: 'Research',
    });

    expect(withKept(DEFAULT_FILTER, null)).toEqual(DEFAULT_FILTER);
    expect(withKept(DEFAULT_FILTER, 'bad')).toEqual(DEFAULT_FILTER);
    expect(
      withKept(DEFAULT_FILTER, {
        query: 'must-ignore',
        from: '2026-01-01',
        sort: 'bogus',
        descending: 'nope',
        status: 'saved',
        source: 'unknown',
        project: 123,
      }),
    ).toEqual({
      ...DEFAULT_FILTER,
      status: 'saved',
    });
  });

  it('filters conversations by words, local timezone dates, status, source, project and stably sorts', () => {
    const chats = [
      makeChat('c1', {
        title: 'Garden Seeds',
        project: 'Home',
        createdAt: '2026-06-01T23:30:00.000Z', // 2026-06-02 in Asia/Tokyo
        updatedAt: '2026-06-05T10:00:00.000Z',
      }),
      makeChat('c2', {
        title: 'Garden Tools',
        project: 'Home',
        createdAt: null,
        updatedAt: '2026-06-02T05:00:00.000Z',
        foundBySearch: true,
      }),
      makeChat('c3', {
        title: 'Garden Plan',
        createdAt: 'not-a-date',
        updatedAt: '2026-06-05T10:00:00.000Z',
      }),
    ];
    const saved = new Map<string, SavedRecord>([['c1', { updatedAt: '2026-06-05T10:00:00.000Z' }]]);

    const byDate = filterConversations(
      chats,
      { ...DEFAULT_FILTER, from: '2026-06-02', to: '2026-06-02' },
      'Asia/Tokyo',
      saved,
    );
    expect(byDate.map((c) => c.id)).toEqual(['c1', 'c2']);

    const byQueryAndSource = filterConversations(
      chats,
      { ...DEFAULT_FILTER, query: 'garden home', source: 'search' },
      'UTC',
      saved,
    );
    expect(byQueryAndSource.map((c) => c.id)).toEqual(['c2']);

    const byStatus = filterConversations(
      chats,
      { ...DEFAULT_FILTER, status: 'saved', project: 'Home' },
      'UTC',
      saved,
    );
    expect(byStatus.map((c) => c.id)).toEqual(['c1']);

    // Stable sort on equal updatedAt keeps original order (c1 before c3).
    const sorted = filterConversations(chats, {
      ...DEFAULT_FILTER,
      sort: 'updatedAt',
      descending: true,
    });
    expect(sorted.map((c) => c.id)).toEqual(['c1', 'c3', 'c2']);
  });

  it('filters and sorts projects including missing knowledgeCount as -1', () => {
    const list = [
      makeProject('p1', { name: 'Beta', description: 'alpha notes', knowledgeCount: 3 }),
      makeProject('p2', { name: 'Alpha', description: 'general' }),
      makeProject('p3', { name: 'Gamma', description: 'alpha docs', knowledgeCount: 0 }),
    ];

    expect(
      filterProjects(list, { query: 'alpha', sort: 'knowledgeCount', descending: false }).map(
        (p) => p.id,
      ),
    ).toEqual(['p2', 'p3', 'p1']);

    expect(
      filterProjects(list, { query: '', sort: 'name', descending: false }).map((p) => p.id),
    ).toEqual(['p2', 'p1', 'p3']);
  });
});

describe('takeout-lookup', () => {
  it('reads unique chat ids and newest timestamp from JSON and Takeout zip files', async () => {
    const records = [
      {
        titleUrl: 'https://gemini.google.com/app/0123456789abcdef',
        time: '2025-11-10T09:00:00.000Z',
      },
      {
        details: [{ url: 'https://gemini.google.com/u/1/app/fedcba9876543210' }],
        time: '2025-12-01T15:30:00.000Z',
      },
      {
        titleUrl: 'https://gemini.google.com/app/0123456789abcdef',
        time: '2025-10-01T00:00:00.000Z',
      },
    ];
    const jsonFile = new File([JSON.stringify(records)], 'MyActivity.json', {
      type: 'application/json',
    });
    expect(await readTakeout(jsonFile)).toEqual({
      ids: ['fedcba9876543210', '0123456789abcdef'],
      newest: '2025-12-01T15:30:00.000Z',
    });

    const zipped = zipSync({
      'Takeout/My Activity/Gemini Apps/MyActivity.json': strToU8(JSON.stringify(records)),
      'Takeout/My Activity/Gemini Apps/broken.json': strToU8('{not valid json'),
    });
    const zipFile = new File([new Uint8Array(zipped)], 'takeout.zip', { type: 'application/zip' });
    expect(await readTakeout(zipFile)).toEqual({
      ids: ['fedcba9876543210', '0123456789abcdef'],
      newest: '2025-12-01T15:30:00.000Z',
    });

    const unrelated = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    expect(await readTakeout(unrelated)).toEqual({ ids: [], newest: null });
  });

  it('throttles after failures, follows retry backoff schedule, and respects stop', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => `id${i}`);
    const sleeps: number[] = [];
    const progressLog: LookupProgress[] = [];
    const asked: Array<{ batchLen: number; atOnce: number }> = [];
    let callNum = 0;

    const ask = vi.fn((batch: string[], atOnce: number): Promise<LookupAnswer> => {
      callNum += 1;
      asked.push({ batchLen: batch.length, atOnce });
      if (callNum === 1) {
        return Promise.resolve({
          conversations: [makeChat(batch[0]!, { platform: 'gemini', fromTakeout: true })],
          missing: [batch[1]!],
          failed: [batch[2]!],
        });
      }
      if (callNum === 2) {
        return Promise.resolve({ conversations: [], missing: [], failed: [batch[0]!] });
      }
      if (callNum === 3) {
        // First retry round resolves one id and still fails the other
        return Promise.resolve({
          conversations: [makeChat(batch[0]!, { platform: 'gemini', fromTakeout: true })],
          missing: [],
          failed: batch.slice(1),
        });
      }
      return Promise.resolve({ conversations: [], missing: [], failed: batch });
    });

    const foundBatches: number[] = [];
    const result = await lookupAll(ids, ask, {
      onFound: (convs) => foundBatches.push(convs.length),
      onProgress: (p) => progressLog.push(p),
      stopped: () => false,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });

    expect(asked).toEqual([
      { batchLen: 20, atOnce: 4 },
      { batchLen: 5, atOnce: 1 },
      { batchLen: 2, atOnce: 1 },
      { batchLen: 1, atOnce: 1 },
      { batchLen: 1, atOnce: 1 },
    ]);
    expect(sleeps).toEqual([3_000, 30_000, 60_000, 120_000]);
    expect(result).toEqual({ added: 2, missing: 1, failed: 1 });
    expect(foundBatches).toEqual([1, 0, 1, 0, 0]);
    expect(progressLog[0]).toEqual({ phase: 'first', done: 20, total: 25 });
    expect(progressLog[1]).toEqual({ phase: 'first', done: 25, total: 25 });
    expect(progressLog[2]).toEqual({ phase: 'again', done: 0, total: 2, waiting: true });
    expect(progressLog[3]).toEqual({ phase: 'again', done: 2, total: 2, waiting: false });
  });

  it('keeps unretried failures when stopped during a retry wait', async () => {
    let stopFlag = false;
    const result = await lookupAll(
      ['a', 'b'],
      (batch) => Promise.resolve({ conversations: [], missing: [], failed: batch }),
      {
        onFound: () => {},
        stopped: () => stopFlag,
        sleep: () => {
          stopFlag = true;
          return Promise.resolve();
        },
      },
    );
    expect(result).toEqual({ added: 0, missing: 0, failed: 2 });
  });
});
