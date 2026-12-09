import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  baseName,
  isGeminiActivity,
  readActivity,
  readTakeoutEntries,
  readTakeoutFiles,
  readZip,
} from '../../src/core/takeout/intake';

interface FakeTree {
  [name: string]: Uint8Array | string | FakeTree;
}

function makeFakeDir(name: string, tree: FakeTree): FileSystemDirectoryHandle {
  const entries = Object.entries(tree).map(([entryName, value]) => {
    if (value instanceof Uint8Array || typeof value === 'string') {
      const bytes = typeof value === 'string' ? strToU8(value) : value;
      const fh = {
        kind: 'file' as const,
        name: entryName,
        getFile: () => Promise.resolve(new File([new Uint8Array(bytes)], entryName)),
      } as unknown as FileSystemFileHandle;
      return [entryName, fh] as const;
    }
    return [entryName, makeFakeDir(entryName, value)] as const;
  });

  return {
    kind: 'directory',
    name,
    async *values() {
      await Promise.resolve();
      for (const [, handle] of entries) yield handle;
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('path predicates', () => {
  it('identifies Gemini activity paths and base names', () => {
    expect(isGeminiActivity('Takeout/My Activity/Gemini Apps/MyActivity.JSON')).toBe(true);
    expect(isGeminiActivity('Takeout/My Activity/Search/MyActivity.json')).toBe(false);
    expect(isGeminiActivity('Takeout/Gemini/photo.png')).toBe(false);
    expect(baseName('a/b/c.png')).toBe('c.png');
    expect(baseName('solo.json')).toBe('solo.json');
  });
});

describe('readZip', () => {
  it('streams stored and deflated entries in order and skips unwanted entries', async () => {
    const archive = zipSync({
      'Takeout/Gemini Apps/MyActivity.json': [strToU8('[{"ok":1}]'), { level: 0 }],
      'Takeout/Gemini Apps/ignore.bin': [strToU8('skip-me'), { level: 6 }],
      'Takeout/Gemini Apps/pic.png': [strToU8('png-bytes'), { level: 6 }],
    });
    const file = new File([archive], 'takeout.zip');
    const seen: [string, string][] = [];
    const decoder = new TextDecoder();

    await readZip(
      file,
      (name) => !name.endsWith('.bin'),
      (name, bytes) => {
        seen.push([name, decoder.decode(bytes)]);
      },
    );

    expect(seen).toEqual([
      ['Takeout/Gemini Apps/MyActivity.json', '[{"ok":1}]'],
      ['Takeout/Gemini Apps/pic.png', 'png-bytes'],
    ]);
  });

  it('propagates consumer errors', async () => {
    const archive = zipSync({ 'a.txt': strToU8('hello') });
    const file = new File([archive], 'err.zip');
    await expect(
      readZip(
        file,
        () => true,
        () => Promise.reject(new Error('boom')),
      ),
    ).rejects.toThrow('boom');
  });
});

describe('readTakeoutEntries, readActivity, and readTakeoutFiles', () => {
  it('walks folders depth-first, skips dotfiles, and includes root name in path', async () => {
    const root = makeFakeDir('Gemini Apps', {
      '.hidden.json': '[]',
      '.dotdir': { 'inside.json': '[]' },
      nested: {
        'a.json': '{"n":1}',
        'img.png': 'IMG',
      },
      'bad.json': '{broken',
      'good.json': '\uFEFF[{"x":2}]',
    });

    const visited: string[] = [];
    await readTakeoutEntries(
      { kind: 'folder', handle: root },
      () => true,
      (path) => {
        visited.push(path);
      },
    );
    expect(visited).toEqual([
      'Gemini Apps/nested/a.json',
      'Gemini Apps/nested/img.png',
      'Gemini Apps/bad.json',
      'Gemini Apps/good.json',
    ]);

    const activities = await readActivity({ kind: 'folder', handle: root });
    expect(activities).toEqual([{ n: 1 }, [{ x: 2 }]]);

    const files: string[] = [];
    await readTakeoutFiles(
      { kind: 'folder', handle: root },
      () => true,
      (name) => {
        files.push(name);
      },
    );
    expect(files).toEqual(['img.png']);
  });

  it('reads lone JSON files, lone non-JSON files, and zip files together', async () => {
    const zipBytes = zipSync({
      'Takeout/Gemini/part.json': strToU8('[1]'),
      'Takeout/Gemini/doc.pdf': strToU8('PDF'),
      'Takeout/Other/skip.pdf': strToU8('NO'),
    });
    const source = {
      kind: 'files' as const,
      files: [
        new File([zipBytes], 'part1.zip'),
        new File(['[2]'], 'standalone.json'),
        new File(['PHOTO'], 'photo.png'),
      ],
    };

    expect(await readActivity(source)).toEqual([[1], [2]]);

    const files: [string, string][] = [];
    const decoder = new TextDecoder();
    await readTakeoutFiles(
      source,
      () => true,
      (name, bytes) => {
        files.push([name, decoder.decode(bytes)]);
      },
    );
    expect(files).toEqual([
      ['doc.pdf', 'PDF'],
      ['photo.png', 'PHOTO'],
    ]);
  });

  it('also reads folders that only expose entries() instead of values()', async () => {
    const fileHandle = {
      kind: 'file' as const,
      name: 'MyActivity.json',
      getFile: () => Promise.resolve(new File(['[{"a":1}]'], 'MyActivity.json')),
    } as unknown as FileSystemFileHandle;
    const entriesOnly = {
      kind: 'directory' as const,
      name: 'Gemini Apps',
      async *entries() {
        await Promise.resolve();
        yield ['MyActivity.json', fileHandle] as const;
      },
    } as unknown as FileSystemDirectoryHandle;

    expect(await readActivity({ kind: 'folder', handle: entriesOnly })).toEqual([[{ a: 1 }]]);
  });
});
