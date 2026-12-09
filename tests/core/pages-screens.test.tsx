// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportPage } from '../../src/core/pages/export-view';
import { MessagesPage } from '../../src/core/pages/messages-view';
import { OptionsPage } from '../../src/core/pages/options-view';
import { Popup } from '../../src/core/pages/popup-view';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

interface MockChromeState {
  local: Record<string, unknown>;
  session: Record<string, unknown>;
  tabs: chrome.tabs.Tab[];
  commands: chrome.commands.Command[];
  permissions: Set<string>;
  createdTabs: string[];
  optionsOpened: number;
  sent: Array<{ target: string; type: string; payload: unknown }>;
  tabSent: Array<{ tabId: number; type: string; payload: unknown }>;
  storageListeners: Array<
    (changes: Record<string, chrome.storage.StorageChange>, area: string) => void
  >;
  permListeners: Array<() => void>;
  messageListeners: Array<
    (
      msg: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (r: unknown) => void,
    ) => boolean | void
  >;
  onMessage?: (target: string, type: string, payload: unknown) => unknown;
  onTabMessage?: (tabId: number, type: string, payload: unknown) => unknown;
}

function setupMockChrome(overrides: Partial<MockChromeState> = {}): MockChromeState {
  const state: MockChromeState = {
    local: { settings: { ...DEFAULT_SETTINGS } },
    session: {},
    tabs: [],
    commands: [{ name: 'export-current-chat', shortcut: 'Alt+Shift+E' }],
    permissions: new Set<string>(),
    createdTabs: [],
    optionsOpened: 0,
    sent: [],
    tabSent: [],
    storageListeners: [],
    permListeners: [],
    messageListeners: [],
    ...overrides,
  };

  const makeArea = (areaName: 'local' | 'session') => ({
    get: vi.fn((key?: string | string[] | null) => {
      const store = state[areaName];
      if (!key) return Promise.resolve({ ...store });
      const keys = Array.isArray(key) ? key : [key];
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        if (k in store) out[k] = store[k];
      }
      return Promise.resolve(out);
    }),
    set: vi.fn((items: Record<string, unknown>) => {
      const store = state[areaName];
      const changes: Record<string, chrome.storage.StorageChange> = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: store[k], newValue: v };
        store[k] = v;
      }
      for (const fn of state.storageListeners) fn(changes, areaName);
      return Promise.resolve();
    }),
    remove: vi.fn((keys: string | string[]) => {
      const store = state[areaName];
      const list = Array.isArray(keys) ? keys : [keys];
      const changes: Record<string, chrome.storage.StorageChange> = {};
      for (const k of list) {
        changes[k] = { oldValue: store[k] };
        delete store[k];
      }
      for (const fn of state.storageListeners) fn(changes, areaName);
      return Promise.resolve();
    }),
  });

  const chromeMock = {
    i18n: {
      getMessage: vi.fn((key: string, subs?: string | string[]) => {
        if (subs === undefined) return key;
        const list = Array.isArray(subs) ? subs : [subs];
        return `${key}(${list.join(',')})`;
      }),
    },
    runtime: {
      getURL: vi.fn((path: string) => `chrome-extension://ext/${path}`),
      openOptionsPage: vi.fn(() => {
        state.optionsOpened += 1;
        return Promise.resolve();
      }),
      sendMessage: vi.fn(async (env: { target: string; type: string; payload: unknown }) => {
        state.sent.push(env);
        if (state.onMessage) {
          const val = await state.onMessage(env.target, env.type, env.payload);
          return { ok: true, value: val };
        }
        return { ok: true, value: null };
      }),
      onMessage: {
        addListener: vi.fn((fn: MockChromeState['messageListeners'][number]) => {
          state.messageListeners.push(fn);
        }),
        removeListener: vi.fn((fn: MockChromeState['messageListeners'][number]) => {
          state.messageListeners = state.messageListeners.filter((f) => f !== fn);
        }),
      },
    },
    tabs: {
      query: vi.fn(() => Promise.resolve(state.tabs)),
      create: vi.fn(({ url }: { url: string }) => {
        state.createdTabs.push(url);
        return Promise.resolve({ id: 99, url });
      }),
      sendMessage: vi.fn(
        async (tabId: number, env: { target: string; type: string; payload: unknown }) => {
          state.tabSent.push({ tabId, type: env.type, payload: env.payload });
          if (state.onTabMessage) {
            const val = await state.onTabMessage(tabId, env.type, env.payload);
            return { ok: true, value: val };
          }
          return { ok: true, value: null };
        },
      ),
    },
    commands: {
      getAll: vi.fn(() => Promise.resolve(state.commands)),
    },
    permissions: {
      contains: vi.fn(({ origins }: { origins?: string[] }) =>
        Promise.resolve((origins ?? []).every((o) => state.permissions.has(o))),
      ),
      request: vi.fn(({ origins }: { origins?: string[] }) => {
        for (const o of origins ?? []) state.permissions.add(o);
        for (const fn of state.permListeners) fn();
        return Promise.resolve(true);
      }),
      onAdded: {
        addListener: vi.fn((fn: () => void) => state.permListeners.push(fn)),
        removeListener: vi.fn((fn: () => void) => {
          state.permListeners = state.permListeners.filter((f) => f !== fn);
        }),
      },
      onRemoved: {
        addListener: vi.fn((fn: () => void) => state.permListeners.push(fn)),
        removeListener: vi.fn((fn: () => void) => {
          state.permListeners = state.permListeners.filter((f) => f !== fn);
        }),
      },
    },
    storage: {
      local: makeArea('local'),
      session: makeArea('session'),
      onChanged: {
        addListener: vi.fn((fn: MockChromeState['storageListeners'][number]) => {
          state.storageListeners.push(fn);
        }),
        removeListener: vi.fn((fn: MockChromeState['storageListeners'][number]) => {
          state.storageListeners = state.storageListeners.filter((f) => f !== fn);
        }),
      },
    },
  };

  Object.defineProperty(globalThis, 'chrome', {
    value: chromeMock,
    configurable: true,
    writable: true,
  });
  return state;
}

