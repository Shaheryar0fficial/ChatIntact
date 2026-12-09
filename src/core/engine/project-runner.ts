/** Project/notebook export execution inside bulk jobs and incremental note finalization. */
import { describeFailure } from '../../background/labels';
import type { Project } from '../../model/project';
import { keepLine, mergeNote } from '../../obsidian/vault';
import { t } from '../../shared/i18n';
import type { JobItem, JobState, ProjectProgress } from '../../shared/job';
import { log } from '../../shared/logger';
import { MAX_LISTED_FAILURES, type FileFailure, type SavedLocation } from '../../shared/messages';
import type { Platform } from '../../shared/platform';
import { obsidianMode } from '../../shared/settings';
import type { ZipArchive } from '../../sinks/offscreen-sinks';
import { FILE_CONCURRENCY, forEachLimit } from '../../util/pool';
import { recordDestination, sinkFactory } from './chat-exporter';
import { rethrowIfFatal } from './chat-writer';
import { registry } from './export-registry';
import {
  chatParents,
  moveProject,
  planProjectExport,
  renderProjectMarkdown,
  type ProjectLabels,
  type ProjectNote,
  type ProjectNoteKnowledge,
  type ProjectVault,
} from './project-layout';
import { vaultRules } from './vault-config';

function projectRegistryKey(projectId: string): string {
  return `project:${projectId}`;
}

export function projectLabels(platform: Platform = 'claude'): ProjectLabels {
  const isNotebook = platform === 'gemini';
  const labels: ProjectLabels = {
    untitled: t(isNotebook ? 'untitledNotebook' : 'untitledProject'),
    untitledChat: t('untitledChat'),
    description: t('mdProjectDescription'),
    instructions: t('mdProjectInstructions'),
    knowledge: t(isNotebook ? 'mdNotebookSources' : 'mdProjectKnowledge'),
    chats: t('mdProjectChats'),
    noKnowledge: t(isNotebook ? 'mdNotebookNoSources' : 'mdProjectNoKnowledge'),
    noChats: t('mdProjectNoChats'),
    fileFailed: (reason: string) => t('mdAttachmentFailed', reason),
    chatFailed: (reason: string) => t('mdProjectChatFailed', reason),
  };
  if (isNotebook) {
    labels.filesElsewhere = (note: ProjectNote) =>
      t('mdNotebookSourcesElsewhere', `https://notebooklm.google.com/notebook/${note.id}`);
  }
  return labels;
}

async function writeProjectNote(
  job: JobState,
  projectId: string,
  archive?: ZipArchive,
): Promise<void> {
  const progress = job.projects?.[projectId];
  if (!progress || progress.written) return;

  const noteVault: ProjectVault | undefined = progress.vault
    ? {
        rules: progress.vault,
        markdownPath: progress.markdownPath,
        keepLine: keepLine(t('mdKeepNotes')),
        myNotes: t('mdMyNotes'),
      }
    : undefined;

  const platform: Platform = progress.note.platform ?? 'claude';
  let text = renderProjectMarkdown(
    progress.note,
    projectLabels(platform),
    new Date(),
    undefined,
    noteVault,
  );

  const sink = sinkFactory(job.settings, registry, archive)(progress.root);
  if (progress.vault && sink.readText) {
    const existing = await sink.readText(progress.markdownPath).catch(() => null);
    text = mergeNote(text, existing);
  }
  await sink.writeText(progress.markdownPath, text);
  progress.written = true;
}

