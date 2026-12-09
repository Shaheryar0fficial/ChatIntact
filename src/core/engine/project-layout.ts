/** Layout planning and Markdown rendering for Claude Projects and Gemini Notebooks. */
import type { Attachment } from '../../model/conversation';
import type { Project } from '../../model/project';
import { dirOf, isImagePath, vaultSafeName, type VaultRules } from '../../obsidian/vault';
import { escapeLinkText, linkTarget, yaml } from '../../render/markdown';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { exportRootFolder, type Settings } from '../../shared/settings';
import { isoWithOffset } from '../../util/dates';
import {
  fitFileNames,
  sanitizeRelativeDir,
  sanitizeSegment,
  uniqueFileNames,
} from '../../util/filename';
import { vaultBase, vaultLink } from './chat-layout';

export const CHATS_DIR = 'chats';

export interface ProjectKindInfo {
  dir: 'Notebooks' | 'Projects';
  filesDir: 'sources' | 'knowledge';
  type: 'notebook' | 'project';
  filesKey: 'sources' | 'knowledge_files';
}

export interface PlannedKnowledgeFile {
  attachment: Attachment;
  link: string;
  path: string;
}

export interface ProjectPlan {
  root: string[];
  folderPath: string;
  markdownPath: string;
  knowledge: PlannedKnowledgeFile[];
  vault?: VaultRules;
}

export interface ProjectNoteKnowledge {
  name: string;
  link?: string;
  error?: string;
  info?: string;
}

export interface ProjectNoteChat {
  id: string;
  title: string;
  url: string;
  link?: string;
  error?: string;
}

export interface ProjectNote {
  platform?: Platform;
  id: string;
  name: string;
  description: string;
  instructions: string;
  url: string;
  createdAt: string | null;
  updatedAt: string | null;
  knowledge: ProjectNoteKnowledge[];
  chats: ProjectNoteChat[];
}

export interface ProjectLabels {
  untitled: string;
  untitledChat: string;
  description: string;
  instructions: string;
  knowledge: string;
  chats: string;
  noKnowledge: string;
  noChats: string;
  fileFailed(reason: string): string;
  chatFailed(reason: string): string;
  filesElsewhere?(note: ProjectNote): string;
}

export interface ProjectVault {
  rules: VaultRules;
  markdownPath: string;
  keepLine: string;
  myNotes: string;
}

export function projectKind(platform: Platform): ProjectKindInfo {
  if (platform === 'gemini') {
    return {
      dir: 'Notebooks',
      filesDir: 'sources',
      type: 'notebook',
      filesKey: 'sources',
    };
  }
  return {
    dir: 'Projects',
    filesDir: 'knowledge',
    type: 'project',
    filesKey: 'knowledge_files',
  };
}

export function projectFolderName(
  name: string,
  settings: Pick<Settings, 'includePlatformInFolderName'>,
  fallback: string,
  platform: Platform = 'claude',
): string {
  const safe = sanitizeSegment(name, fallback, 60);
  return settings.includePlatformInFolderName ? `${safe} (${PLATFORM_LABEL[platform]})` : safe;
}

export function planProjectExport(
  project: Pick<Project, 'name' | 'knowledge'> & { platform?: Platform },
  settings: Settings,
  fallbackName: string,
  vault?: VaultRules,
): ProjectPlan {
  const platform: Platform = project.platform ?? 'claude';
  const kind = projectKind(platform);
  const root = sanitizeRelativeDir(exportRootFolder(settings));
  const rootPath = root.join('/');

  const rawTitle = vault ? vaultSafeName(project.name) : project.name;
  const folder = projectFolderName(rawTitle, settings, fallbackName, platform);
  const folderPath = [...vaultBase(settings, platform, vault), kind.dir, folder].join('/');

  const rootOverhead = rootPath ? rootPath.length + 1 : 0;
  const used = rootOverhead + folderPath.length + 1;
  const room = Math.max(12, 180 - used - kind.filesDir.length - 1);

  const rawNames = project.knowledge.map((att) => (vault ? vaultSafeName(att.name) : att.name));
  let fileNames = uniqueFileNames(rawNames);
  if (fileNames.some((n) => n.length > room)) {
    fileNames = fitFileNames(rawNames, room);
  }

  const knowledge: PlannedKnowledgeFile[] = project.knowledge.map((attachment, idx) => {
    const fileName = fileNames[idx] ?? attachment.id;
    const link = `${kind.filesDir}/${fileName}`;
    return {
      attachment,
      link,
      path: `${folderPath}/${link}`,
    };
  });

  const plan: ProjectPlan = {
    root,
    folderPath,
    markdownPath: `${folderPath}/${folder}.md`,
    knowledge,
  };
  if (vault) plan.vault = vault;
  return plan;
}

