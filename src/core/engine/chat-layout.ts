/** Pure layout planning and note rendering for a single conversation export. */
import type { Attachment, Conversation, Message } from '../../model/conversation';
import {
  dirOf,
  keepLine,
  relativePath,
  vaultSafeName,
  type VaultRules,
} from '../../obsidian/vault';
import { renderHtml } from '../../render/html';
import { renderJson } from '../../render/json';
import { renderMarkdown, type RenderLabels, type RenderOptions } from '../../render/markdown';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { exportRootFolder, NOTE_EXTENSION, type Settings } from '../../shared/settings';
import { localDate } from '../../util/dates';
import {
  fitFileNames,
  planConversationFolder,
  sanitizeRelativeDir,
  uniqueFileNames,
} from '../../util/filename';

export const FILES_DIR = 'files';

export interface BuildContext {
  now: Date;
  labels: RenderLabels;
  timeZone?: string;
  parents?: string[];
  vault?: VaultRules;
}

export interface PlannedFile {
  attachment: Attachment;
  name: string;
  link: string;
  path: string;
}

export interface ExportPlan {
  root: string[];
  folderPath: string;
  markdownPath: string;
  files: PlannedFile[];
  createdSource: 'platform' | 'first-message' | 'export';
  overBudget: boolean;
  vault?: VaultRules;
}

export interface DownloadResults {
  saved: ReadonlyMap<string, string>;
  failed: ReadonlyMap<string, string>;
}

const EMPTY_RESULTS: DownloadResults = {
  saved: new Map(),
  failed: new Map(),
};

const EXTRACTED_KINDS = new Set(['extracted-text-only', 'extracted-text-partial']);

function lastPart(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.slice(slash + 1);
}

export function vaultBase(
  settings: Pick<Settings, 'obsidianFolder'>,
  platform: Platform,
  vault?: VaultRules,
): string[] {
  if (!vault) return [];
  const base = sanitizeRelativeDir(settings.obsidianFolder);
  base.push(PLATFORM_LABEL[platform]);
  return base;
}

export function vaultLink(path: string, markdownPath: string, vault?: VaultRules): string {
  if (vault && (vault.wiki || vault.linkFormat !== 'relative')) {
    return path;
  }
  return relativePath(dirOf(markdownPath), path);
}

export function creationDate(
  conversation: Conversation,
  now: Date,
): { date: string | Date; source: 'platform' | 'first-message' | 'export' } {
  if (conversation.createdAt) {
    return { date: conversation.createdAt, source: 'platform' };
  }
  for (const message of conversation.messages) {
    if (message.createdAt) {
      return { date: message.createdAt, source: 'first-message' };
    }
  }
  return { date: now, source: 'export' };
}

export function exportedMessages(
  conversation: Conversation,
  settings: Pick<Settings, 'claudeBranches'>,
): Message[] {
  if (settings.claudeBranches !== 'all') return conversation.messages;
  const combined = [...conversation.messages];
  for (const branch of conversation.branches) {
    combined.push(...branch.messages);
  }
  return combined;
}

function attachmentBaseDir(folderPath: string, vault?: VaultRules): string {
  if (!vault) return `${folderPath}/${FILES_DIR}`;
  const place = vault.attachments;
  if (place.kind === 'chat') return `${folderPath}/${FILES_DIR}`;
  if (place.kind === 'beside') return folderPath;
  if (place.kind === 'beside-sub') return `${folderPath}/${place.dir}`;
  return `${place.dir}/${lastPart(folderPath)}`;
}

function assignFileLocations(
  attachments: readonly Attachment[],
  fileNames: readonly string[],
  folderPath: string,
  markdownPath: string,
  vault?: VaultRules,
): PlannedFile[] {
  const directory = attachmentBaseDir(folderPath, vault);
  const result: PlannedFile[] = [];
  for (let idx = 0; idx < attachments.length; idx += 1) {
    const attachment = attachments[idx]!;
    const name = fileNames[idx] ?? attachment.id;
    const path = `${directory}/${name}`;
    result.push({
      attachment,
      name,
      path,
      link: vaultLink(path, markdownPath, vault),
    });
  }
  return result;
}

function collectAttachments(conversation: Conversation, settings: Settings): Attachment[] {
  if (!settings.saveAttachments) return [];
  const items: Attachment[] = [];
  for (const turn of exportedMessages(conversation, settings)) {
    items.push(...turn.attachments);
  }
  return items;
}

function diskNameFor(attachment: Attachment, inVault: boolean): string {
  const base =
    attachment.note && EXTRACTED_KINDS.has(attachment.note)
      ? `${attachment.name}.extracted.txt`
      : attachment.name;
  return inVault ? vaultSafeName(base) : base;
}

