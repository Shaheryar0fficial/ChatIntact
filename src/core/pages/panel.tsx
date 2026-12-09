/** In-page status and result overlay panel mounted in a Shadow DOM on chat sites. */
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import panelCss from '../../content/panel.css?inline';
import { t } from '../../shared/i18n';
import { locationLabel } from '../../shared/location';
import { send, type PanelView } from '../../shared/messages';
import { Mark } from '../../ui/logo';
import { FailedFiles, isQuietFailure } from './widgets';

const PANEL_HOST_ID = 'chatintact-panel';
const MOUNT_CLASS = 'ci-panel-mount';
const SHORT_CLOSE_MS = 6_000;
const ATTENTION_CLOSE_MS = 15_000;

function closeDelayFor(view: PanelView): number | null {
  if (view.state === 'running') return null;
  if (view.state === 'result') {
    const needsAttention = view.result.ok
      ? view.result.failedAttachmentCount > 0
      : view.result.code !== 'save-cancelled';
    return needsAttention ? ATTENTION_CLOSE_MS : SHORT_CLOSE_MS;
  }
  return SHORT_CLOSE_MS;
}

function PanelOverlay({ view, onClose }: { view: PanelView; onClose: () => void }) {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    const delay = closeDelayFor(view);
    if (delay === null || hovered) return;
    const timer = setTimeout(onClose, delay);
    return () => clearTimeout(timer);
  }, [view, hovered, onClose]);

  return (
    <div
      class="panel"
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <header>
        <Mark class="logo" />
        <h2>{t('extName')}</h2>
        <button type="button" class="close" aria-label={t('panelClose')} onClick={onClose}>
          ×
        </button>
      </header>

      {view.state === 'running' && (
        <p>
          <span class="spinner" aria-hidden="true" />
          {view.copying ? t('panelCopying') : t('popupSaving')}
          {view.files && (
            <>
              <span class="files">
                {t('panelFiles', [String(view.files.done), String(view.files.total)])}
              </span>
              <span class="bar" aria-hidden="true">
                <span
                  style={{
                    width: `${(100 * view.files.done) / Math.max(1, view.files.total)}%`,
                  }}
                />
              </span>
            </>
          )}
        </p>
      )}

      {view.state === 'copied' && <p class="ok">{t('panelCopied', String(view.messageCount))}</p>}

      {view.state === 'result' && !view.result.ok && (
        <>
          <p class={isQuietFailure(view.result.code) ? 'muted' : 'error'}>{view.result.message}</p>
          {view.result.code.startsWith('folder-') && (
            <p>
              <button
                type="button"
                class="link"
                onClick={() => void send('background', 'open:options', {}).catch(() => {})}
              >
                {t('openSettings')}
              </button>
            </p>
          )}
        </>
      )}

      {view.state === 'result' && view.result.ok && (
        <>
          <p class={view.result.failedAttachmentCount > 0 ? 'warn' : 'ok'}>
            {view.result.failedAttachmentCount > 0
              ? t('popupDonePartial', [
                  String(view.result.messageCount),
                  String(view.result.attachmentCount),
                  String(view.result.failedAttachmentCount),
                ])
              : t('popupDone', [
                  String(view.result.messageCount),
                  String(view.result.attachmentCount),
                ])}
          </p>
          <FailedFiles failures={view.result.failures} total={view.result.failedAttachmentCount} />
          <p>
            {locationLabel(view.result.location)}
            <br />
            <span class="path">{view.result.location.path}</span>
            {view.result.location.kind === 'folder' && view.result.location.obsidian ? (
              <>
                <br />
                <a class="link" href={view.result.location.obsidian}>
                  {t('openInObsidian')}
                </a>
              </>
            ) : view.result.location.kind === 'obsidian' ? (
              <>
                <br />
                <button
                  type="button"
                  class="link"
                  onClick={() => {
                    if (view.result.ok && view.result.location.kind === 'obsidian') {
                      void send('background', 'obsidian:open', {
                        path: view.result.location.path,
                      }).catch(() => {});
                    }
                  }}
                >
                  {t('openInObsidian')}
                </button>
              </>
            ) : null}
          </p>
        </>
      )}
    </div>
  );
}

/** Display or update the floating status/result panel on the current chat page. */
export function showPanel(view: PanelView): void {
  let host = document.getElementById(PANEL_HOST_ID);
  let mount = host?.shadowRoot?.querySelector<HTMLDivElement>(`.${MOUNT_CLASS}`) ?? null;

  if (!host || !mount) {
    host?.remove();
    host = document.createElement('div');
    host.id = PANEL_HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = panelCss;
    mount = document.createElement('div');
    mount.className = MOUNT_CLASS;
    shadow.append(style, mount);
    document.documentElement.append(host);
  }

  const activeHost = host;
  const activeMount = mount;
  const dismiss = (): void => {
    render(null, activeMount);
    activeHost.remove();
  };

  render(<PanelOverlay view={view} onClose={dismiss} />, activeMount);
}