export function moveProject(plan: ProjectPlan, folderPath: string): ProjectPlan {
  if (folderPath === plan.folderPath) return plan;
  const leaf = folderPath.slice(folderPath.lastIndexOf('/') + 1);
  return {
    ...plan,
    folderPath,
    markdownPath: `${folderPath}/${leaf}.md`,
    knowledge: plan.knowledge.map((entry) => ({
      ...entry,
      path: `${folderPath}/${entry.link}`,
    })),
  };
}

export function chatParents(plan: Pick<ProjectPlan, 'folderPath'>): string[] {
  return [...plan.folderPath.split('/'), CHATS_DIR];
}

function formatTargetLink(text: string, relativeTarget: string, vault?: ProjectVault): string {
  if (!vault) {
    return `[${escapeLinkText(text)}](${linkTarget(relativeTarget)})`;
  }
  const baseDir = dirOf(vault.markdownPath);
  const fullPath = baseDir ? `${baseDir}/${relativeTarget}` : relativeTarget;
  const target = vaultLink(fullPath, vault.markdownPath, vault.rules);
  const image = isImagePath(fullPath);
  if (vault.rules.wiki) {
    if (image) return `![[${target}]]`;
    const cleanedTarget = target.endsWith('.md') ? target.slice(0, -3) : target;
    const cleanedLabel = text.replace(/[|\]]/g, ' ');
    return `[[${cleanedTarget}|${cleanedLabel}]]`;
  }
  const prefix = image ? '!' : '';
  return `${prefix}[${escapeLinkText(text)}](${linkTarget(target)})`;
}

export function renderProjectMarkdown(
  note: ProjectNote,
  labels: ProjectLabels,
  exportedAt: Date,
  timeZone?: string,
  vault?: ProjectVault,
): string {
  const platform: Platform = note.platform ?? 'claude';
  const kind = projectKind(platform);
  const displayName = note.name || labels.untitled;
  const formatStamp = (value: string | null) => (value ? isoWithOffset(value, timeZone) : 'null');

  const frontmatter = [
    '---',
    `title: ${yaml(displayName)}`,
    `platform: ${platform}`,
    `type: ${kind.type}`,
    `${kind.type}_id: ${yaml(note.id)}`,
    `url: ${yaml(note.url)}`,
    `created: ${formatStamp(note.createdAt)}`,
    `updated: ${formatStamp(note.updatedAt)}`,
    `exported: ${isoWithOffset(exportedAt, timeZone)}`,
    `${kind.filesKey}: ${note.knowledge.length}`,
    `chats: ${note.chats.length}`,
    `tags: [ai-${kind.type}, ${platform}]`,
    '---',
  ].join('\n');

  const blocks: string[] = [frontmatter, `# ${displayName}`];

  const trimmedDescription = note.description.trim();
  if (trimmedDescription) {
    blocks.push(`## ${labels.description}\n\n${trimmedDescription}`);
  }

  const trimmedInstructions = note.instructions.trim();
  if (trimmedInstructions) {
    blocks.push(`## ${labels.instructions}\n\n${trimmedInstructions}`);
  }

  let knowledgeBody: string;
  if (note.knowledge.length === 0) {
    knowledgeBody = labels.noKnowledge;
  } else {
    const lines = note.knowledge.map((item) => {
      if (item.link) return `- ${formatTargetLink(item.name, item.link, vault)}`;
      if (item.info) return `- ${item.name} — ${item.info}`;
      return `- ⚠️ ${item.name} — ${labels.fileFailed(item.error ?? '')}`;
    });
    knowledgeBody = lines.join('\n');
    if (labels.filesElsewhere && note.knowledge.some((item) => item.info !== undefined)) {
      knowledgeBody += `\n\n${labels.filesElsewhere(note)}`;
    }
  }
  blocks.push(`## ${labels.knowledge}\n\n${knowledgeBody}`);

  let chatsBody: string;
  if (note.chats.length === 0) {
    chatsBody = labels.noChats;
  } else {
    const lines = note.chats.map((chat) => {
      const title = chat.title || labels.untitledChat;
      if (chat.link) return `- ${formatTargetLink(title, chat.link, vault)}`;
      if (chat.error) return `- ⚠️ ${escapeLinkText(title)} — ${labels.chatFailed(chat.error)}`;
      return `- [${escapeLinkText(title)}](${chat.url})`;
    });
    chatsBody = lines.join('\n');
  }
  blocks.push(`## ${labels.chats}\n\n${chatsBody}`);

  if (vault) {
    blocks.push(`## ${vault.myNotes}`);
    blocks.push(vault.keepLine);
  }

  return `${blocks.join('\n\n')}\n`;
}
