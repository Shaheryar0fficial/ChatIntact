import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ChatNotFoundError,
  PlatformBusyError,
  PlatformFormatError,
} from '../../src/adapters/errors';
import type { PlatformAdapter } from '../../src/adapters/types';
import type { Conversation } from '../../src/model/conversation';
import { CodedError } from '../../src/shared/errors';
import type { JobState } from '../../src/shared/job';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';
import { FileWriteError } from '../../src/sinks/source';
import { ZipArchive } from '../../src/sinks/offscreen-sinks';
import { HttpError } from '../../src/util/http';
import { partName, requeueLostPart } from '../../src/core/engine/batch-runner';
import {
  bulkArchiveName,
  recordDestination,
  reusedFolder,
  zipTarget,
} from '../../src/core/engine/chat-exporter';
import {
  isRefusedLink,
  isTransientFailure,
  rethrowIfFatal,
  writeConversation,
  type WritableSink,
} from '../../src/core/engine/chat-writer';
import { DownloadInterruptedError } from '../../src/core/engine/chrome-downloads';
import { coded, isAlive, listHandlers, toCodedError } from '../../src/core/engine/page-common';
import type { RenderLabels } from '../../src/render/markdown';

const LABELS: RenderLabels = {
  user: 'User',
  assistant: 'Claude',
  untitled: 'Untitled',
  thinking: 'Thinking',
  noResults: 'No results',
  toolError: 'Error',
  attachments: 'Attachments',
  extractedOnly: 'extracted only',
  extractedPartial: 'partial',
  rebuiltFromChat: 'rebuilt',
  recompressed: 'recompressed',
  preview: 'preview',
  otherBranches: 'Other branches',
  stopped: 'Stopped',
  incomplete: 'Incomplete',
  myNotes: 'My notes',
  keepNotes: 'Keep below',
  thinkingFor: (s) => `${s}s`,
  webSearch: (q) => q,
  tools: (n) => `${n}`,
  attachmentFailed: (r) => `failed: ${r}`,
  unreadable: (k) => k,
  branch: (n) => `Branch ${n}`,
  selection: (c, t) => `${c}/${t}`,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chat-writer', () => {
  it('classifies refused links, transient failures, and fatal errors', () => {
    expect(isRefusedLink(new HttpError(403, 'https://x'))).toBe(true);
    expect(isRefusedLink(new FileWriteError('SERVER_BAD_CONTENT'))).toBe(true);
    expect(isRefusedLink(new HttpError(500, 'https://x'))).toBe(false);

    expect(isTransientFailure(new TypeError('offline'))).toBe(true);
    expect(isTransientFailure(new HttpError(503, 'https://x'))).toBe(true);
    expect(isTransientFailure(new DownloadInterruptedError('NETWORK_RESET'))).toBe(true);
    expect(isTransientFailure(new HttpError(404, 'https://x'))).toBe(false);

    expect(() => rethrowIfFatal(new DownloadInterruptedError('USER_CANCELED'), {})).toThrow(
      CodedError,
    );
    expect(() => rethrowIfFatal(null, { saveDialogSuspected: true })).toThrow(CodedError);
  });

  it('refreshes refused links, writes handoff, removes stale files, and aborts on fatal error', async () => {
    const writtenText = new Map<string, string>();
    const writtenFiles = new Map<string, string>();
    const removed: string[] = [];
    const aborted = vi.fn(() => Promise.resolve());

    const sink: WritableSink = {
      id: 'folder',
      writeText: (path, text) => {
        writtenText.set(path, text);
        return Promise.resolve();
      },
      writeFile: (path, source) => {
        if (source.kind === 'url' && source.url === 'https://old.test/img.png') {
          return Promise.reject(new HttpError(403, source.url));
        }
        writtenFiles.set(path, source.kind === 'url' ? source.url : source.kind);
        return Promise.resolve();
      },
      removeFile: (path) => {
        removed.push(path);
        return Promise.resolve();
      },
      finish: (markdownPath) =>
        Promise.resolve({ kind: 'folder', folder: 'Exports', path: markdownPath }),
      abort: aborted,
    };

    const chat: Conversation = {
      id: 'c1',
      platform: 'claude',
      title: 'Telemetry',
      url: 'https://claude.ai/chat/c1',
      createdAt: '2026-09-01T10:00:00.000Z',
      updatedAt: '2026-09-01T10:05:00.000Z',
      messages: [
        {
          id: 'm1',
          role: 'user',
          createdAt: '2026-09-01T10:00:00.000Z',
          blocks: [{ type: 'text', markdown: 'Attached graph.' }],
          attachments: [
            {
              id: 'a1',
              name: 'graph.png',
              origin: 'user-upload',
              source: { kind: 'url', url: 'https://old.test/img.png' },
            },
            {
              id: 'a2',
              name: 'missing.pdf',
              origin: 'user-upload',
              source: null,
              unavailableReason: 'expired',
            },
          ],
        },
      ],
      branches: [],
    };

    const progressCalls: [number, number][] = [];
    const outcome = await writeConversation(
      chat,
      { ...DEFAULT_SETTINGS, destination: 'folder' },
      {
        now: new Date('2026-09-01T12:00:00.000Z'),
        labels: LABELS,
        timeZone: 'UTC',
        describeFailure: (e) => String(e),
        refreshLink: () => Promise.resolve('https://fresh.test/img.png'),
        previousFiles: ['Telemetry - 2026-09-01 (Claude)/files/obsolete.txt'],
        onFileDone: (done, total) => progressCalls.push([done, total]),
      },
      () => sink,
    );

    expect(outcome.savedFiles).toBe(1);
    expect(outcome.failedFiles).toBe(1);
    expect(outcome.failures).toEqual([{ name: 'missing.pdf', reason: 'expired' }]);
    expect(progressCalls).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(writtenFiles.get('Telemetry - 2026-09-01 (Claude)/files/graph.png')).toBe(
      'https://fresh.test/img.png',
    );
    expect(writtenText.has('Telemetry - 2026-09-01 (Claude)/READ ME FIRST.md')).toBe(true);
    expect(removed).toEqual(['Telemetry - 2026-09-01 (Claude)/files/obsolete.txt']);
    expect(aborted).not.toHaveBeenCalled();
  });
});