describe('Page components', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/src/ui/export-page/index.html');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Popup locks DeepSeek until access is granted and copies a Claude chat', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const mock = setupMockChrome({
      tabs: [
        {
          id: 7,
          url: 'https://chat.deepseek.com/a/chat/s/00000000-0000-4000-8000-000000000001',
        } as chrome.tabs.Tab,
      ],
      onMessage: (_target, type) => {
        if (type === 'export:copy') {
          return { ok: true, title: 'Demo', messageCount: 4, markdown: '# Demo\nHello' };
        }
        return null;
      },
    });

    render(<Popup />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'accessAllow' })).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'popupSaveChat' }).hasAttribute('disabled')).toBe(
      true,
    );

    fireEvent.click(screen.getByRole('button', { name: 'accessAllow' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'popupCopyChat' }).hasAttribute('disabled')).toBe(
        false,
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'popupCopyChat' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('# Demo\nHello');
      expect(screen.getByText('popupCopied(4)')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'openSettings' }));
    expect(mock.optionsOpened).toBe(1);
    expect(screen.getByText('popupShortcut(Alt+Shift+E)')).toBeTruthy();
  });

  it('OptionsPage saves changes, checks Obsidian connection, and clears registry on confirm', async () => {
    let regCount = 5;
    const mock = setupMockChrome({
      onMessage: (_target, type) => {
        if (type === 'registry:count') return { count: regCount };
        if (type === 'registry:clear') {
          regCount = 0;
          return null;
        }
        if (type === 'obsidian:check') return { config: true };
        return null;
      },
    });
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );

    render(<OptionsPage />);
    await waitFor(() => {
      expect(screen.getByText('optionsRegistryCount(5)')).toBeTruthy();
    });

    // Switch destination to Obsidian REST and test connection
    fireEvent.click(screen.getByRole('radio', { name: /optionsDestinationObsidian/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'optionsObsidianCheck' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'optionsObsidianCheck' }));
    await waitFor(() => {
      expect(screen.getByText('optionsObsidianOkConfig')).toBeTruthy();
    });
    // Attachment folder field hides when Obsidian returns config: true
    expect(screen.queryByPlaceholderText('Attachments')).toBeNull();

    // Clear registry
    fireEvent.click(screen.getByRole('button', { name: 'optionsRegistryClear' }));
    await waitFor(() => {
      expect(screen.getByText('optionsRegistryCount(0)')).toBeTruthy();
    });
    expect(mock.sent.some((m) => m.type === 'registry:clear')).toBe(true);
  });

  it('MessagesPage supports quick chips, Shift-click range selection, and exporting in chat order', async () => {
    window.history.replaceState(null, '', '/src/ui/messages/index.html?tab=42');
    const mock = setupMockChrome({
      onMessage: (_target, type) => {
        if (type === 'messages:list') {
          return {
            title: 'Sprint Review',
            platform: 'grok',
            messages: [
              { id: 'm1', role: 'user', createdAt: null, preview: 'First question', files: [] },
              {
                id: 'm2',
                role: 'assistant',
                createdAt: null,
                preview: 'First reply',
                files: ['a.txt'],
              },
              { id: 'm3', role: 'user', createdAt: null, preview: '', files: [] },
              { id: 'm4', role: 'assistant', createdAt: null, preview: 'Final reply', files: [] },
            ],
          };
        }
        if (type === 'messages:export') {
          return {
            ok: true,
            title: 'Sprint Review',
            messageCount: 3,
            attachmentCount: 1,
            failedAttachmentCount: 0,
            location: { kind: 'downloads', path: 'AI Chats/Sprint Review.zip' },
          };
        }
        return null;
      },
    });

    const { container } = render(<MessagesPage />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sprint Review' })).toBeTruthy();
    });

    const rows = container.querySelectorAll('ul.messages li');
    expect(rows.length).toBe(4);
    expect(screen.getByText('messagesNoText')).toBeTruthy();

    // Click row 3 (index 3), then Shift-click row 1 (index 1) -> selects indices 1, 2, 3
    fireEvent.click(rows[3]!);
    fireEvent.click(rows[1]!, { shiftKey: true });
    expect(screen.getByText('messagesCount(3,4)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'messagesSave(3)' }));
    await waitFor(() => {
      expect(screen.getByText('AI Chats/Sprint Review.zip')).toBeTruthy();
    });
    const exportCall = mock.sent.find((m) => m.type === 'messages:export');
    expect(exportCall?.payload).toEqual({ tabId: 42, ids: ['m2', 'm3', 'm4'], withFiles: true });

    // Quick pick "Only mine" selects user messages only (m1, m3)
    fireEvent.click(screen.getByRole('button', { name: 'messagesMine' }));
    expect(screen.getByText('messagesCount(2,4)')).toBeTruthy();
  });

  it('ExportPage switches platforms, updates history URL, and tracks indeterminate selection', async () => {
    window.history.replaceState(null, '', '/src/ui/export-page/index.html');
    setupMockChrome({
      onMessage: (_target, type) => {
        if (type === 'platform:tab') return { tabId: 12, opened: false };
        if (type === 'registry:chats') return [];
        return null;
      },
      onTabMessage: (_tabId, type) => {
        if (type === 'conversations:list') {
          return {
            conversations: [
              {
                id: 'c1',
                platform: 'claude',
                title: 'Alpha Notes',
                url: 'https://claude.ai/chat/c1',
                createdAt: '2026-04-01T10:00:00.000Z',
                updatedAt: '2026-04-02T10:00:00.000Z',
                project: 'Work',
              },
              {
                id: 'c2',
                platform: 'claude',
                title: 'Beta Notes',
                url: 'https://claude.ai/chat/c2',
                createdAt: '2026-04-03T10:00:00.000Z',
                updatedAt: '2026-04-04T10:00:00.000Z',
              },
            ],
          };
        }
        return null;
      },
    });

    const { container } = render(<ExportPage />);
    await waitFor(() => {
      expect(container.querySelectorAll('tbody tr').length).toBe(2);
    });

    // Tick one of two rows -> select-all becomes indeterminate
    const firstRowBox = screen.getByRole('checkbox', { name: 'Alpha Notes' });
    fireEvent.click(firstRowBox);
    const selectAll = screen.getByRole<HTMLInputElement>('checkbox', { name: 'exportSelectAll' });
    expect(selectAll.indeterminate).toBe(true);

    // Switch to DeepSeek -> Projects tab disappears and URL has ?platform=deepseek
    fireEvent.click(screen.getByRole('tab', { name: 'DeepSeek' }));
    expect(window.location.search).toBe('?platform=deepseek');
    expect(screen.queryByRole('tab', { name: 'exportTabProjects' })).toBeNull();
  });
});
