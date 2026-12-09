/** Floating split save button and options menu mounted inside a Shadow DOM on chat pages. */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import pageButtonCss from '../../content/page-button.css?inline';
import { send } from '../../shared/messages';
import {
  effectiveSettings,
  loadSettings,
  NOTE_EXTENSION,
  type Settings,
} from '../../shared/settings';
import { Mark } from '../../ui/logo';
import { watchDocumentEvent, watchStorageKeys } from './chrome-events';
import { showPanel } from './panel';
import { fmt } from './ui-kit';

const BUTTON_HOST_ID = 'chatintact-page-button';
const CHAT_CHECK_INTERVAL_MS = 1_000;

function SaveGlyph() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      viewBox="0 0 20 20"
    >
      <path
        d="M10 3.5v9.2m0 0-3.5-3.5m3.5 3.5 3.5-3.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path d="M4 15.5h12" stroke-linecap="round" />
    </svg>
  );
}

function OverflowGlyph() {
  return (
    <svg aria-hidden="true" fill="currentColor" viewBox="0 0 16 16">
      <circle cx="3.5" cy="8" r="1.4" />
      <circle cx="8" cy="8" r="1.4" />
      <circle cx="12.5" cy="8" r="1.4" />
    </svg>
  );
}

function formatExtSuffix(prefs: Settings, includeFiles: boolean): string {
  if (includeFiles && prefs.destination === 'downloads') return '.zip';
  const format = effectiveSettings(prefs).noteFormat;
  return `.${NOTE_EXTENSION[format]}`;
}

interface MenuEntry {
  key: string;
  label: string;
  badge?: string;
  onSelect: () => void;
}

function FloatingMenu({
  primaryEntries,
  secondaryEntries,
}: {
  primaryEntries: readonly MenuEntry[];
  secondaryEntries: readonly MenuEntry[];
}) {
  const renderEntry = (item: MenuEntry) => (
    <button key={item.key} role="menuitem" type="button" onClick={item.onSelect}>
      <span>{item.label}</span>
      {item.badge && <span class="ext">{item.badge}</span>}
    </button>
  );

  return (
    <div class="menu" role="menu">
      <div aria-hidden="true" class="menu-head">
        <Mark />
        <span>{fmt('extName')}</span>
      </div>
      {primaryEntries.map(renderEntry)}
      <div class="sep" role="separator" />
      {secondaryEntries.map(renderEntry)}
    </div>
  );
}

function FloatingButton({ isChat, hostEl }: { isChat: () => boolean; hostEl: HTMLElement }) {
  const [prefs, setPrefs] = useState<Settings | null>(null);
  const [inChat, setInChat] = useState<boolean>(() => isChat());
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    const syncPrefs = (): void => {
      void loadSettings().then(
        (loaded) => {
          if (active) setPrefs(loaded);
        },
        () => {},
      );
    };
    syncPrefs();
    const unwatch = watchStorageKeys('local', { settings: syncPrefs });
    const intervalId = setInterval(() => {
      if (active) setInChat(isChat());
    }, CHAT_CHECK_INTERVAL_MS);
    return () => {
      active = false;
      unwatch();
      clearInterval(intervalId);
    };
  }, [isChat]);

  useEffect(() => {
    if (!expanded) return;
    const stopKey = watchDocumentEvent('keydown', (ev) => {
      if (ev.key === 'Escape') setExpanded(false);
    });
    const stopPointer = watchDocumentEvent(
      'pointerdown',
      (ev) => {
        if (!ev.composedPath().includes(hostEl)) setExpanded(false);
      },
      true,
    );
    return () => {
      stopKey();
      stopPointer();
    };
  }, [expanded, hostEl]);

  if (!prefs?.showPageButton || !inChat) return null;

  const fireExport = (withFiles: boolean): void => {
    setExpanded(false);
    void send('background', 'export:this-tab', { withFiles }).catch(() => {});
  };

  const fireChoose = (): void => {
    setExpanded(false);
    void send('background', 'messages:open', {}).catch(() => {});
  };

  const fireCopy = async (): Promise<void> => {
    setExpanded(false);
    showPanel({ state: 'running', copying: true });
    try {
      const outcome = await send('background', 'copy:this-tab', {});
      showPanel(
        outcome.ok
          ? { state: 'copied', messageCount: outcome.messageCount }
          : { state: 'result', result: outcome },
      );
    } catch {
      // Swallowed when the extension context is invalidated.
    }
  };

  const primaryEntries: MenuEntry[] = [
    {
      key: 'files',
      label: fmt('pageMenuWithFiles'),
      badge: formatExtSuffix(prefs, true),
      onSelect: () => fireExport(true),
    },
    {
      key: 'text',
      label: fmt('pageMenuTextOnly'),
      badge: formatExtSuffix(prefs, false),
      onSelect: () => fireExport(false),
    },
  ];

  const secondaryEntries: MenuEntry[] = [
    { key: 'choose', label: fmt('pageMenuChoose'), onSelect: fireChoose },
    { key: 'copy', label: fmt('pageMenuCopy'), onSelect: () => void fireCopy() },
  ];

  const moreTitle = fmt('pageMoreOptions');
  const saveTitle = fmt('pageButtonTitle');

  return (
    <>
      {expanded && (
        <FloatingMenu primaryEntries={primaryEntries} secondaryEntries={secondaryEntries} />
      )}
      <button
        aria-expanded={expanded ? 'true' : 'false'}
        aria-haspopup="menu"
        aria-label={moreTitle}
        class="more"
        title={moreTitle}
        type="button"
        onClick={() => setExpanded((open) => !open)}
      >
        <OverflowGlyph />
      </button>
      <button
        aria-label={saveTitle}
        class="round"
        title={saveTitle}
        type="button"
        onClick={() => fireExport(true)}
        onContextMenu={(ev) => {
          ev.preventDefault();
          setExpanded((open) => !open);
        }}
      >
        <SaveGlyph />
      </button>
    </>
  );
}

/** Mount the floating save button into a Shadow DOM on the current chat page. */
export function mountPageButton(isChat: () => boolean): void {
  document.getElementById(BUTTON_HOST_ID)?.remove();
  const hostEl = document.createElement('div');
  hostEl.id = BUTTON_HOST_ID;
  const shadow = hostEl.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = pageButtonCss;
  const container = document.createElement('div');
  shadow.append(styleEl, container);
  document.documentElement.append(hostEl);
  render(<FloatingButton hostEl={hostEl} isChat={isChat} />, container);
}