describe('chat-exporter and batch-runner helpers', () => {
  it('computes destinations, zip targets, archive names, and reused folders', () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      destination: 'folder',
      onFolderExists: 'overwrite',
    };
    expect(recordDestination(settings, false)).toBe('folder');
    expect(recordDestination(settings, true)).toBe('zip');
    expect(zipTarget(settings, ['Root'])).toEqual({ kind: 'folder', overwrite: true });
    expect(bulkArchiveName('Claude', new Date('2026-09-01T15:30:00Z'), 'UTC')).toBe(
      'Claude - 2026-09-01 15-30.zip',
    );
    expect(partName('Claude - 2026-09-01 15-30.zip', 2)).toBe(
      'Claude - 2026-09-01 15-30 (part 2).zip',
    );
    expect(partName('Claude - 2026-09-01 15-30 (part 2).zip', 3)).toBe(
      'Claude - 2026-09-01 15-30 (part 3).zip',
    );
    expect(
      reusedFolder({ onFolderExists: 'copy' }, 'folder', {
        updatedAt: null,
        exportedAt: '2026-09-01T00:00:00Z',
        destination: 'folder',
        folder: 'Prior',
        missingFiles: 1,
      }),
    ).toBe('Prior');
  });

  it('requeues lost archive items and drops lost project chats', () => {
    const archive = new ZipArchive(
      {
        prepareFolder: () => Promise.resolve({ folder: 'F', folderPath: 'p' }),
        writeToFolder: () => Promise.resolve({ ok: true }),
        removeFromFolder: () => Promise.resolve({ ok: true }),
        readFromFolder: () => Promise.resolve(null),
        openZip: () => Promise.resolve('z1'),
        addToZip: () => Promise.resolve({ ok: true }),
        closeZipToUrl: () => Promise.resolve('blob:z1'),
        closeZipToFolder: () => Promise.resolve({ folder: 'F', path: 'a.zip' }),
        discardZip: () => Promise.resolve(),
        revokeBlobUrl: () => Promise.resolve(),
      },
      { kind: 'folder', overwrite: false },
      'Bulk.zip',
      { zipId: 'z1', name: 'Bulk.zip', folders: ['projects/p1', 'chat-a'] },
    );

    const job: JobState = {
      id: 'j1',
      platform: 'claude',
      status: 'running',
      settings: DEFAULT_SETTINGS,
      startedAt: '2026-09-01T00:00:00Z',
      tab: {},
      archiveMembers: {
        '/p1': ['projects/p1'],
        '/c1': ['chat-a'],
      },
      projects: {
        p1: {
          note: {
            id: 'p1',
            name: 'P1',
            description: '',
            instructions: '',
            url: 'https://claude.ai/project/p1',
            createdAt: null,
            updatedAt: null,
            knowledge: [],
            chats: [],
          },
          root: [],
          folderPath: 'Projects/P1',
          markdownPath: 'Projects/P1/P1.md',
          chatParents: ['Projects', 'P1', 'chats'],
          written: true,
        },
      },
      items: [
        {
          kind: 'project',
          id: 'p1',
          title: 'P1',
          updatedAt: null,
          status: 'done',
          path: 'Projects/P1/P1.md',
        },
        {
          kind: 'conversation',
          id: 'pc1',
          title: 'Child',
          updatedAt: null,
          projectId: 'p1',
          status: 'pending',
        },
        {
          id: 'c1',
          title: 'Chat A',
          updatedAt: null,
          status: 'done',
          path: 'chat-a/chat-a.md',
          savedFiles: 1,
        },
        { id: 'c2', title: 'Chat B', updatedAt: null, status: 'running' },
      ],
    };

    requeueLostPart(job, job.items[3]!, archive);
    expect(job.items.map((i) => i.id)).toEqual(['p1', 'c1', 'c2']);
    expect(job.items.every((i) => i.status === 'pending')).toBe(true);
    expect(job.items[2]?.path).toBeUndefined();
    expect(job.projects?.p1).toBeUndefined();
    expect(archive.snapshot().zipId).toBeNull();
    expect(archive.snapshot().folders).toEqual([]);
  });
});

