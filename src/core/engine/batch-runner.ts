/** Resumable bulk export queue with prefetching, 500 MiB ZIP part splitting, and recovery. */
import { reportLabels } from '../../background/labels';
import type { Conversation } from '../../model/conversation';
import { errorText } from '../../shared/error-text';
import { CodedError, errorCode, type ErrorCode } from '../../shared/errors';
import { t } from '../../shared/i18n';
import {
  isJobActive,
  itemKey,
  JOB_KEY,
  jobCounts,
  type JobItem,
  type JobState,
} from '../../shared/job';
import { refreshListed } from '../../shared/list-cache';
import { log } from '../../shared/logger';
import { sendToTab, type JobStartItem, type SavedLocation } from '../../shared/messages';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { refreshFound } from '../../shared/search-cache';
import {
  effectiveSettings,
  exportRootFolder,
  exportsAsZip,
  loadSettings,
  type Settings,
} from '../../shared/settings';
import { DownloadsSink } from '../../sinks/downloads-sink';
import { ObsidianRestSink } from '../../sinks/obsidian-rest-sink';
import { FolderSink, ZipArchive } from '../../sinks/offscreen-sinks';
import { sanitizeRelativeDir } from '../../util/filename';
import { bulkArchiveName, exportConversation, zipTarget } from './chat-exporter';
import type { WritableSink } from './chat-writer';
import { downloadAndWait } from './chrome-downloads';
import { registry } from './export-registry';
import { createBlobUrl, offscreenFiles, revokeBlobUrl } from './offscreen-bridge';
import { projectFolderName } from './project-layout';
import {
  exportProject,
  projectChatOptions,
  projectLabels,
  recordProjectChat,
  writePendingProjectNotes,
} from './project-runner';
import { renderReport, reportPath, wantsReport } from './report-doc';
import { WorkerTab } from './tab-bridge';
import { obsidianRest } from './vault-config';
import { keepAwake, setBadge } from './worker-ui';

export const PART_LIMIT_BYTES = 500 * 1024 * 1024;

const MAX_RECOVERIES = 3;
const JOB_BADGE_MS = 8_000;

const STOP_CODES = new Set<ErrorCode>([
  'archive-lost',
  'not-signed-in',
  'platform-access',
  'obsidian-offline',
  'obsidian-key',
  'rate-limited',
  'save-dialog',
  'download-cancelled',
  'save-cancelled',
  'folder-not-chosen',
  'folder-permission',
  'folder-missing',
  'folder-unsupported',
]);

interface PrefetchHandle {
  id: string;
  promise: Promise<Conversation>;
}

interface ActiveRun {
  job: JobState;
  archive: ZipArchive | undefined;
  workerTab: WorkerTab;
  prefetch: PrefetchHandle | null;
}

let activeRun: ActiveRun | null = null;

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

export function partName(name: string, part: number): string {
  const stem = name.replace(/(?: \(part \d+\))?\.zip$/i, '');
  return `${stem} (part ${part}).zip`;
}

export async function loadJob(): Promise<JobState | null> {
  const stored = await chrome.storage.session.get(JOB_KEY);
  return (stored[JOB_KEY] as JobState | undefined) ?? null;
}

async function saveJob(job: JobState): Promise<void> {
  await chrome.storage.session.set({ [JOB_KEY]: job });
}

export function requeueLostPart(
  job: JobState,
  currentItem: JobItem | null,
  archive: ZipArchive,
): void {
  const lostKeys = new Set<string>(Object.keys(job.archiveMembers ?? {}));
  if (currentItem) {
    lostKeys.add(itemKey(currentItem));
  }

  for (const folders of Object.values(job.archiveMembers ?? {})) {
    archive.release(folders);
  }
  archive.release(archive.takeReserved());

  const lostProjectIds = new Set<string>();
  for (const entry of job.items) {
    if (entry.kind === 'project' && lostKeys.has(itemKey(entry))) {
      lostProjectIds.add(entry.id);
    }
  }

  if (lostProjectIds.size > 0) {
    job.items = job.items.filter(
      (entry) => !entry.projectId || !lostProjectIds.has(entry.projectId),
    );
    if (job.projects) {
      for (const projectId of lostProjectIds) {
        delete job.projects[projectId];
      }
    }
  }

  for (const entry of job.items) {
    if (!lostKeys.has(itemKey(entry))) continue;
    entry.status = 'pending';
    delete entry.message;
    delete entry.path;
    delete entry.savedFiles;
    delete entry.failedFiles;
    delete entry.failures;
    delete entry.incomplete;

    if (entry.projectId && job.projects?.[entry.projectId]) {
      job.projects[entry.projectId]!.written = false;
    }
  }

  job.archiveMembers = {};
  archive.reset();
}

