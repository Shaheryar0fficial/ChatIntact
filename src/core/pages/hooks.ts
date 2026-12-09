/** Shared hooks and browser actions used across extension pages. */
import { useCallback, useEffect, useState } from 'preact/hooks';
import { codeText, errorText } from '../../shared/error-text';
import type { ErrorCode } from '../../shared/errors';
import { JOB_KEY, type JobState } from '../../shared/job';
import { send, type JobStartItem } from '../../shared/messages';
import { hasPlatformAccess, optionalHosts } from '../../shared/optional-hosts';
import type { Platform } from '../../shared/platform';
import { loadSettings, saveSettings, type Settings } from '../../shared/settings';
import {
  canUseFolders,
  loadFolderHandle,
  requestFolderAccess,
  type FolderAccess,
} from '../../sinks/folder-handle';
import { watchPermissions, watchStorageKeys, watchWindowEvent } from './chrome-events';

export const EXPORT_COMMAND = 'export-current-chat';

const FOLDER_STATUS_TO_ERROR: Record<FolderAccess, ErrorCode | null> = {
  granted: null,
  'not-chosen': 'folder-not-chosen',
  prompt: 'folder-permission',
  denied: 'folder-permission',
};

/** Open Chrome's extension keyboard shortcut configuration page. */
export function openShortcutSettings(): Promise<chrome.tabs.Tab> {
  return chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
}

/** Open the bulk export page for an optional platform and tab. */
export function openExportPage(
  opts: { projects?: boolean; platform?: Platform | null } = {},
): Promise<chrome.tabs.Tab> {
  const pairs: [string, string][] = [];
  if (opts.platform && opts.platform !== 'claude') pairs.push(['platform', opts.platform]);
  if (opts.projects) pairs.push(['tab', 'projects']);
  const pageUrl = chrome.runtime.getURL('src/ui/export-page/index.html');
  const destination =
    pairs.length > 0 ? `${pageUrl}?${new URLSearchParams(pairs).toString()}` : pageUrl;
  return chrome.tabs.create({ url: destination });
}

/** Verify write access to the chosen folder from a user click; returns an ErrorCode or null. */
export async function ensureFolderAccess(): Promise<ErrorCode | null> {
  if (!canUseFolders()) return 'folder-unsupported';
  const accessState = await loadFolderHandle()
    .then((handle) => requestFolderAccess(handle))
    .catch((): FolderAccess => 'prompt');
  return FOLDER_STATUS_TO_ERROR[accessState];
}

/** Start a bulk export job, checking folder permission first when destination is `folder`. */
export async function startExportJob(
  settings: Settings,
  items: JobStartItem[],
  platform: Platform = 'claude',
  tabId?: number,
): Promise<string | null> {
  if (settings.destination === 'folder') {
    const folderProblem = await ensureFolderAccess();
    if (folderProblem !== null) return codeText(folderProblem);
  }
  const request = tabId === undefined ? { platform, items } : { platform, items, tabId };
  return send('background', 'job:start', request).then(
    () => null,
    (err) => errorText(err),
  );
}

/** Load and persist extension settings. State only updates once saving resolves. */
export function useSettings(): [Settings | null, (patch: Partial<Settings>) => Promise<Settings>] {
  const [state, setState] = useState<Settings | null>(null);

  useEffect(() => {
    let active = true;
    void loadSettings().then((record) => {
      if (active) setState(record);
    });
    return () => {
      active = false;
    };
  }, []);

  const applyPatch = useCallback(async (patch: Partial<Settings>): Promise<Settings> => {
    const persisted = await saveSettings(patch);
    setState(persisted);
    return persisted;
  }, []);

  return [state, applyPatch];
}

/** Track the bulk export job stored in `chrome.storage.session`. */
export function useJob(): JobState | null | undefined {
  const [currentJob, setCurrentJob] = useState<JobState | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void chrome.storage.session.get(JOB_KEY).then((stored) => {
      if (!active) return;
      const value = stored[JOB_KEY] as JobState | undefined;
      setCurrentJob(value ?? null);
    });
    const unwatch = watchStorageKeys('session', {
      [JOB_KEY]: (change) => {
        setCurrentJob((change.newValue as JobState | undefined) ?? null);
      },
    });
    return () => {
      active = false;
      unwatch();
    };
  }, []);

  return currentJob;
}

/** Read the keyboard shortcut bound to `export-current-chat`, refreshing on window focus. */
export function useShortcut(): string | undefined {
  const [binding, setBinding] = useState<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    const syncBinding = (): void => {
      void chrome.commands.getAll().then(
        (list) => {
          if (!active) return;
          const entry = list.find((item) => item.name === EXPORT_COMMAND);
          setBinding(entry?.shortcut ?? '');
        },
        () => {
          if (active) setBinding('');
        },
      );
    };
    syncBinding();
    const unwatchFocus = watchWindowEvent('focus', syncBinding);
    return () => {
      active = false;
      unwatchFocus();
    };
  }, []);

  return binding;
}

/** Track whether optional host permissions have been granted for `platform`. */
export function usePlatformAccess(platform: Platform | null | undefined): boolean | undefined {
  const [grant, setGrant] = useState<{ forPlatform: Platform; allowed: boolean } | null>(null);
  const gated = platform != null && optionalHosts(platform).length > 0;

  useEffect(() => {
    if (!platform || !gated) return;
    let active = true;
    const probe = (): void => {
      void hasPlatformAccess(platform).then(
        (allowed) => {
          if (active) setGrant({ forPlatform: platform, allowed });
        },
        () => {
          if (active) setGrant({ forPlatform: platform, allowed: false });
        },
      );
    };
    probe();
    const unwatch = watchPermissions(probe);
    return () => {
      active = false;
      unwatch();
    };
  }, [platform, gated]);

  if (!platform) return undefined;
  if (!gated) return true;
  return grant?.forPlatform === platform ? grant.allowed : undefined;
}
