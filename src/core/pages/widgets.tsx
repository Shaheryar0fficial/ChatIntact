/** Reusable UI widgets shared across the popup, export page, and messages page. */
import { useState } from 'preact/hooks';
import { errorText } from '../../shared/error-text';
import type { ErrorCode } from '../../shared/errors';
import { locationLabel } from '../../shared/location';
import {
  send,
  type ExportResult,
  type FileFailure,
  type SavedLocation,
} from '../../shared/messages';
import { requestPlatformAccess } from '../../shared/optional-hosts';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import type { Settings } from '../../shared/settings';
import { fmt, InlineAction, PathBadge, PushButton } from './ui-kit';

const QUIET_ERROR_LIST: readonly ErrorCode[] = [
  'save-cancelled',
  'save-dialog',
  'download-cancelled',
];

export function isQuietFailure(code: ErrorCode): boolean {
  return QUIET_ERROR_LIST.includes(code);
}

/** Prompt asking the user to grant optional site permissions for a locked platform. */
export function AccessRequest({ platform }: { platform: Platform }) {
  const [refused, setRefused] = useState(false);
  const siteName = PLATFORM_LABEL[platform];

  const askAccess = (): void => {
    void requestPlatformAccess(platform).then(
      (allowed) => setRefused(!allowed),
      () => setRefused(true),
    );
  };

  return (
    <section class="access">
      <p>{fmt('accessNeeded', siteName)}</p>
      <PushButton label={fmt('accessAllow')} variant="primary" onPress={askAccess} />
      {refused && <p class="error result">{fmt('accessDenied', siteName)}</p>}
    </section>
  );
}

/** Checkbox controlling `settings.saveAttachments`. */
export function FilesCheckbox({
  settings,
  update,
}: {
  settings: Settings;
  update: (patch: Partial<Settings>) => Promise<Settings> | void;
}) {
  const onToggle = (ev: Event): void => {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    void update({ saveAttachments: checked });
  };
  return (
    <label class="check zip">
      <input checked={settings.saveAttachments} type="checkbox" onChange={onToggle} />
      <span>{fmt('saveWithFiles')}</span>
    </label>
  );
}

/** Bulleted list of attachment failures, with an overflow summary item when truncated. */
export function FailedFiles({
  failures,
  total,
}: {
  failures: FileFailure[] | undefined;
  total?: number | undefined;
}) {
  if (!failures?.length) return null;
  const hiddenCount = (total ?? failures.length) - failures.length;
  const rows = failures.map((entry, idx) => (
    <li key={`${idx}:${entry.name}`}>
      <code>{entry.name}</code>
      {entry.reason ? ` — ${entry.reason}` : ''}
    </li>
  ));
  if (hiddenCount > 0) {
    rows.push(<li key="overflow">{fmt('failedFilesMore', hiddenCount)}</li>);
  }
  return <ul class="failures">{rows}</ul>;
}

/** Link or action button to open a saved note in Obsidian. */
export function OpenInObsidian({ location }: { location: SavedLocation }) {
  const [failure, setFailure] = useState<string | null>(null);

  if (location.kind === 'folder') {
    if (!location.obsidian) return null;
    return (
      <>
        <br />
        <a class="link" href={location.obsidian}>
          {fmt('openInObsidian')}
        </a>
      </>
    );
  }

  if (location.kind !== 'obsidian') return null;

  const openNote = (): void => {
    void send('background', 'obsidian:open', { path: location.path }).then(
      () => setFailure(null),
      (err) => setFailure(errorText(err)),
    );
  };

  return (
    <>
      <br />
      <InlineAction label={fmt('openInObsidian')} onPress={openNote} />
      {failure !== null && (
        <>
          {' '}
          <span class="error">{failure}</span>
        </>
      )}
    </>
  );
}

function summarizeExport(result: Extract<ExportResult, { ok: true }>): string {
  const { messageCount, attachmentCount, failedAttachmentCount } = result;
  return failedAttachmentCount > 0
    ? fmt('popupDonePartial', messageCount, attachmentCount, failedAttachmentCount)
    : fmt('popupDone', messageCount, attachmentCount);
}

/** Render the outcome of a single-chat or selected-messages export. */
export function ExportResultView({ result }: { result: ExportResult }) {
  if (!result.ok) {
    return (
      <p class={isQuietFailure(result.code) ? 'result muted' : 'result error'}>{result.message}</p>
    );
  }

  const partial = result.failedAttachmentCount > 0;
  return (
    <>
      <p class={partial ? 'result warn' : 'result ok'}>
        {`${summarizeExport(result)} ${locationLabel(result.location)}`}
        <br />
        <PathBadge path={result.location.path} />
        <OpenInObsidian location={result.location} />
      </p>
      <FailedFiles failures={result.failures} total={result.failedAttachmentCount} />
    </>
  );
}
