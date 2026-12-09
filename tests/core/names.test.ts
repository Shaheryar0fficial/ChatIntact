import { describe, expect, it } from 'vitest';
import { clipAtWord, clipGraphemes, trimEdges } from '../../src/core/names/text-cut';
import {
  avoidDeviceName,
  cleanFolderPath,
  cleanSegment,
  clipFileName,
  distinctNames,
  divideName,
  fitNames,
  joinSegments,
  PATH_LIMIT,
  TITLE_FLOOR,
  TITLE_LIMIT,
} from '../../src/core/names/segments';
import { chatFolderName, layoutChatFolder, titleInFolder } from '../../src/core/names/chat-folder';

describe('limits', () => {
  it('match the saved-note layout', () => {
    expect([TITLE_LIMIT, PATH_LIMIT, TITLE_FLOOR]).toEqual([80, 180, 12]);
  });
});

describe('text cutting', () => {
  it('trims whitespace and dots at both ends', () => {
    expect(trimEdges(' .. notes.v1 . ')).toBe('notes.v1');
  });

  it('never splits a grapheme', () => {
    const family = '👨‍👩‍👧';
    expect(clipGraphemes(`ab${family}cd`, 5)).toBe('ab');
    expect(clipGraphemes(`ab${family}cd`, 11)).toBe(`ab${family}c`);
    expect(clipGraphemes('short', 9)).toBe('short');
    expect(clipGraphemes(family, 1)).toBe('');
  });

  it('prefers a word boundary near the end', () => {
    expect(clipAtWord('river delta mapping', 11)).toBe('river delta');
    expect(clipAtWord('river delta mapping', 14)).toBe('river delta');
    expect(clipAtWord('a longwordthatgoeson', 10)).toBe('a longword');
    expect(clipAtWord('  padded  ', 20)).toBe('  padded  ');
    expect(clipAtWord('end. of story', 4)).toBe('end');
  });
});

describe('cleanSegment', () => {
  it('replaces unsafe characters and spaces out line breaks', () => {
    expect(cleanSegment('Q3: plan/budget?\n"draft"', 'x')).toBe('Q3_ plan_budget_ _draft_');
    expect(cleanSegment('bell\u0007 and\u0085 next', 'x')).toBe('bell_ and_ next');
  });

  it('collapses whitespace and trims dots', () => {
    expect(cleanSegment('  ...many    spaces\t\there...  ', 'x')).toBe('many spaces here');
  });

  it('normalizes to NFC', () => {
    expect(cleanSegment('café', 'x')).toBe('café');
  });

  it('falls back and guards device names', () => {
    expect(cleanSegment(' . ', 'Untitled')).toBe('Untitled');
    expect(cleanSegment('', 'aux')).toBe('aux_');
    expect(cleanSegment('LPT3.log', 'x')).toBe('LPT3_.log');
    expect(cleanSegment('console', 'x')).toBe('console');
  });

  it('shortens to the limit', () => {
    expect(cleanSegment('one two three four', 'x', 10)).toBe('one two');
  });
});

describe('avoidDeviceName', () => {
  it.each([
    ['com7', 'com7_'],
    ['Nul.tar.gz', 'Nul_.tar.gz'],
    ['com0', 'com0'],
    ['prn-list', 'prn-list'],
  ])('%s → %s', (name, expected) => {
    expect(avoidDeviceName(name)).toBe(expected);
  });
});

describe('divideName', () => {
  it.each([
    ['photo.final.jpeg', { base: 'photo.final', ext: '.jpeg' }],
    ['README', { base: 'README', ext: '' }],
    ['.env', { base: '.env', ext: '' }],
    ['dump.abcdefghijklmnopq', { base: 'dump.abcdefghijklmnopq', ext: '' }],
    ['dump.abcdefghijklmnop', { base: 'dump', ext: '.abcdefghijklmnop' }],
  ])('%s', (name, expected) => {
    expect(divideName(name)).toEqual(expected);
  });
});

describe('clipFileName', () => {
  it('shortens the stem and keeps the extension', () => {
    expect(clipFileName('quarterly-summary.xlsx', 12)).toBe('quarter.xlsx');
    expect(clipFileName('fits.txt', 8)).toBe('fits.txt');
    expect(clipFileName('...hidden.md', 4)).toBe('_.md');
    expect(clipFileName('aux-thing.txt', 7)).toBe('aux_.txt');
  });
});