function makeReportSink(settings: Settings, root: string[]): WritableSink {
  if (settings.destination === 'folder') {
    return new FolderSink(offscreenFiles, true);
  }
  if (settings.destination === 'obsidian') {
    return new ObsidianRestSink(obsidianRest(settings));
  }
  return new DownloadsSink(
    {
      download: downloadAndWait,
      createBlobUrl,
      revokeBlobUrl,
    },
    { root, conflictAction: 'uniquify' },
  );
}

function sendCompletionNotification(job: JobState): void {
  if (!job.settings.showNotifications) return;

  const counts = jobCounts(job);
  const message =
    job.status === 'stopped' && job.stopReason
      ? t('jobNotifyStopped', job.stopReason.message)
      : t('jobNotifyDone', [
          String(counts.done + counts.warning),
          String(counts.warning),
          String(counts.error),
          String(counts.skipped),
        ]);

  void chrome.notifications
    .create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: t('extName'),
      message,
    })
    .catch(() => undefined);
}

function nextPendingItem(job: JobState): JobItem | undefined {
  return job.items.find((entry) => entry.status === 'pending' || entry.status === 'running');
}

function scheduleReadAhead(run: ActiveRun): void {
  const { job, workerTab } = run;
  if (activeRun !== run || job.status !== 'running') return;

  const next = job.items.find((entry) => entry.status === 'pending');
  if (!next || next.kind === 'project') return;

  const delay = job.settings.delayBetweenChatsMs;
  const nextOptions = projectChatOptions(job, next);
  const nextRecordId = nextOptions?.recordId ?? next.id;

  const startFetch = async (): Promise<Conversation> => {
    if (delay > 0) await pause(delay);
    if (activeRun !== run || job.status !== 'running') {
      throw new Error('The job ended');
    }
    const tabId = await workerTab.get();
    return sendToTab(tabId, 'conversation:get', {
      id: next.id,
      options: { artifactVersions: job.settings.artifactVersions },
    });
  };

  const launch = () => {
    const promise = startFetch();
    // Prevent unhandled rejection if the read-ahead is discarded unused.
    void promise.catch(() => undefined);
    run.prefetch = { id: next.id, promise };
  };

  if (job.settings.skipUnchanged && next.updatedAt) {
    void registry.isUnchanged(job.platform, nextRecordId, next.updatedAt).then(
      (unchanged) => {
        if (!unchanged && activeRun === run && job.status === 'running' && !run.prefetch) {
          launch();
        }
      },
      () => undefined,
    );
    return;
  }

  launch();
}

async function processProjectItem(
  run: ActiveRun,
  item: JobItem,
): Promise<SavedLocation | undefined> {
  const { job, archive, workerTab } = run;
  try {
    const tabId = await workerTab.get();
    const project = await sendToTab(tabId, 'project:get', { id: item.id });
    return await exportProject(job, item, project, archive);
  } catch (err) {
    item.status = 'error';
    item.message = errorText(err);
    log.error('Project failed', item.id, err);
    if (STOP_CODES.has(errorCode(err))) throw err;
    return undefined;
  }
}

async function processChatItem(run: ActiveRun, item: JobItem): Promise<SavedLocation | undefined> {
  const { job, archive, workerTab } = run;
  const prefetched = run.prefetch;
  run.prefetch = null;

  try {
    const options = projectChatOptions(job, item);
    const recordId = options?.recordId ?? item.id;

    if (
      job.settings.skipUnchanged &&
      (await registry.isUnchanged(job.platform, recordId, item.updatedAt))
    ) {
      item.status = 'skipped';
      return undefined;
    }

    let conversation: Conversation;
    if (prefetched && prefetched.id === item.id) {
      conversation = await prefetched.promise;
    } else {
      const tabId = await workerTab.get();
      conversation = await sendToTab(tabId, 'conversation:get', {
        id: item.id,
        options: { artifactVersions: job.settings.artifactVersions },
      });
    }

    scheduleReadAhead(run);

    const outcome = await exportConversation(conversation, job.settings, registry, archive, {
      ...options,
      listUpdatedAt: item.updatedAt,
      refreshLink: async (attachment) => {
        const tabId = await workerTab.get();
        const reply = await sendToTab(tabId, 'conversation:file-link', {
          conversationId: conversation.id,
          attachmentId: attachment.id,
        });
        return reply.url;
      },
    });

    item.title = conversation.title || item.title;
    await refreshFound(job.platform, item.id, {
      title: conversation.title,
      updatedAt: conversation.updatedAt,
    }).catch(() => undefined);
    await refreshListed(job.platform, item.id, { title: conversation.title }).catch(
      () => undefined,
    );

    item.status = outcome.failedFiles > 0 || conversation.incomplete ? 'warning' : 'done';
    if (conversation.incomplete) {
      item.incomplete = true;
    } else {
      delete item.incomplete;
    }
    item.savedFiles = outcome.savedFiles;
    item.failedFiles = outcome.failedFiles;
    if (outcome.failures.length > 0) {
      item.failures = outcome.failures;
    } else {
      delete item.failures;
    }
    item.path = outcome.markdownPath;

    return outcome.location;
  } catch (err) {
    const code = errorCode(err);
    if (code === 'chat-not-found') {
      await refreshFound(job.platform, item.id, 'gone').catch(() => undefined);
      await refreshListed(job.platform, item.id, 'gone').catch(() => undefined);
    }
    item.status = 'error';
    item.message = errorText(err);
    log.error('Conversation failed', item.id, err);
    if (STOP_CODES.has(code)) throw err;
    return undefined;
  } finally {
    await recordProjectChat(job, item, archive);
  }
}

