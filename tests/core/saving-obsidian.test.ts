import { describe, expect, it, vi } from 'vitest';
import { CodedError } from '../../src/core/errors/codes';
import { StatusError, type Fetcher } from '../../src/core/net/fetch-json';
import { KEEP_MARK, keepLine, mergeNote } from '../../src/core/saving/note-merge';
import { ObsidianRest, originPattern } from '../../src/core/saving/rest-client';
import { ObsidianRestSink } from '../../src/core/saving/rest-sink';
import {
  dirOf,
  isImagePath,
  obsidianUri,
  parseVaultRules,
  relativePath,
  vaultSafeName,
} from '../../src/core/saving/vault-rules';

describe('vault rules and path helpers', () => {
  it('parses app.json settings and falls back to Obsidian defaults on bad input', () => {
    expect(parseVaultRules('Notes', null)).toEqual({
      name: 'Notes',
      attachments: { kind: 'chat' },
      wiki: true,
      linkFormat: 'shortest',
    });
    expect(parseVaultRules('Notes', '{not json')).toEqual({
      name: 'Notes',
      attachments: { kind: 'chat' },
      wiki: true,
      linkFormat: 'shortest',
    });
    expect(parseVaultRules('Notes', '"string"').attachments).toEqual({ kind: 'chat' });

    expect(
      parseVaultRules(
        'Work',
        JSON.stringify({
          attachmentFolderPath: './assets/img',
          useMarkdownLinks: true,
          newLinkFormat: 'relative',
        }),
      ),
    ).toEqual({
      name: 'Work',
      attachments: { kind: 'beside-sub', dir: 'assets/img' },
      wiki: false,
      linkFormat: 'relative',
    });

    expect(parseVaultRules('V', JSON.stringify({ attachmentFolderPath: '.' })).attachments).toEqual(
      { kind: 'beside' },
    );
    expect(
      parseVaultRules('V', JSON.stringify({ attachmentFolderPath: './' })).attachments,
    ).toEqual({ kind: 'beside' });
    expect(
      parseVaultRules('V', JSON.stringify({ attachmentFolderPath: 'Media/Chats' })).attachments,
    ).toEqual({ kind: 'shared', dir: 'Media/Chats' });
    expect(
      parseVaultRules('V', JSON.stringify({ attachmentFolderPath: '/..' })).attachments,
    ).toEqual({ kind: 'chat' });
    expect(parseVaultRules('V', JSON.stringify({ newLinkFormat: 'absolute' })).linkFormat).toBe(
      'absolute',
    );
  });

  it('sanitizes wikilink names, computes relative paths, image endings, dirOf, and URIs', () => {
    expect(vaultSafeName('A#B^C[D]E|F')).toBe('A_B_C_D_E_F');
    expect(relativePath('chats/2026', 'chats/2026/files/pic.png')).toBe('files/pic.png');
    expect(relativePath('chats/a/b', 'shared/c/pic.png')).toBe('../../../shared/c/pic.png');
    expect(relativePath('foo', 'foo')).toBe('../foo');

    expect(isImagePath('a/b.PNG')).toBe(true);
    expect(isImagePath('a/b.svg')).toBe(true);
    expect(isImagePath('a/b.avif')).toBe(true);
    expect(isImagePath('a/b.pdf')).toBe(false);

    expect(dirOf('a/b/c.md')).toBe('a/b');
    expect(dirOf('c.md')).toBe('');
    expect(dirOf('/c.md')).toBe('');

    expect(obsidianUri('My Vault', 'Chats/Hello World.md')).toBe(
      'obsidian://open?vault=My%20Vault&file=Chats%2FHello%20World.md',
    );
  });
});

describe('mergeNote and keep marker', () => {
  it('merges front matter properties, deduplicates tags, and preserves user notes after keep line', () => {
    expect(KEEP_MARK).toBe('%% chatintact:keep');
    const marker = keepLine('Your notes below stay on re-export');
    expect(marker).toBe('%% chatintact:keep Your notes below stay on re-export %%');

    const fresh = [
      '---',
      'title: Updated Chat',
      'tags: [ai, claude]',
      '---',
      '',
      'Fresh conversation body',
      '',
      marker,
      'Placeholder text',
    ].join('\n');

    const existing = [
      '---',
      'title: Old Chat',
      'tags:',
      '  - "claude"',
      "  - 'research'",
      'custom_field: keep me',
      '  continued line',
      '---',
      '',
      'Old body',
      '',
      '%% chatintact:keep Old wording %%   ',
      'My own summary',
      '- follow up item   ',
      '',
    ].join('\r\n');

    expect(mergeNote(fresh, null)).toBe(fresh);
    expect(mergeNote(fresh, '')).toBe(fresh);

    const merged = mergeNote(fresh, existing);
    expect(merged).toBe(
      [
        '---',
        'title: Updated Chat',
        'tags: [ai, claude, research]',
        'custom_field: keep me',
        '  continued line',
        '---',
        '',
        'Fresh conversation body',
        '',
        marker,
        'My own summary\r',
        '- follow up item',
        '',
      ].join('\n'),
    );
  });

  it('ignores non-matching keep markers, whitespace-only user parts, and empty front matter', () => {
    const fresh = '---\n---\nBody\n%% chatintact:keep stay %%\n';
    const existing = '---\n---\nOld\n%% chatintact:keepers not a marker %%\nUser text';
    expect(mergeNote(fresh, existing)).toBe(fresh);

    const onlySpace = 'Body\n%% chatintact:keep ok %%\n   \n\t\n';
    expect(mergeNote('New\n%% chatintact:keep ok %%\n', onlySpace)).toBe(
      'New\n%% chatintact:keep ok %%\n',
    );
  });
});