export async function exportProject(
  job: JobState,
  item: JobItem,
  project: Project,
  archive?: ZipArchive,
): Promise<SavedLocation> {
  const labels = projectLabels(project.platform);
  const vault = !archive && obsidianMode(job.settings) ? await vaultRules(job.settings) : undefined;
  let plan = planProjectExport(project, job.settings, labels.untitled, vault);

  const destination = archive ? 'zip' : recordDestination(job.settings, false);
  const previous = await registry.record(project.platform, projectRegistryKey(project.id));
  if (
    previous &&
    job.settings.onFolderExists === 'overwrite' &&
    destination !== 'zip' &&
    previous.destination === destination
  ) {
    plan = moveProject(plan, previous.folder);
  }

  const sink = sinkFactory(job.settings, registry, archive)(plan.root);
  if (sink.prepareFolder) {
    plan = moveProject(plan, await sink.prepareFolder(plan.folderPath));
  }

  const knowledgeResults = new Array<ProjectNoteKnowledge>(plan.knowledge.length);
  const concurrency = sink.fileConcurrency ?? FILE_CONCURRENCY;

  await forEachLimit(plan.knowledge, concurrency, async (planned, index) => {
    const name = planned.link.slice(planned.link.lastIndexOf('/') + 1);
    const att = planned.attachment;

    if (!att.source && att.note === 'unavailable') {
      knowledgeResults[index] = {
        name,
        info: att.unavailableReason || t('mdFileNotGiven'),
      };
      return;
    }

    if (!job.settings.saveAttachments) {
      knowledgeResults[index] = {
        name,
        info: t('mdFileSkipped'),
      };
      return;
    }

    try {
      if (!att.source) {
        throw new Error('unavailable');
      }
      await sink.writeFile(planned.path, att.source);
      rethrowIfFatal(null, sink);
      knowledgeResults[index] = { name, link: planned.link };
    } catch (err) {
      rethrowIfFatal(err, sink);
      const reason = describeFailure(err);
      log.info('File not saved', project.name, name, reason);
      knowledgeResults[index] = { name, error: reason };
    }
  });

  const note: ProjectNote = {
    platform: project.platform,
    id: project.id,
    name: project.name,
    description: project.description,
    instructions: project.instructions,
    url: project.url,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    knowledge: knowledgeResults,
    chats: project.conversations.map((conv) => ({
      id: conv.id,
      title: conv.title,
      url: conv.url,
    })),
  };

  let savedFiles = 0;
  let failedFiles = 0;
  const failures: FileFailure[] = [];
  for (const entry of knowledgeResults) {
    if (entry.link) {
      savedFiles += 1;
    } else if (entry.error !== undefined) {
      failedFiles += 1;
      if (failures.length < MAX_LISTED_FAILURES) {
        failures.push({ name: entry.name, reason: entry.error });
      }
    }
  }

  const progress: ProjectProgress = {
    note,
    root: plan.root,
    folderPath: plan.folderPath,
    markdownPath: plan.markdownPath,
    chatParents: chatParents(plan),
    written: false,
  };
  if (plan.vault) progress.vault = plan.vault;

  job.projects ??= {};
  job.projects[project.id] = progress;

  await registry.remember(project.platform, projectRegistryKey(project.id), {
    updatedAt: project.updatedAt,
    exportedAt: new Date().toISOString(),
    destination,
    folder: plan.folderPath,
  });

  item.title = project.name || item.title;
  item.path = plan.markdownPath;
  item.savedFiles = savedFiles;
  item.failedFiles = failedFiles;
  if (failures.length > 0) {
    item.failures = failures;
  } else {
    delete item.failures;
  }
  item.status = failedFiles > 0 ? 'warning' : 'done';

  if (item.withChats && project.conversations.length > 0) {
    const pos = job.items.indexOf(item);
    const chatItems: JobItem[] = project.conversations.map((conv) => ({
      kind: 'conversation',
      id: conv.id,
      title: conv.title,
      updatedAt: conv.updatedAt,
      projectId: project.id,
      status: 'pending',
    }));
    if (pos >= 0) {
      job.items.splice(pos + 1, 0, ...chatItems);
    } else {
      job.items.push(...chatItems);
    }
  } else {
    await writeProjectNote(job, project.id, archive);
  }

  return sink.finish(plan.markdownPath);
}

export function projectChatOptions(
  job: JobState,
  item: JobItem,
): { parents: string[]; recordId: string } | undefined {
  if (!item.projectId) return undefined;
  const progress = job.projects?.[item.projectId];
  if (!progress) return undefined;
  return {
    parents: progress.chatParents,
    recordId: `${item.id}@${item.projectId}`,
  };
}

export async function recordProjectChat(
  job: JobState,
  item: JobItem,
  archive?: ZipArchive,
): Promise<void> {
  if (!item.projectId) return;
  const progress = job.projects?.[item.projectId];
  if (!progress) return;

  const target = progress.note.chats.find((chat) => chat.id === item.id);
  if (target) {
    if (item.path) {
      const prefix = `${progress.folderPath}/`;
      target.link = item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path;
    } else if (item.status === 'error' && item.message) {
      target.error = item.message;
    }
  }

  const remaining = job.items.some(
    (entry) =>
      entry.projectId === item.projectId &&
      (entry.status === 'pending' || entry.status === 'running'),
  );
  if (!remaining) {
    await writeProjectNote(job, item.projectId, archive);
  }
}

export async function writePendingProjectNotes(job: JobState, archive?: ZipArchive): Promise<void> {
  if (!job.projects) return;
  for (const projectId of Object.keys(job.projects)) {
    if (!job.projects[projectId]?.written) {
      await writeProjectNote(job, projectId, archive);
    }
  }
}