async function finalizeJob(
  run: ActiveRun,
  lastLocation: SavedLocation | undefined,
  projectLocation: SavedLocation | undefined,
): Promise<boolean> {
  const { job, archive, workerTab } = run;
  const wasRunning = job.status === 'running';
  if (job.status === 'running') {
    job.status = 'finished';
  } else if (job.status === 'cancelling') {
    job.status = 'cancelled';
  }

  const finishedAt = new Date();
  job.finishedAt = finishedAt.toISOString();

  const counts = jobCounts(job);
  const topLevel = job.items.filter((entry) => !entry.projectId);
  const singleProject = topLevel.length === 1 && topLevel[0]?.kind === 'project';
  const root = sanitizeRelativeDir(exportRootFolder(job.settings));

  try {
    await writePendingProjectNotes(job, archive);

    if (wantsReport(job)) {
      const path = reportPath(finishedAt);
      const text = renderReport(job, PLATFORM_LABEL[job.platform], reportLabels());
      if (archive) {
        if (archive.isOpen) {
          await archive.add(path, { kind: 'text', text, mime: 'text/markdown' });
        }
      } else {
        const sink = makeReportSink(job.settings, root);
        await sink.writeText(path, text);
      }
      job.reportPath = path;
    }

    if (archive?.isOpen) {
      if (counts.done + counts.warning > 0 || job.reportPath) {
        job.location = await archive.close();
      } else {
        await archive.discard();
      }
      delete job.archive;
    }

    if (!archive) {
      if (singleProject && projectLocation) {
        job.location = projectLocation;
      } else if (lastLocation) {
        const rootPath = root.join('/');
        if (lastLocation.kind === 'folder') {
          job.location = { kind: 'folder', folder: lastLocation.folder, path: rootPath };
        } else {
          job.location = { kind: 'downloads', path: rootPath };
        }
      }
    }
  } catch (err) {
    if (
      archive &&
      wasRunning &&
      errorCode(err) === 'archive-lost' &&
      (job.recoveries ?? 0) < MAX_RECOVERIES
    ) {
      log.warn('Archive lost while finishing, redoing last part', err);
      job.recoveries = (job.recoveries ?? 0) + 1;
      requeueLostPart(job, null, archive);
      job.archive = archive.snapshot();
      job.status = 'running';
      delete job.finishedAt;
      delete job.reportPath;
      await saveJob(job);
      return true;
    }

    log.error('Could not finish the bulk export', err);
    await archive?.discard().catch(() => undefined);
    job.status = 'stopped';
    job.stopReason = { code: errorCode(err), message: errorText(err) };
  }

  await saveJob(job);
  await workerTab.release();

  const finalCounts = jobCounts(job);
  if (job.status === 'stopped') {
    await setBadge('failed', { clearAfterMs: JOB_BADGE_MS });
  } else if (finalCounts.error > 0 || finalCounts.warning > 0) {
    await setBadge('partial', { clearAfterMs: JOB_BADGE_MS });
  } else {
    await setBadge('done', { clearAfterMs: JOB_BADGE_MS });
  }

  sendCompletionNotification(job);
  return false;
}

