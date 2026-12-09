import { describe, expect, it } from 'vitest';
import { search, searchCounts } from '../../src/core/search/engine';
import { snippet } from '../../src/core/search/snippets';
import { formLanguages, wordStems } from '../../src/core/search/stemming';
import {
  holdsTerm,
  markPattern,
  normalize,
  queryParts,
  queryTerms,
  refineParts,
  refineTerms,
} from '../../src/core/search/terms';
import type { IndexedNote } from '../../src/core/search/types';

function makeNote(overrides: Partial<IndexedNote> & { key: string }): IndexedNote {
  return {
    title: 'Sample',
    platform: 'claude',
    url: null,
    project: null,
    created: '2026-04-10 12:00',
    messages: [],
    files: [],
    ...overrides,
  };
}

describe('stemming and query parsing', () => {
  it('picks stemming languages from browser locale', () => {
    expect(formLanguages('en-US')).toEqual(['en']);
    expect(formLanguages('de-DE')).toEqual(['en', 'de']);
    expect(formLanguages('fr_CA')).toEqual(['en', 'fr']);
    expect(formLanguages('ja-JP')).toEqual(['en']);
    expect(formLanguages('')).toEqual(['en']);
  });

  it('stems English and Russian words and rejects invalid tokens', () => {
    expect(wordStems('running', ['en'])).toEqual(['run']);
    expect(wordStems('1234', ['en'])).toEqual([]);
    expect(wordStems('машины', ['en'])).toEqual(['машин']);
  });

  it('normalizes case and Cyrillic ё, and parses phrases and exclusions', () => {
    expect(normalize('Ёжик И Ель')).toBe('ежик и ель');
    expect(queryTerms('  "exact phrase"  Alpha "unclosed ')).toEqual([
      'exact phrase',
      'alpha',
      '"unclosed',
    ]);
    expect(refineTerms('keep -drop -"bad phrase" - --double')).toEqual({
      include: ['keep', '-'],
      exclude: ['drop', 'bad phrase', '-double'],
    });

    const parts = queryParts('"running fast" running', ['en']);
    expect(parts[0]?.stems).toEqual([]);
    expect(parts[1]?.stems).toEqual(['run']);

    const refined = refineParts('alpha -running', ['en']);
    expect(refined.exclude[0]?.stems).toEqual(['run']);
  });

  it('matches stems only at word starts and highlights with markPattern and snippet', () => {
    const term = { text: 'running', stems: ['run'] };
    expect(holdsTerm('we run daily', term)).toBe(true);
    expect(holdsTerm('pruning trees', term)).toBe(false);

    const rx = markPattern([term]);
    expect(rx).not.toBeNull();
    expect('we runner fast'.match(rx!)).toEqual(['runner']);

    const longText = `${'a '.repeat(50)}Target word appears here${' b'.repeat(120)}`;
    const pieces = snippet(longText, [{ text: 'target', stems: [] }]);
    expect(pieces[0]).toEqual({ text: '…', match: false });
    expect(pieces[pieces.length - 1]).toEqual({ text: '…', match: false });
    expect(pieces.some((p) => p.match && p.text === 'Target')).toBe(true);
  });
});

describe('archive search and facet counts', () => {
  const notes: IndexedNote[] = [
    makeNote({
      key: 'c1.md',
      platform: 'claude',
      project: 'Atlas',
      created: '2026-04-01 09:00',
      messages: [
        { role: 'user', time: null, text: 'Deploy the runner service' },
        { role: 'assistant', time: null, text: 'Runner deployed cleanly' },
      ],
      files: [{ key: 'files/log.txt', name: 'log.txt', text: 'runner log ok' }],
    }),
    makeNote({
      key: 'g1.md',
      platform: 'gemini',
      project: 'Beacon',
      created: '2026-04-05 14:00',
      messages: [{ role: 'assistant', time: null, text: 'Running benchmarks now' }],
    }),
    makeNote({
      key: 'd1.md',
      platform: 'deepseek',
      created: null,
      messages: [{ role: 'user', time: null, text: 'Running with legacy config' }],
    }),
  ];

  it('filters, sorts, and respects hit limits while reporting totals', () => {
    const newest = search(notes, 'running', { forms: true, languages: ['en'] });
    expect(newest.chats).toBe(3);
    expect(newest.total).toBe(5);
    expect(newest.hits.map((h) => h.note.key)).toEqual([
      'g1.md',
      'c1.md',
      'c1.md',
      'c1.md',
      'd1.md',
    ]);

    const byMatches = search(notes, 'running', { sort: 'matches', languages: ['en'] }, 2);
    expect(byMatches.total).toBe(5);
    expect(byMatches.hits).toHaveLength(2);
    expect(byMatches.hits[0]?.note.key).toBe('c1.md');

    const scoped = search(notes, 'running', {
      within: 'benchmarks -legacy',
      from: '2026-04-02',
      to: '2026-04-06',
      languages: ['en'],
    });
    expect(scoped.hits.map((h) => h.note.key)).toEqual(['g1.md']);
  });

  it('computes cross-filtered facet counts for platforms, roles, and where', () => {
    const counts = searchCounts(notes, 'running', {
      platform: 'claude',
      languages: ['en'],
    });
    expect(counts.platforms).toEqual({ all: 5, claude: 3, gemini: 1, deepseek: 1 });
    expect(counts.roles).toEqual({ all: 3, user: 1, assistant: 1 });
    expect(counts.where).toEqual({ all: 3, messages: 2, files: 1 });
  });
});