describe('distinctNames', () => {
  it('numbers repeats ignoring case', () => {
    expect(distinctNames(['Map.png', 'map.PNG', 'map.png', 'map-2.png', ''])).toEqual([
      'Map.png',
      'map-2.PNG',
      'map-3.png',
      'map-2-2.png',
      'file',
    ]);
  });

  it('uses the given fallback', () => {
    expect(distinctNames(['?', ''], 'blob')).toEqual(['_', 'blob']);
  });
});

describe('fitNames', () => {
  it('keeps numbered names inside the limit', () => {
    const out = fitNames(['abcdefgh.txt', 'abcdefgh.txt', 'abcdefgh.txt'], 10);
    expect(out.every((n) => n.length <= 10)).toBe(true);
    expect(new Set(out.map((n) => n.toLowerCase())).size).toBe(3);
  });
});

describe('cleanFolderPath', () => {
  it('drops empty, dot and unusable parts', () => {
    expect(cleanFolderPath(' Notes // AI\\\\./../ chats: 2025 /?/')).toEqual([
      'Notes',
      'AI',
      'chats_ 2025',
    ]);
  });
});

describe('joinSegments', () => {
  it('joins safe parts', () => {
    expect(joinSegments('a', 'b c', 'd.md')).toBe('a/b c/d.md');
  });

  it.each([[''], ['.'], ['..'], ['x/y'], ['x\\y']])('refuses %j', (bad) => {
    expect(() => joinSegments('ok', bad)).toThrow(`Unsafe path segment: "${bad}"`);
  });
});

describe('chat folders', () => {
  it('builds folder names', () => {
    expect(chatFolderName('Soil tests', '2025-02-02', 'Gemini')).toBe(
      'Soil tests - 2025-02-02 (Gemini)',
    );
    expect(chatFolderName('Soil tests', '2025-02-02', null, 3)).toBe('Soil tests - 2025-02-02 (3)');
    expect(chatFolderName('Soil tests', '2025-02-02', '', 1)).toBe('Soil tests - 2025-02-02');
  });

  it('reads the title back', () => {
    expect(titleInFolder('Vault/AI/Soil tests - 2025-02-02 (Gemini) (2)')).toBe('Soil tests');
    expect(titleInFolder('a - 2024-01-01 - 2025-02-02')).toBe('a - 2024-01-01');
    expect(titleInFolder('x/Loose notes')).toBe('Loose notes');
    expect(titleInFolder('Odd - 2025-02-02 (a (b))')).toBe('Odd - 2025-02-02 (a (b))');
  });

  it('lays out a chat that fits', () => {
    expect(
      layoutChatFolder({
        rootPath: 'Exports',
        parents: ['Claude', 'Garden'],
        title: 'Compost: ratios?',
        date: '2025-04-04',
        platformLabel: null,
        fallbackTitle: 'Untitled',
      }),
    ).toEqual({
      folder: 'Compost_ ratios_ - 2025-04-04',
      folderPath: 'Claude/Garden/Compost_ ratios_ - 2025-04-04',
      markdownPath: 'Claude/Garden/Compost_ ratios_ - 2025-04-04/Compost_ ratios_ - 2025-04-04.md',
      overBudget: false,
    });
  });

  it('shortens the title to the budget', () => {
    const plan = layoutChatFolder({
      parents: [],
      title: 'how to calibrate a moisture sensor for clay heavy soil in spring',
      date: '2025-04-04',
      platformLabel: 'Claude',
      noteExtension: 'docx',
      fallbackTitle: 'Untitled',
      budget: 90,
    });
    const length = plan.folder.length + 1 + plan.folder.length + '.docx'.length;
    expect(length).toBeLessThanOrEqual(90);
    expect(plan.overBudget).toBe(false);
    expect(plan.markdownPath).toBe(`${plan.folder}/${plan.folder}.docx`);
  });

  it('stops at the shortest title and says so', () => {
    const plan = layoutChatFolder({
      parents: ['deep'],
      title: 'a very long title that cannot possibly fit anywhere',
      date: '2025-04-04',
      platformLabel: null,
      longestInnerPath: 200,
      fallbackTitle: 'Untitled',
    });
    expect(plan.overBudget).toBe(true);
    expect(plan.folder.length).toBeLessThan(40);
  });
});