async function runJob(job: JobState): Promise<void> {
  const stopAwake = keepAwake();
  const root = sanitizeRelativeDir(exportRootFolder(job.settings));
  const useArchive = exportsAsZip(job.settings, { bulk: true, hasFiles: true });
  const archiveName =
    job.archiveName ?? bulkArchiveName(PLATFORM_LABEL[job.platform], new Date(job.startedAt));
  const archive = useArchive
    ? new ZipArchive(offscreenFiles, zipTarget(job.settings, root), archiveName, job.archive)
    : undefined;
  const workerTab = new WorkerTab(job.platform, job.tab);

  const run: ActiveRun = { job, archive, workerTab, prefetch: null };
  activeRun = run;
  await setBadge('working', { clearAfterMs: JOB_BADGE_MS });

  let lastLocation: SavedLocation | undefined;
  let projectLocation: SavedLocation | undefined;

  try {
    let keepGoing = true;
    while (keepGoing) {
      while (job.status === 'running') {
        const item = nextPendingItem(job);
        if (!item) break;

        item.status = 'running';
        await saveJob(job);

        let loc: SavedLocation | undefined;
        try {
          loc =
            item.kind === 'project'
              ? await processProjectItem(run, item)
              : await processChatItem(run, item);
        } catch (err) {
          if (
            archive &&
            errorCode(err) === 'archive-lost' &&
            (job.recoveries ?? 0) < MAX_RECOVERIES
          ) {
            log.warn('Archive lost, redoing current part', err);
            job.recoveries = (job.recoveries ?? 0) + 1;
            requeueLostPart(job, item, archive);
            job.archive = archive.snapshot();
            await saveJob(job);
            continue;
          }
          job.status = 'stopped';
          job.stopReason = { code: errorCode(err), message: errorText(err) };
          log.error('Bulk export stopped', err);
          break;
        }

        if (loc) {
          lastLocation = loc;
          if (item.kind === 'project') {
            projectLocation = loc;
          }
        }

        const wasSkipped = ((entry: JobItem) => entry.status === 'skipped')(item);

        if (archive) {
          const reserved = archive.takeReserved();
          if (!wasSkipped) {
            job.archiveMembers ??= {};
            job.archiveMembers[itemKey(item)] = reserved;
          }

          if (archive.isOpen && archive.size >= PART_LIMIT_BYTES && nextPendingItem(job)) {
            try {
              const partLoc = await archive.close();
              job.parts ??= [];
              job.parts.push(partLoc);
              job.archiveMembers = {};
              const nextPartName = partName(archive.name, job.parts.length + 1);
              archive.name = nextPartName;
              job.archiveName = nextPartName;
            } catch (closeErr) {
              if (
                errorCode(closeErr) === 'archive-lost' &&
                (job.recoveries ?? 0) < MAX_RECOVERIES
              ) {
                log.warn('Archive lost while closing part', closeErr);
                job.recoveries = (job.recoveries ?? 0) + 1;
                requeueLostPart(job, null, archive);
                job.archive = archive.snapshot();
                await saveJob(job);
                continue;
              }
              job.status = 'stopped';
              job.stopReason = { code: errorCode(closeErr), message: errorText(closeErr) };
              log.error('Bulk export stopped', closeErr);
              break;
            }
          }

          job.archive = archive.snapshot();
        }

        await saveJob(job);

        const upcoming = nextPendingItem(job);
        if (
          job.status === 'running' &&
          !wasSkipped &&
          upcoming &&
          run.prefetch?.id !== upcoming.id &&
          job.settings.delayBetweenChatsMs > 0
        ) {
          await pause(job.settings.delayBetweenChatsMs);
        }
      }

      keepGoing = await finalizeJob(run, lastLocation, projectLocation);
    }
  } finally {
    stopAwake();
    if (activeRun === run) {
      activeRun = null;
    }
  }
}

export async function startJob(
  platform: Platform,
  items: JobStartItem[],
  tabId?: number,
): Promise<void> {
  if (isJobActive(activeRun?.job) || isJobActive(await loadJob())) {
    throw new CodedError('busy', 'Another bulk export is running');
  }
  if (items.length === 0) {
    throw new Error('No conversations selected');
  }

  const settings = effectiveSettings(await loadSettings());
  const startedAt = new Date();
  const sole = items[0]!;
  const archiveName =
    items.length === 1 && sole.kind === 'project'
      ? `${projectFolderName(sole.title, settings, projectLabels(platform).untitled, platform)}.zip`
      : bulkArchiveName(PLATFORM_LABEL[platform], startedAt);

  const job: JobState = {
    id: crypto.randomUUID(),
    platform,
    status: 'running',
    items: items.map((entry) => ({ ...entry, status: 'pending' })),
    settings,
    startedAt: startedAt.toISOString(),
    tab: tabId !== undefined ? { tabId } : {},
    archiveName,
  };

  await saveJob(job);
  void runJob(job);
}

export async function cancelJob(): Promise<void> {
  const target = activeRun?.job ?? (await loadJob());
  if (!isJobActive(target)) return;

  target.status = 'cancelling';
  await saveJob(target);

  if (!activeRun) {
    void runJob(target);
  }
}

export async function resumeJob(): Promise<void> {
  if (activeRun) return;
  const stored = await loadJob();
  if (!isJobActive(stored)) return;

  log.info(`Resuming bulk export ${stored.id}`);
  void runJob(stored);
}
