import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSummary } from '../../src/model/conversation';
import {
  forgetList,
  listKey,
  loadList,
  loadTakeoutUntil,
  mergeList,
  refreshListed,
  rememberTakeoutUntil,
  saveList,
  type CachedList,
} from '../../src/core/memory/read-list';
import {
  forgetFound,
  foundKey,
  loadFound,
  loadSearchState,
  mergeFound,
  refreshFound,
  rememberFound,
  saveSearchState,
} from '../../src/core/memory/search-finds';

/** A pretend chrome.storage.local that can be told to break. */
function fakeStorage() {
  const data: Record<string, unknown> = {};
  const state = { broken: false };
  const guard = async () => {
    await Promise.resolve();
    if (state.broken) throw new Error('storage is down');
  };
  const names = (arg: string | string[]) => (Array.isArray(arg) ? arg : [arg]);
  const local = {
    get: vi.fn(async (key: string) => {
      await guard();
      return key in data ? { [key]: structuredClone(data[key]) } : {};
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      await guard();
      Object.assign(data, structuredClone(items));
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      await guard();
      for (const key of names(keys)) delete data[key];
    }),
  };
  vi.stubGlobal('chrome', { storage: { local } });
  return { data, local, state };
}

const chat = (id: string, title = `Chat ${id}`, extra: Partial<ConversationSummary> = {}) =>
  ({
    id,
    platform: 'grok',
    title,
    createdAt: null,
    updatedAt: '2025-03-04T05:06:07Z',
    url: `https://grok.com/c/${id}`,
    ...extra,
  }) as ConversationSummary;