describe('ObsidianRest, originPattern, and ObsidianRestSink', () => {
  it('computes Chrome host permission origin patterns', () => {
    expect(originPattern('https://127.0.0.1:27124/')).toBe('https://127.0.0.1/*');
    expect(originPattern('  http://LOCALHOST:27123/api ')).toBe('http://localhost/*');
    expect(originPattern('https://[::1]:27124')).toBe('https://[::1]/*');
    expect(originPattern('ftp://example.com')).toBeNull();
    expect(originPattern('not a url')).toBeNull();
  });

  it('sends bearer auth, encodes paths, and maps offline/401/403/404 errors', async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    const fetcher: Fetcher = (url, init) => {
      seen.push({ url, init });
      if (url === 'https://127.0.0.1:27124/') {
        return Promise.resolve(
          new Response(JSON.stringify({ authenticated: true }), { status: 200 }),
        );
      }
      if (url.endsWith('/vault/.obsidian/app.json')) {
        return Promise.resolve(new Response('forbidden', { status: 403 }));
      }
      if (url.endsWith('/vault/missing.md')) {
        return Promise.resolve(new Response('nope', { status: 404 }));
      }
      if (url.endsWith('/vault/Folder/My%20Note.md') && init?.method === 'PUT') {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.endsWith('/vault/Folder/My%20Note.md') && init?.method === 'DELETE') {
        return Promise.resolve(new Response('', { status: 404 }));
      }
      if (url.endsWith('/open/Folder/My%20Note.md') && init?.method === 'POST') {
        return Promise.resolve(new Response('', { status: 200 }));
      }
      return Promise.resolve(new Response('# Note content', { status: 200 }));
    };

    const rest = new ObsidianRest('https://127.0.0.1:27124///', 'secret-key', fetcher);
    await rest.check();
    expect(await rest.readConfig()).toBeNull();
    expect(await rest.readText('missing.md')).toBeNull();
    expect(await rest.readText('Folder/My Note.md')).toBe('# Note content');
    await rest.write('Folder/My Note.md', new Blob(['hello'], { type: '' }));
    await rest.remove('Folder/My Note.md');
    await rest.open('Folder/My Note.md');

    expect((seen[0]?.init?.headers as Record<string, string>).authorization).toBe(
      'Bearer secret-key',
    );
    const putCall = seen.find((s) => s.init?.method === 'PUT');
    expect((putCall?.init?.headers as Record<string, string>)['content-type']).toBe(
      'application/octet-stream',
    );

    // Offline error
    const offline = new ObsidianRest('https://127.0.0.1:27124', 'k', () =>
      Promise.reject(new TypeError('connection refused')),
    );
    await expect(offline.check()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CodedError &&
        err.code === 'obsidian-offline' &&
        err.message === 'No answer from https://127.0.0.1:27124: connection refused',
    );

    // Bad key (401 and unauthenticated response)
    const badKey = new ObsidianRest('https://127.0.0.1:27124', 'bad', () =>
      Promise.resolve(new Response('', { status: 401 })),
    );
    await expect(badKey.readText('a.md')).rejects.toMatchObject({
      code: 'obsidian-key',
      message: 'The Local REST API refused the key (https://127.0.0.1:27124)',
    });

    const unauth = new ObsidianRest('https://127.0.0.1:27124', 'bad', () =>
      Promise.resolve(new Response(JSON.stringify({ authenticated: false }), { status: 200 })),
    );
    await expect(unauth.check()).rejects.toMatchObject({ code: 'obsidian-key' });

    const serverErr = new ObsidianRest('https://127.0.0.1:27124', 'k', () =>
      Promise.resolve(new Response('err', { status: 500 })),
    );
    await expect(serverErr.check()).rejects.toMatchObject({
      status: 500,
      url: 'https://127.0.0.1:27124',
    });
    expect(new StatusError(500, 'u').status).toBe(500);
  });

  it('writes notes and files through ObsidianRestSink', async () => {
    const write = vi.fn(() => Promise.resolve());
    const remove = vi.fn(() => Promise.resolve());
    const readText = vi.fn(() => Promise.resolve('old note'));
    const rest = { write, remove, readText } as unknown as ObsidianRest;

    const fetcher: Fetcher = () => Promise.resolve(new Response('img-data', { status: 200 }));
    const sink = new ObsidianRestSink(rest, fetcher);
    expect(sink.id).toBe('obsidian');
    expect(sink.fileConcurrency).toBe(2);

    await sink.writeText('Chats/a.md', '# Hello');
    await sink.writeFile('Chats/files/p.png', { kind: 'url', url: 'https://img.test/p.png' });
    await sink.removeFile('Chats/old.md');
    expect(await sink.readText('Chats/a.md')).toBe('old note');
    expect(await sink.finish('Chats/a.md')).toEqual({ kind: 'obsidian', path: 'Chats/a.md' });

    expect(write).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith('Chats/old.md');
  });
});