export function planConversationExport(
  conversation: Conversation,
  settings: Settings,
  ctx: BuildContext,
): ExportPlan {
  const root = sanitizeRelativeDir(exportRootFolder(settings));
  const rootPrefix = root.join('/');
  const origin = creationDate(conversation, ctx.now);
  const attachments = collectAttachments(conversation, settings);
  const rawNames = attachments.map((att) => diskNameFor(att, Boolean(ctx.vault)));
  let names = uniqueFileNames(rawNames);

  const sharedInput = {
    rootPath: rootPrefix,
    parents: ctx.parents ?? vaultBase(settings, conversation.platform, ctx.vault),
    title: ctx.vault ? vaultSafeName(conversation.title) : conversation.title,
    date: localDate(origin.date, ctx.timeZone),
    platformLabel: settings.includePlatformInFolderName
      ? PLATFORM_LABEL[conversation.platform]
      : null,
    fallbackTitle: ctx.labels.untitled,
    noteExtension: NOTE_EXTENSION[settings.noteFormat],
  };

  let deepest = 0;
  for (const name of names) {
    const len = FILES_DIR.length + 1 + name.length;
    if (len > deepest) deepest = len;
  }

  let layout = planConversationFolder({ ...sharedInput, longestInnerPath: deepest });
  if (layout.overBudget) {
    layout = planConversationFolder({ ...sharedInput, longestInnerPath: 0 });
    const consumed =
      (rootPrefix.length > 0 ? rootPrefix.length + 1 : 0) + layout.folderPath.length + 1;
    const budget = Math.max(12, 180 - consumed - FILES_DIR.length - 1);
    names = fitFileNames(rawNames, budget);
  }

  const files = assignFileLocations(
    attachments,
    names,
    layout.folderPath,
    layout.markdownPath,
    ctx.vault,
  );

  const plan: ExportPlan = {
    root,
    folderPath: layout.folderPath,
    markdownPath: layout.markdownPath,
    files,
    createdSource: origin.source,
    overBudget: layout.overBudget,
  };
  if (ctx.vault) plan.vault = ctx.vault;
  return plan;
}

function relocateNotePath(oldFolder: string, oldNote: string, nextFolder: string): string {
  const file = lastPart(oldNote);
  const dot = file.lastIndexOf('.');
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : '';
  if (stem === lastPart(oldFolder)) {
    return `${nextFolder}/${lastPart(nextFolder)}${ext}`;
  }
  return `${nextFolder}${oldNote.slice(oldFolder.length)}`;
}

export function moveToFolder(plan: ExportPlan, folderPath: string): ExportPlan {
  if (folderPath === plan.folderPath) return plan;

  const nextNote = relocateNotePath(plan.folderPath, plan.markdownPath, folderPath);
  const attachments: Attachment[] = [];
  const names: string[] = [];
  for (const entry of plan.files) {
    attachments.push(entry.attachment);
    names.push(entry.name);
  }

  const nextFiles = assignFileLocations(attachments, names, folderPath, nextNote, plan.vault);
  const moved: ExportPlan = {
    root: plan.root,
    folderPath,
    markdownPath: nextNote,
    files: nextFiles,
    createdSource: plan.createdSource,
    overBudget: plan.overBudget,
  };
  if (plan.vault) moved.vault = plan.vault;
  return moved;
}

function makeMarkdownOptions(
  settings: Settings,
  ctx: BuildContext,
  plan: ExportPlan,
  results: DownloadResults,
): RenderOptions {
  const { saveThinking, saveToolCalls, toolCallDetail, claudeBranches } = settings;
  const opts: RenderOptions = {
    labels: ctx.labels,
    includeThinking: saveThinking,
    includeToolCalls: saveToolCalls,
    toolCallDetail,
    includeBranches: claudeBranches === 'all',
    exportedAt: ctx.now,
    createdSource: plan.createdSource,
    attachmentPaths: results.saved,
    attachmentErrors: results.failed,
  };
  if (ctx.timeZone) opts.timeZone = ctx.timeZone;
  const vault = plan.vault ?? ctx.vault;
  if (vault) {
    opts.obsidian = {
      wiki: vault.wiki,
      keepLine: keepLine(ctx.labels.keepNotes),
    };
  }
  return opts;
}

export function renderConversationExport(
  conversation: Conversation,
  settings: Settings,
  ctx: BuildContext,
  plan: ExportPlan,
  results: DownloadResults = EMPTY_RESULTS,
): string {
  const options = makeMarkdownOptions(settings, ctx, plan, results);
  return renderMarkdown(conversation, options);
}

export function renderNote(
  conversation: Conversation,
  settings: Settings,
  ctx: BuildContext,
  plan: ExportPlan,
  results: DownloadResults = EMPTY_RESULTS,
): string {
  const format = settings.noteFormat;
  if (format === 'json') {
    const { saveThinking, saveToolCalls, claudeBranches } = settings;
    return renderJson(conversation, {
      includeThinking: saveThinking,
      includeToolCalls: saveToolCalls,
      includeBranches: claudeBranches === 'all',
      exportedAt: ctx.now,
      attachmentPaths: results.saved,
      attachmentErrors: results.failed,
    });
  }
  const body = renderConversationExport(conversation, settings, ctx, plan, results);
  if (format === 'html') {
    return renderHtml(body, conversation.title || ctx.labels.untitled);
  }
  return body;
}