let store: ReturnType<typeof fakeStorage>;
beforeEach(() => {
  store = fakeStorage();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('read list', () => {
  it('names its key after the platform', () => {
    expect(listKey('deepseek')).toBe('listed:deepseek');
  });

  it('loads nothing for a missing, odd or unreadable entry', async () => {
    expect(await loadList('grok')).toBeNull();
    store.data['listed:grok'] = { conversations: 'nope' };
    expect(await loadList('grok')).toBeNull();
    store.data['listed:grok'] = 42;
    expect(await loadList('grok')).toBeNull();
    store.data['listed:grok'] = { conversations: [] };
    store.state.broken = true;
    expect(await loadList('grok')).toBeNull();
  });

  it('keeps only usable chats and text gone ids', async () => {
    store.data['listed:grok'] = {
      conversations: [chat('k1'), { id: 3, title: 'x', url: 'y' }, null, chat('k2')],
      incomplete: 'yes',
      gone: ['g1', 9, 'g2'],
    };
    expect(await loadList('grok')).toEqual({
      conversations: [chat('k1'), chat('k2')],
      incomplete: true,
      gone: ['g1', 'g2'],
    });
  });

  it('leaves out the flags that are not set', async () => {
    store.data['listed:grok'] = { conversations: [chat('k1')], incomplete: 0, gone: 'g1' };
    expect(await loadList('grok')).toEqual({ conversations: [chat('k1')] });
  });

  it('replaces the cache with a complete read, minus gone chats', () => {
    const cached: CachedList = { conversations: [chat('old')], incomplete: true, gone: ['x'] };
    const merged = mergeList({ conversations: [chat('n1'), chat('x')] }, cached);
    expect(merged).toEqual({ conversations: [chat('n1')], gone: ['x'] });
  });

  it('flags a read cut short with no cache', () => {
    const merged = mergeList({ conversations: [chat('n1')], incomplete: { loaded: 1 } }, null);
    expect(merged).toEqual({ conversations: [chat('n1')], incomplete: true });
  });

  it('puts a partial read in front of the cached chats', () => {
    const cached: CachedList = {
      conversations: [chat('c1'), chat('c2', 'Old title')],
      gone: [],
    };
    const merged = mergeList(
      { conversations: [chat('c2', 'New title'), chat('c3')], reachedKnown: true },
      cached,
    );
    expect(merged).toEqual({ conversations: [chat('c2', 'New title'), chat('c3'), chat('c1')] });
  });

  it('keeps the old incomplete flag when the read met known chats or was stopped', () => {
    const cached: CachedList = { conversations: [chat('c1')], incomplete: true };
    expect(mergeList({ conversations: [], reachedKnown: true }, cached).incomplete).toBe(true);
    const stopped = { conversations: [], incomplete: { loaded: 0, stopped: true } };
    expect(mergeList(stopped, cached).incomplete).toBe(true);
    const clean: CachedList = { conversations: [chat('c1')] };
    expect(mergeList(stopped, clean).incomplete).toBeUndefined();
  });

  it('takes the flag from a partial read that ran out by itself', () => {
    const cached: CachedList = { conversations: [chat('c1')] };
    const read = { conversations: [chat('c2')], incomplete: { loaded: 1 } };
    expect(mergeList(read, cached)).toEqual({
      conversations: [chat('c2'), chat('c1')],
      incomplete: true,
    });
  });

  it('caps a merged list at 10,000 chats', () => {
    const many = Array.from({ length: 10_005 }, (_, i) => chat(`m${i}`));
    const merged = mergeList(
      { conversations: [chat('new')], reachedKnown: true },
      {
        conversations: many,
      },
    );
    expect(merged.conversations).toHaveLength(10_000);
    expect(merged.conversations[0]?.id).toBe('new');
  });

  it('saves and forgets in the order asked, waiting on the line', async () => {
    void saveList('grok', { conversations: [chat('s1')] });
    await forgetList('grok');
    expect(store.data['listed:grok']).toBeUndefined();
    await saveList('grok', { conversations: [chat('s2')] });
    expect(store.data['listed:grok']).toEqual({ conversations: [chat('s2')] });
  });

  it('swallows a failed write and carries on', async () => {
    store.state.broken = true;
    await expect(saveList('grok', { conversations: [] })).resolves.toBeUndefined();
    store.state.broken = false;
    await saveList('grok', { conversations: [chat('ok')] });
    expect(store.data['listed:grok']).toEqual({ conversations: [chat('ok')] });
  });

  it('moves a deleted chat to the gone list once', async () => {
    store.data['listed:grok'] = { conversations: [chat('d1'), chat('d2')], incomplete: true };
    await refreshListed('grok', 'd1', 'gone');
    expect(store.data['listed:grok']).toEqual({
      conversations: [chat('d2')],
      incomplete: true,
      gone: ['d1'],
    });
    store.local.set.mockClear();
    await refreshListed('grok', 'd1', 'gone');
    expect(store.local.set).not.toHaveBeenCalled();
  });

  it('keeps only the latest 2,000 gone ids', async () => {
    const gone = Array.from({ length: 2_000 }, (_, i) => `old${i}`);
    store.data['listed:grok'] = { conversations: [], gone };
    await refreshListed('grok', 'fresh', 'gone');
    const saved = store.data['listed:grok'] as CachedList;
    expect(saved.gone).toHaveLength(2_000);
    expect(saved.gone?.[0]).toBe('old1');
    expect(saved.gone?.at(-1)).toBe('fresh');
  });

  it('renames a listed chat, and ignores empty or unchanged titles', async () => {
    store.data['listed:grok'] = { conversations: [chat('r1', 'Before')] };
    await refreshListed('grok', 'r1', { title: 'After' });
    expect(store.data['listed:grok']).toEqual({ conversations: [chat('r1', 'After')] });
    store.local.set.mockClear();
    await refreshListed('grok', 'r1', { title: '' });
    await refreshListed('grok', 'r1', { title: 'After' });
    await refreshListed('grok', 'missing', { title: 'Other' });
    expect(store.local.set).not.toHaveBeenCalled();
  });

  it('does nothing to a list that was never stored', async () => {
    await refreshListed('grok', 'x', 'gone');
    expect(store.local.set).not.toHaveBeenCalled();
  });

  it('keeps the latest Takeout time', async () => {
    expect(await loadTakeoutUntil('gemini')).toBeNull();
    await rememberTakeoutUntil('gemini', '2025-05-05');
    await rememberTakeoutUntil('gemini', '2024-01-01');
    expect(await loadTakeoutUntil('gemini')).toBe('2025-05-05');
    await rememberTakeoutUntil('gemini', '2025-06-01');
    expect(store.data['takeoutUntil:gemini']).toBe('2025-06-01');
  });

  it('reads a non-text Takeout time as none', async () => {
    store.data['takeoutUntil:gemini'] = 17;
    expect(await loadTakeoutUntil('gemini')).toBeNull();
  });
});

describe('chats found by search', () => {
  it('names its key after the platform', () => {
    expect(foundKey('chatgpt')).toBe('searchFound:chatgpt');
  });

  it('merges by id, moving a newer entry to the back', () => {
    const merged = mergeFound(
      [chat('p1'), chat('p2', 'old'), chat('p3')],
      [chat('p2', 'new'), chat('p4')],
    );
    expect(merged.map((c) => [c.id, c.title])).toEqual([
      ['p1', 'Chat p1'],
      ['p3', 'Chat p3'],
      ['p2', 'new'],
      ['p4', 'Chat p4'],
    ]);
  });

  it('keeps the last 5,000 found chats', () => {
    const before = Array.from({ length: 5_000 }, (_, i) => chat(`f${i}`));
    const merged = mergeFound(before, [chat('latest')]);
    expect(merged).toHaveLength(5_000);
    expect(merged[0]?.id).toBe('f1');
    expect(merged.at(-1)?.id).toBe('latest');
  });

  it('loads only usable chats, and nothing from junk', async () => {
    store.data['searchFound:grok'] = [chat('u1'), { id: 'u2' }, 'junk'];
    expect(await loadFound('grok')).toEqual([chat('u1')]);
    store.data['searchFound:grok'] = { not: 'a list' };
    expect(await loadFound('grok')).toEqual([]);
    store.state.broken = true;
    expect(await loadFound('grok')).toEqual([]);
  });

  it('remembers more found chats on top of the stored ones', async () => {
    store.data['searchFound:grok'] = [chat('a1')];
    await rememberFound('grok', [chat('a2')]);
    expect(store.data['searchFound:grok']).toEqual([chat('a1'), chat('a2')]);
  });

  it('queues nothing for an empty batch', async () => {
    await rememberFound('grok', []);
    expect(store.local.get).not.toHaveBeenCalled();
    expect(store.local.set).not.toHaveBeenCalled();
  });

  it('forgets both keys in one call', async () => {
    store.data['searchFound:grok'] = [chat('a1')];
    store.data['searchState:grok'] = { asked: [], words: [], seen: [] };
    await forgetFound('grok');
    expect(store.local.remove).toHaveBeenCalledTimes(1);
    expect(store.data).toEqual({});
  });

  it('loads a search state only when all three parts are lists', async () => {
    const whole = { asked: ['q'], words: [['w', 2]], seen: ['id'] };
    await saveSearchState('grok', whole as never);
    expect(await loadSearchState('grok')).toEqual(whole);
    store.data['searchState:grok'] = { asked: [], words: [] };
    expect(await loadSearchState('grok')).toBeNull();
    store.data['searchState:grok'] = null;
    expect(await loadSearchState('grok')).toBeNull();
    store.state.broken = true;
    expect(await loadSearchState('grok')).toBeNull();
  });

  it('drops a found chat that was deleted', async () => {
    store.data['searchFound:grok'] = [chat('d1'), chat('d2')];
    await refreshFound('grok', 'd1', 'gone');
    expect(store.data['searchFound:grok']).toEqual([chat('d2')]);
  });

  it('updates the title and time, keeping the old ones when none is given', async () => {
    store.data['searchFound:grok'] = [chat('t1', 'Old', { foundBySearch: true })];
    await refreshFound('grok', 't1', { title: '', updatedAt: '2026-01-01T00:00:00Z' });
    expect(store.data['searchFound:grok']).toEqual([
      chat('t1', 'Old', { foundBySearch: true, updatedAt: '2026-01-01T00:00:00Z' }),
    ]);
    await refreshFound('grok', 't1', { title: 'New', updatedAt: null });
    expect((store.data['searchFound:grok'] as ConversationSummary[])[0]).toMatchObject({
      title: 'New',
      updatedAt: '2026-01-01T00:00:00Z',
      foundBySearch: true,
    });
  });

  it('writes nothing when nothing changed or the chat is not there', async () => {
    store.data['searchFound:grok'] = [chat('t1', 'Same')];
    await refreshFound('grok', 't1', { title: 'Same' });
    await refreshFound('grok', 'other', 'gone');
    expect(store.local.set).not.toHaveBeenCalled();
  });
});
