// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountPageButton } from '../../src/core/pages/page-button';
import { showPanel } from '../../src/core/pages/panel';
import { SearchPage } from '../../src/core/pages/search-view';
import { TakeoutPage } from '../../src/core/pages/takeout-view';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';

function installSimpleChrome(settings: Partial<Settings> = {}) {
  const sent: Array<{ target: string; type: string; payload: unknown }> = [];
  let storageHandler:
    ((changes: Record<string, chrome.storage.StorageChange>, area: string) => void) | null = null;
  let storedSettings: Settings = { ...DEFAULT_SETTINGS, ...settings };

  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    writable: true,
    value: {
      i18n: {
        getMessage: vi.fn((key: string, subs?: string | string[]) => {
          if (subs === undefined) return key;
          const list = Array.isArray(subs) ? subs : [subs];
          return `${key}(${list.join(',')})`;
        }),
      },
      runtime: {
        getURL: vi.fn((p: string) => `chrome-extension://ext/${p}`),
        sendMessage: vi.fn((env: { target: string; type: string; payload: unknown }) => {
          sent.push(env);
          if (env.type === 'copy:this-tab') {
            return Promise.resolve({
              ok: true,
              value: { ok: true, title: 'Chat', messageCount: 6, markdown: '# Chat' },
            });
          }
          return Promise.resolve({ ok: true, value: null });
        }),
      },
      storage: {
        local: {
          get: vi.fn(() => Promise.resolve({ settings: storedSettings })),
          set: vi.fn((patch: { settings: Settings }) => {
            const old = storedSettings;
            storedSettings = patch.settings;
            storageHandler?.({ settings: { oldValue: old, newValue: storedSettings } }, 'local');
            return Promise.resolve();
          }),
        },
        onChanged: {
          addListener: vi.fn(
            (fn: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void) => {
              storageHandler = fn;
            },
          ),
          removeListener: vi.fn(),
        },
      },
    },
  });

  return {
    sent,
    updateStored: (next: Partial<Settings>) => {
      const old = storedSettings;
      storedSettings = { ...storedSettings, ...next };
      storageHandler?.({ settings: { oldValue: old, newValue: storedSettings } }, 'local');
    },
  };
}

describe('Content overlays and local archive screens', () => {
  afterEach(() => {
    cleanup();
    document.getElementById('chatintact-page-button')?.remove();
    document.getElementById('chatintact-panel')?.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('mountPageButton renders split pill in shadow root, opens menu, closes on Escape, and sends actions', async () => {
    const { sent } = installSimpleChrome({ destination: 'downloads', noteFormat: 'markdown' });

    mountPageButton(() => true);
    const host = document.getElementById('chatintact-page-button');
    expect(host?.shadowRoot).toBeTruthy();

    await waitFor(() => {
      expect(host!.shadowRoot!.querySelector('button.round')).toBeTruthy();
    });

    // Left-click .round saves with files immediately
    fireEvent.click(host!.shadowRoot!.querySelector('button.round')!);
    expect(sent.at(-1)).toEqual({
      target: 'background',
      type: 'export:this-tab',
      payload: { withFiles: true },
    });

    // Click .more opens menu with .zip and .md badges
    fireEvent.click(host!.shadowRoot!.querySelector('button.more')!);
    const menuButtons = host!.shadowRoot!.querySelectorAll('.menu button');
    expect(menuButtons.length).toBe(4);
    expect(menuButtons[0]!.textContent).toBe('pageMenuWithFiles.zip');
    expect(menuButtons[1]!.textContent).toBe('pageMenuTextOnly.md');

    // Escape on document closes the menu
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await waitFor(() => {
      expect(host!.shadowRoot!.querySelector('.menu')).toBeNull();
    });

    // Right-click on .round toggles menu, clicking Copy drives the panel
    fireEvent.contextMenu(host!.shadowRoot!.querySelector('button.round')!);
    await waitFor(() => {
      expect(host!.shadowRoot!.querySelectorAll('.menu button').length).toBe(4);
    });
    fireEvent.click(host!.shadowRoot!.querySelectorAll('.menu button')[3]!);
    await waitFor(() => {
      const panelHost = document.getElementById('chatintact-panel');
      expect(panelHost?.shadowRoot?.textContent).toContain('panelCopied(6)');
    });
  });

  it('showPanel renders progress bar, folder error settings link, and hover-aware auto-close', () => {
    vi.useFakeTimers();
    const { sent } = installSimpleChrome();

    showPanel({ state: 'running', files: { done: 2, total: 4 } });
    let host = document.getElementById('chatintact-panel')!;
    expect(host.shadowRoot!.textContent).toContain('panelFiles(2,4)');
    const barFill = host.shadowRoot!.querySelector('.bar > span') as HTMLElement;
    expect(barFill.style.width).toBe('50%');

    // Running panel never auto-closes
    vi.advanceTimersByTime(30_000);
    expect(document.getElementById('chatintact-panel')).toBeTruthy();

    // Folder failure shows Settings button and waits 15s (not 6s)
    showPanel({
      state: 'result',
      result: { ok: false, code: 'folder-not-chosen', message: 'Pick a folder' },
    });
    host = document.getElementById('chatintact-panel')!;
    const settingsLink = host.shadowRoot!.querySelector('button.link')!;
    fireEvent.click(settingsLink);
    expect(sent.at(-1)).toEqual({ target: 'background', type: 'open:options', payload: {} });

    // Hovering cancels auto-close
    const panelEl = host.shadowRoot!.querySelector('.panel')!;
    fireEvent.mouseEnter(panelEl);
    vi.advanceTimersByTime(20_000);
    expect(document.getElementById('chatintact-panel')).toBeTruthy();

    // Mouse leave restarts 15s timer
    fireEvent.mouseLeave(panelEl);
    vi.advanceTimersByTime(14_000);
    expect(document.getElementById('chatintact-panel')).toBeTruthy();
    vi.advanceTimersByTime(2_000);
    expect(document.getElementById('chatintact-panel')).toBeNull();
  });

  it('SearchPage and TakeoutPage show unsupported-folder notice when File System Access is absent', async () => {
    installSimpleChrome();
    const origPicker = (globalThis as Record<string, unknown>).showDirectoryPicker;
    delete (globalThis as Record<string, unknown>).showDirectoryPicker;
    try {
      const searchView = render(<SearchPage />);
      await waitFor(() => {
        expect(screen.getByText('searchUnsupported')).toBeTruthy();
      });
      searchView.unmount();

      render(<TakeoutPage />);
      await waitFor(() => {
        expect(screen.getByText('searchUnsupported')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'takeoutCheck' }).hasAttribute('disabled')).toBe(
          true,
        );
      });
    } finally {
      if (origPicker !== undefined) {
        (globalThis as Record<string, unknown>).showDirectoryPicker = origPicker;
      }
    }
  });
});
