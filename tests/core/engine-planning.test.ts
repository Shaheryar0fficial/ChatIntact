import { describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../../src/model/conversation';
import type { Project } from '../../src/model/project';
import { parseVaultRules } from '../../src/obsidian/vault';
import type { JobState } from '../../src/shared/job';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';
import {
  creationDate,
  exportedMessages,
  moveToFolder,
  planConversationExport,
  renderNote,
  vaultBase,
  vaultLink,
} from '../../src/core/engine/chat-layout';
import {
  DownloadInterruptedError,
  DownloadTargets,
  downloadWithRetry,
  isExpectedLocation,
  isExtensionChangedOnly,
  isInExpectedFolder,
  waitsForSaveDialog,
  type StoredDownloadTargets,
} from '../../src/core/engine/chrome-downloads';
import {
  normalizeRegistry,
  Registry,
  type RegistryData,
  type RegistryStore,
} from '../../src/core/engine/export-registry';
import {
  chatParents,
  moveProject,
  planProjectExport,
  projectFolderName,
  projectKind,
  renderProjectMarkdown,
  type ProjectLabels,
  type ProjectNote,
} from '../../src/core/engine/project-layout';
import {
  renderReport,
  reportPath,
  wantsReport,
  type ReportLabels,
} from '../../src/core/engine/report-doc';
import { outline } from '../../src/core/engine/worker-ui';
import type { RenderLabels } from '../../src/render/markdown';

const TEST_LABELS: RenderLabels = {
  user: 'User',
  assistant: 'Claude',
  untitled: 'Untitled',
  thinking: 'Thinking',
  noResults: 'No results',
  toolError: 'Error',
  attachments: 'Attachments',
  extractedOnly: 'extracted text only',
  extractedPartial: 'partial text',
  rebuiltFromChat: 'rebuilt',
  recompressed: 'recompressed',
  preview: 'preview',
  otherBranches: 'Other branches',
  stopped: 'Stopped',
  incomplete: 'Incomplete',
  myNotes: 'My notes',
  keepNotes: 'Keep below',
  thinkingFor: (s) => `Thinking (${s}s)`,
  webSearch: (q) => `Search: ${q}`,
  tools: (n) => `${n} tools`,
  attachmentFailed: (r) => `failed: ${r}`,
  unreadable: (k) => `unreadable: ${k}`,
  branch: (n) => `Branch ${n}`,
  selection: (c, tot) => `${c} of ${tot}`,
};

function makeStore(initial: unknown = undefined): { store: RegistryStore; readRaw: () => unknown } {
  let state: unknown = initial;
  return {
    store: {
      load: () => Promise.resolve(state),
      save: (next: RegistryData) => {
        state = structuredClone(next);
        return Promise.resolve();
      },
    },
    readRaw: () => state,
  };
}

function sampleConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'chat-42',
    platform: 'claude',
    title: 'Orbital Mechanics Notes',
    url: 'https://claude.ai/chat/chat-42',
    createdAt: '2026-08-14T10:15:00.000Z',
    updatedAt: '2026-08-14T11:00:00.000Z',
    messages: [
      {
        id: 'm1',
        role: 'user',
        createdAt: '2026-08-14T10:15:00.000Z',
        blocks: [{ type: 'text', markdown: 'Compare Hohmann and bi-elliptic transfers.' }],
        attachments: [
          {
            id: 'att-1',
            name: 'orbit.png',
            origin: 'user-upload',
            source: { kind: 'url', url: 'https://files.test/orbit.png' },
          },
        ],
      },
      {
        id: 'm2',
        role: 'assistant',
        createdAt: '2026-08-14T10:16:00.000Z',
        blocks: [
          {
            type: 'text',
            markdown:
              'Here is a summary:\n```ts\nconst dv = 123;\n```\nSee [NASA](https://nasa.gov).',
          },
        ],
        attachments: [],
      },
    ],
    branches: [
      {
        forkAfterMessageId: 'm1',
        messages: [
          {
            id: 'm3',
            role: 'assistant',
            createdAt: '2026-08-14T10:20:00.000Z',
            blocks: [{ type: 'text', markdown: 'Alternate answer' }],
            attachments: [
              {
                id: 'att-2',
                name: 'notes.pdf',
                origin: 'user-upload',
                note: 'extracted-text-only',
                source: { kind: 'text', text: 'pdf text', mime: 'text/plain' },
              },
            ],
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('export-registry', () => {
  it('repairs damaged stored payloads and drops invalid records', () => {
    expect(normalizeRegistry(null)).toEqual({ records: {}, issued: [] });
    expect(normalizeRegistry('corrupt')).toEqual({ records: {}, issued: [] });
    const cleaned = normalizeRegistry({
      records: {
        'claude:ok': {
          updatedAt: '2026-01-01T00:00:00.000Z',
          exportedAt: '2026-01-02T00:00:00.000Z',
          destination: 'downloads',
          folder: 'Hello - 2026-01-01 (Claude)',
          missingFiles: 1,
        },
        'claude:bad-dest': {
          updatedAt: null,
          exportedAt: '2026-01-02T00:00:00.000Z',
          destination: 's3',
          folder: 'X',
        },
        'claude:bad-updated': {
          updatedAt: 12345,
          exportedAt: '2026-01-02T00:00:00.000Z',
          destination: 'folder',
          folder: 'Y',
        },
      },
      issued: ['alpha', 99, null, 'beta'],
      extra: true,
    });
    expect(Object.keys(cleaned.records)).toEqual(['claude:ok']);
    expect(cleaned.records['claude:ok']?.missingFiles).toBe(1);
    expect(cleaned.issued).toEqual(['alpha', 'beta']);
  });

  it('reserves folders case-insensitively and tracks unchanged chats', async () => {
    const { store } = makeStore();
    const reg = new Registry(store);

    expect(await reg.reserveFolder('AI Chats/Notes')).toBe('AI Chats/Notes');
    expect(await reg.reserveFolder('ai chats/notes')).toBe('ai chats/notes (2)');
    expect(await reg.reserveFolder('AI Chats/Notes')).toBe('AI Chats/Notes (3)');
    expect(await reg.reserveFolder('AI Chats/Notes', true)).toBe('AI Chats/Notes');

    await reg.remember('claude', 'c1', {
      updatedAt: '2026-05-01T00:00:00.000Z',
      exportedAt: '2026-05-02T00:00:00.000Z',
      destination: 'folder',
      folder: 'Rocket - 2026-05-01 (Claude)',
    });
    expect(await reg.isUnchanged('claude', 'c1', '2026-05-01T00:00:00.000Z')).toBe(true);
    expect(await reg.isUnchanged('claude', 'c1', null)).toBe(false);
    expect(await reg.isUnchanged('claude', 'c1', '')).toBe(false);

    await reg.remember('claude', 'c1@proj1', {
      updatedAt: '2026-05-01T00:00:00.000Z',
      exportedAt: '2026-05-03T00:00:00.000Z',
      destination: 'folder',
      folder: 'Projects/P/chats/Rocket Latest - 2026-05-01 (Claude)',
      missingFiles: 2,
    });
    await reg.remember('claude', 'project:proj1', {
      updatedAt: '2026-05-01T00:00:00.000Z',
      exportedAt: '2026-05-03T00:00:00.000Z',
      destination: 'folder',
      folder: 'Projects/P',
    });

    const chats = await reg.chats('claude');
    expect(chats).toEqual([
      {
        id: 'c1',
        title: 'Rocket Latest',
        updatedAt: '2026-05-01T00:00:00.000Z',
        missingFiles: 2,
      },
    ]);
    expect(await reg.size()).toBe(3);

    await reg.clear();
    expect(await reg.size()).toBe(0);
  });
});

describe('chrome-downloads', () => {
  it('classifies final download locations and Save As states', () => {
    expect(
      isExpectedLocation('C:\\Users\\me\\Downloads\\AI Chats\\chat.md', 'AI Chats/chat.md'),
    ).toBe(true);
    expect(isExpectedLocation('/dl/AI Chats/chat (2).md', 'AI Chats/chat.md')).toBe(true);
    expect(isExpectedLocation('/dl/AI Chats/chat.txt', 'AI Chats/chat.md')).toBe(false);
    expect(isExtensionChangedOnly('/dl/AI Chats/sheet.txt', 'AI Chats/sheet.xlsx')).toBe(true);
    expect(isExtensionChangedOnly('/dl/AI Chats/sheet.xlsx', 'AI Chats/sheet.xlsx')).toBe(false);
    expect(isInExpectedFolder('/dl/AI Chats/renamed.md', 'AI Chats/chat.md')).toBe(true);
    expect(isInExpectedFolder('/Desktop/chat.md', 'AI Chats/chat.md')).toBe(false);
    expect(isInExpectedFolder('/anywhere/chat.md', 'chat.md')).toBe(true);

    expect(
      waitsForSaveDialog(
        { state: 'in_progress', filename: '', bytesReceived: 0, totalBytes: 0 },
        'blob:https://ext/1',
      ),
    ).toBe(true);
    expect(
      waitsForSaveDialog(
        { state: 'in_progress', filename: '', bytesReceived: 0, totalBytes: 0 },
        'https://slow.example/file',
      ),
    ).toBe(false);
    expect(
      waitsForSaveDialog(
        { state: 'in_progress', filename: '', bytesReceived: 512, totalBytes: 0 },
        'https://files.example/file',
      ),
    ).toBe(true);
  });

  it('tracks bounded download targets and recalls persisted entries', async () => {
    let saved: StoredDownloadTargets | undefined;
    const targets = new DownloadTargets({
      load: () => Promise.resolve(saved),
      save: (data) => {
        saved = structuredClone(data);
        return Promise.resolve();
      },
    });
    const req = {
      url: 'https://files.test/a.png',
      filename: 'AI Chats/a.png',
      conflictAction: 'uniquify' as const,
    };
    targets.starting(req);
    expect(targets.known(7, req.url, true)).toEqual(req);
    expect(targets.known(8, req.url, false)).toBeUndefined();

    const restored = new DownloadTargets({
      load: () => Promise.resolve(saved),
      save: () => Promise.resolve(),
    });
    expect(await restored.recall(7, req.url)).toEqual(req);
  });

  it('retries transient download interruptions and discards partial ids', async () => {
    const delays: number[] = [];
    const discarded: number[] = [];
    let calls = 0;

    const result = await downloadWithRetry(
      { url: 'https://files.test/1', filename: 'a.bin', conflictAction: 'uniquify' },
      undefined,
      {
        download: () => {
          calls += 1;
          if (calls <= 2) {
            return Promise.reject(new DownloadInterruptedError('NETWORK_TIMEOUT', 100 + calls));
          }
          return Promise.resolve({ finalPath: '/dl/a.bin', saveDialogSuspected: false });
        },
        discard: (id) => {
          discarded.push(id);
          return Promise.resolve();
        },
        sleep: (ms) => {
          delays.push(ms);
          return Promise.resolve();
        },
      },
    );

    expect(result.finalPath).toBe('/dl/a.bin');
    expect(discarded).toEqual([101, 102]);
    expect(delays).toEqual([1000, 2000]);

    await expect(
      downloadWithRetry(
        { url: 'https://files.test/2', filename: 'b.bin', conflictAction: 'uniquify' },
        undefined,
        {
          download: () => Promise.reject(new DownloadInterruptedError('USER_CANCELED', 200)),
          discard: () => {
            throw new Error('should not discard non-retryable');
          },
          sleep: () => Promise.resolve(),
        },
      ),
    ).rejects.toMatchObject({ reason: 'USER_CANCELED', saveDialogSuspected: true });
  });
});

describe('chat-layout', () => {
  it('plans folders, vault attachments, moves, and renders all note formats', () => {
    const chat = sampleConversation();
    const settings: Settings = { ...DEFAULT_SETTINGS, claudeBranches: 'all' };
    expect(exportedMessages(chat, settings)).toHaveLength(3);
    expect(creationDate(chat, new Date('2026-10-01T00:00:00Z')).source).toBe('platform');

    const vault = parseVaultRules(
      'MyVault',
      JSON.stringify({ attachmentFolderPath: 'assets', useMarkdownLinks: false }),
    );
    expect(vaultBase(settings, 'claude', vault)).toEqual(['AI Chats', 'Claude']);
    expect(vaultLink('assets/chat/img.png', 'AI Chats/Claude/chat/chat.md', vault)).toBe(
      'assets/chat/img.png',
    );

    const plan = planConversationExport(chat, settings, {
      now: new Date('2026-08-15T00:00:00Z'),
      labels: TEST_LABELS,
      timeZone: 'UTC',
      vault,
    });
    expect(plan.files.map((f) => f.name)).toEqual(['orbit.png', 'notes.pdf.extracted.txt']);
    expect(plan.files[0]?.path).toContain('assets/');

    const moved = moveToFolder(plan, `${plan.folderPath} (2)`);
    expect(moved.markdownPath).toContain('(2).md');
    expect(moved.files[0]?.path).toContain('(2)/orbit.png');

    const jsonText = renderNote(
      chat,
      { ...settings, noteFormat: 'json' },
      {
        now: new Date('2026-08-15T00:00:00Z'),
        labels: TEST_LABELS,
        timeZone: 'UTC',
      },
      plan,
    );
    const parsed = JSON.parse(jsonText) as { conversation: { id: string } };
    expect(parsed.conversation.id).toBe('chat-42');

    const htmlText = renderNote(
      chat,
      { ...settings, noteFormat: 'html' },
      {
        now: new Date('2026-08-15T00:00:00Z'),
        labels: TEST_LABELS,
        timeZone: 'UTC',
      },
      plan,
    );
    expect(htmlText).toContain('<!doctype html>');
  });
});

describe('project-layout, report-doc, and outline', () => {
  it('plans and renders Claude projects and Gemini notebooks', () => {
    expect(projectKind('claude').dir).toBe('Projects');
    expect(projectKind('gemini').dir).toBe('Notebooks');
    expect(projectFolderName('Alpha', DEFAULT_SETTINGS, 'Untitled', 'gemini')).toBe(
      'Alpha (Gemini)',
    );

    const project: Project = {
      id: 'nb-1',
      platform: 'gemini',
      name: 'Physics Notebook',
      description: 'Notes on mechanics',
      instructions: 'Be concise',
      url: 'https://notebooklm.google.com/notebook/nb-1',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-02T00:00:00.000Z',
      knowledge: [
        {
          id: 'k1',
          name: 'paper.pdf',
          origin: 'project-knowledge',
          source: null,
          note: 'unavailable',
        },
      ],
      conversations: [],
    };
    const plan = planProjectExport(project, DEFAULT_SETTINGS, 'Untitled notebook');
    expect(plan.folderPath).toBe('Notebooks/Physics Notebook (Gemini)');
    expect(chatParents(plan)).toEqual(['Notebooks', 'Physics Notebook (Gemini)', 'chats']);

    const relocated = moveProject(plan, 'Notebooks/Physics Notebook (Gemini) (2)');
    expect(relocated.markdownPath).toBe(
      'Notebooks/Physics Notebook (Gemini) (2)/Physics Notebook (Gemini) (2).md',
    );

    const note: ProjectNote = {
      platform: 'gemini',
      id: 'nb-1',
      name: 'Physics Notebook',
      description: 'Notes on mechanics',
      instructions: '',
      url: project.url,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      knowledge: [{ name: 'paper.pdf', info: 'listed only' }],
      chats: [{ id: 'c1', title: 'Intro', url: 'https://gemini.google.com/app/c1' }],
    };
    const labels: ProjectLabels = {
      untitled: 'Untitled notebook',
      untitledChat: 'Untitled',
      description: 'Description',
      instructions: 'Instructions',
      knowledge: 'Sources',
      chats: 'Chats',
      noKnowledge: 'No sources.',
      noChats: 'No chats.',
      fileFailed: (r) => `failed: ${r}`,
      chatFailed: (r) => `chat failed: ${r}`,
      filesElsewhere: (n) => `Open ${n.id}`,
    };
    const md = renderProjectMarkdown(note, labels, new Date('2026-08-10T12:00:00Z'), 'UTC');
    expect(md).toContain('type: notebook');
    expect(md).toContain('Open nb-1');
    expect(md).toContain('- [Intro](https://gemini.google.com/app/c1)');
  });

  it('renders bulk reports and message outlines', () => {
    expect(reportPath(new Date('2026-08-10T14:05:00Z'), 'UTC')).toBe(
      '_reports/export-report-2026-08-10-1405.md',
    );

    const job: JobState = {
      id: 'job-1',
      platform: 'gemini',
      status: 'finished',
      settings: { ...DEFAULT_SETTINGS, writeReport: 'on-errors' },
      startedAt: '2026-08-10T14:00:00.000Z',
      finishedAt: '2026-08-10T14:05:00.000Z',
      tab: {},
      items: [
        {
          id: 'c1',
          title: 'Warn Chat',
          updatedAt: null,
          status: 'warning',
          path: 'Warn Chat/Warn Chat.md',
          incomplete: true,
          failedFiles: 3,
          failures: [{ name: 'pic.png', reason: 'network' }],
        },
        { id: 'c2', title: 'Skipped', updatedAt: null, status: 'skipped' },
      ],
    };
    expect(wantsReport(job)).toBe(true);

    const rLabels: ReportLabels = {
      title: (p) => `Export report: ${p}`,
      started: 'Started',
      finished: 'Finished',
      summary: (c) => `Total ${c.total}`,
      cancelled: 'Cancelled',
      stopped: (r) => `Stopped: ${r}`,
      errors: 'Errors',
      warnings: 'Warnings',
      failedFiles: (n) => `${n} files failed`,
      moreFiles: (n) => `${n} more`,
      skipped: 'Skipped',
      notReached: 'Not reached',
      saved: 'Saved',
      takeout: 'Use Takeout',
      incomplete: 'incomplete',
    };
    const report = renderReport(job, 'Gemini', rLabels, 'UTC');
    expect(report).toContain('> Use Takeout');
    expect(report).toContain('  - pic.png — network');
    expect(report).toContain('  - 2 more');

    const chatOutline = outline(sampleConversation());
    expect(chatOutline.messages[0]?.files).toEqual(['orbit.png']);
    expect(chatOutline.messages[1]?.preview).toBe('Here is a summary: [code] See NASA.');
    expect(vi.isFakeTimers()).toBe(false);
  });
});
