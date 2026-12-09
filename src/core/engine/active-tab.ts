/** Single-chat export, copy, and outline actions triggered against an open browser tab. */
import { renderLabels } from '../../background/labels';
import { selectMessages } from '../../model/conversation';
import { errorText } from '../../shared/error-text';
import { CodedError, errorCode, isUserOutcome, type ErrorCode } from '../../shared/errors';
import { t } from '../../shared/i18n';
import { log } from '../../shared/logger';
import {
  sendToTab,
  type ChatOutline,
  type CopyResult,
  type ExportResult,
  type PanelView,
} from '../../shared/messages';
import { detectPlatform } from '../../shared/platform';
import { effectiveSettings, loadSettings, type Settings } from '../../shared/settings';
import { exportConversation } from './chat-exporter';
import { planConversationExport, renderConversationExport } from './chat-layout';
import { registry } from './export-registry';
import { ensureContentScript } from './tab-bridge';
import { keepAwake, outline, setBadge } from './worker-ui';

export type Trigger = 'popup' | 'command';

const RESULT_BADGE_MS = 5_000;
const PROGRESS_THROTTLE_MS = 250;
const QUIET_BADGE_CODES = new Set<ErrorCode>([
  'save-cancelled',
  'save-dialog',
  'download-cancelled',
]);

const runningConversations = new Set<string>();

async function openConversationId(tabId: number): Promise<string> {
  const tab = await chrome.tabs.get(tabId);
  const platform = detectPlatform(tab.url);
  if (!platform) {
    throw new CodedError('unsupported-page', `Unsupported page: ${tab.url ?? ''}`);
  }
  await ensureContentScript(tabId, platform);
  const { id } = await sendToTab(tabId, 'conversation:current-id', {});
  if (!id) {
    throw new CodedError('not-a-chat', 'The tab is not a conversation page');
  }
  return id;
}

class PanelProgressQueue {
  private chain: Promise<void> | null = null;
  private lastSentAt = 0;

  constructor(private readonly tabId: number) {}

  enqueue(view: PanelView): void {
    const dispatch = () =>
      sendToTab(this.tabId, 'panel:show', view).then(
        () => undefined,
        () => undefined,
      );
    this.chain = this.chain ? this.chain.then(dispatch) : dispatch();
  }

  reportFile(done: number, total: number): void {
    const now = Date.now();
    if (done < total && now - this.lastSentAt < PROGRESS_THROTTLE_MS) return;
    this.lastSentAt = now;
    this.enqueue({ state: 'running', files: { done, total } });
  }

  flush(): Promise<void> {
    return this.chain ?? Promise.resolve();
  }
}

async function runExport(
  tabId: number,
  overrides: Partial<Settings>,
  messageIds?: string[],
): Promise<Extract<ExportResult, { ok: true }>> {
  const id = await openConversationId(tabId);
  if (runningConversations.has(id)) {
    throw new CodedError('busy', `Already exporting ${id}`);
  }

  runningConversations.add(id);
  const stopAwake = keepAwake();
  await setBadge('working', { tabId, clearAfterMs: RESULT_BADGE_MS });

  let progress: PanelProgressQueue | null = null;
  try {
    const settings = effectiveSettings({ ...(await loadSettings()), ...overrides });

    if (settings.showNotifications) {
      progress = new PanelProgressQueue(tabId);
      progress.enqueue({ state: 'running' });
    }

    let conversation = await sendToTab(tabId, 'conversation:get', {
      id,
      options: { artifactVersions: settings.artifactVersions },
    });
    if (messageIds) {
      conversation = selectMessages(conversation, messageIds);
    }

    const activeProgress = progress;
    const outcome = await exportConversation(conversation, settings, registry, undefined, {
      refreshLink: async (attachment) => {
        const reply = await sendToTab(tabId, 'conversation:file-link', {
          conversationId: conversation.id,
          attachmentId: attachment.id,
        });
        return reply.url;
      },
      ...(activeProgress
        ? { onFileDone: (done: number, total: number) => activeProgress.reportFile(done, total) }
        : {}),
    });

    const result: Extract<ExportResult, { ok: true }> = {
      ok: true,
      title: conversation.title,
      messageCount: conversation.messages.length,
      attachmentCount: outcome.savedFiles,
      failedAttachmentCount: outcome.failedFiles,
      location: outcome.location,
    };
    if (outcome.failures.length > 0) {
      result.failures = outcome.failures;
    }
    log.info('Exported', conversation.title);
    return result;
  } finally {
    stopAwake();
    runningConversations.delete(id);
    if (progress) await progress.flush();
  }
}