describe('page-common', () => {
  it('checks liveness, maps adapter errors, and wires list handlers', async () => {
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'ext-1',
        sendMessage: vi.fn(() => Promise.resolve({ ok: true, value: null })),
      },
    });
    expect(isAlive()).toBe(true);

    expect(toCodedError(new HttpError(401, 'https://a'))).toMatchObject({ code: 'not-signed-in' });
    expect(toCodedError(new HttpError(429, 'https://a'))).toMatchObject({ code: 'rate-limited' });
    expect(toCodedError(new HttpError(404, 'https://a'))).toMatchObject({ code: 'chat-not-found' });
    expect(toCodedError(new PlatformFormatError('claude.ai', 'a.b.c', 'bad'))).toMatchObject({
      code: 'format-changed',
      message: 'a.b.c',
    });
    expect(toCodedError(new PlatformBusyError('gemini', 'busy'))).toMatchObject({
      code: 'platform-busy',
    });
    expect(toCodedError(new ChatNotFoundError('claude.ai', 'x'))).toMatchObject({
      code: 'chat-not-found',
    });
    await expect(
      coded(() => Promise.reject(new HttpError(403, 'https://x'))),
    ).rejects.toMatchObject({
      code: 'not-signed-in',
    });

    const adapter: PlatformAdapter = {
      platform: 'claude',
      getCurrentConversationId: () => 'c1',
      listConversations: (onProgress, shouldStop) => {
        onProgress?.(3);
        return Promise.resolve({
          conversations: [],
          ...(shouldStop?.() ? { incomplete: { stopped: true, loaded: 3 } } : {}),
        });
      },
      getConversation: () => Promise.reject(new Error('unused')),
    };

    const handlers = listHandlers('claude', adapter);
    const listRes = await handlers['conversations:list']!({}, {});
    expect(listRes).toEqual({ conversations: [] });
    expect(handlers['conversations:list-stop']!({}, {})).toBeNull();
    expect(
      await handlers['conversation:file-link']!({ conversationId: 'c1', attachmentId: 'a1' }, {}),
    ).toEqual({ url: null });
  });
});