function showSystemNotification(result: ExportResult): void {
  let message: string;
  if (!result.ok) {
    message = result.message;
  } else if (result.failedAttachmentCount > 0) {
    message = t('notifyPartial', [
      String(result.messageCount),
      String(result.attachmentCount),
      String(result.failedAttachmentCount),
    ]);
  } else {
    message = t('notifyDone', [String(result.messageCount), String(result.attachmentCount)]);
  }

  void chrome.notifications
    .create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: t('extName'),
      message,
    })
    .catch(() => undefined);
}

/** Exports the conversation currently open in `tabId`, updating badge and panel/notification. */
export async function exportCurrent(
  tabId: number,
  trigger: Trigger,
  overrides: Partial<Settings> = {},
  messageIds?: string[],
): Promise<ExportResult> {
  let result: ExportResult;
  try {
    result = await runExport(tabId, overrides, messageIds);
  } catch (err) {
    const code = errorCode(err);
    if (isUserOutcome(code)) {
      log.info('Export failed', err);
    } else {
      log.error('Export failed', err);
    }
    result = { ok: false, code, message: errorText(err) };
  }

  if (!result.ok && result.code === 'busy') {
    return result;
  }

  if (!result.ok) {
    if (QUIET_BADGE_CODES.has(result.code)) {
      await setBadge(null, { tabId, clearAfterMs: RESULT_BADGE_MS });
    } else {
      await setBadge('failed', { tabId, clearAfterMs: RESULT_BADGE_MS });
    }
  } else if (result.failedAttachmentCount > 0) {
    await setBadge('partial', { tabId, clearAfterMs: RESULT_BADGE_MS });
  } else {
    await setBadge('done', { tabId, clearAfterMs: RESULT_BADGE_MS });
  }

  const latestSettings = await loadSettings();
  if (latestSettings.showNotifications) {
    try {
      await sendToTab(tabId, 'panel:show', { state: 'result', result });
    } catch {
      if (trigger === 'command') {
        showSystemNotification(result);
      }
    }
  }

  return result;
}

/** Renders the open conversation as plain Markdown without downloading attachments. */
export async function copyCurrent(tabId: number, messageIds?: string[]): Promise<CopyResult> {
  try {
    const id = await openConversationId(tabId);
    const settings: Settings = {
      ...(await loadSettings()),
      saveAttachments: false,
      obsidian: false,
    };
    let conversation = await sendToTab(tabId, 'conversation:get', {
      id,
      options: { artifactVersions: settings.artifactVersions },
    });
    if (messageIds) {
      conversation = selectMessages(conversation, messageIds);
    }
    const ctx = { now: new Date(), labels: renderLabels(conversation.platform) };
    const plan = planConversationExport(conversation, settings, ctx);
    const markdown = renderConversationExport(conversation, settings, ctx, plan);
    return {
      ok: true,
      title: conversation.title,
      messageCount: conversation.messages.length,
      markdown,
    };
  } catch (err) {
    const code = errorCode(err);
    if (isUserOutcome(code)) {
      log.info('Copy failed', err);
    } else {
      log.error('Copy failed', err);
    }
    return { ok: false, code, message: errorText(err) };
  }
}

/** Reads the open conversation and returns a message outline for selective export. */
export async function outlineCurrent(tabId: number): Promise<ChatOutline> {
  const id = await openConversationId(tabId);
  const settings = await loadSettings();
  const conversation = await sendToTab(tabId, 'conversation:get', {
    id,
    options: { artifactVersions: settings.artifactVersions },
  });
  return outline(conversation);
}
