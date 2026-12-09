/** Executes a planned conversation export against a sink with retries, handoff, and cleanup. */
import type { Attachment, Conversation } from '../../model/conversation';
import { dirOf, mergeNote } from '../../obsidian/vault';
import { embedsInWord } from '../../render/docx';
import { HANDOFF_NAME, renderHandoff, type HandoffFile } from '../../render/handoff';
import { CodedError } from '../../shared/errors';
import { log } from '../../shared/logger';
import { MAX_LISTED_FAILURES, type FileFailure, type SavedLocation } from '../../shared/messages';
import type { Settings } from '../../shared/settings';
import type { SavedFileInfo } from '../../sinks/offscreen-sinks';
import { FileWriteError } from '../../sinks/source';
import type { ExportSink, FileSource } from '../../sinks/types';
import { HttpError } from '../../util/http';
import { FILE_CONCURRENCY, forEachLimit } from '../../util/pool';
import {
  exportedMessages,
  moveToFolder,
  planConversationExport,
  renderNote,
  type BuildContext,
  type ExportPlan,
  type PlannedFile,
} from './chat-layout';
import { DownloadInterruptedError } from './chrome-downloads';

export interface WritableSink extends ExportSink {
  prepareFolder?(folderPath: string): Promise<string>;
  abort?(): Promise<void>;
  removeFile?(path: string): Promise<void>;
  readText?(path: string): Promise<string | null>;
  savedFile?(path: string): SavedFileInfo | undefined;
  readonly fileConcurrency?: number;
  readonly saveDialogSuspected?: boolean;
  finish(markdownPath: string): Promise<SavedLocation>;
}

export interface WriteContext extends BuildContext {
  describeFailure(error: unknown): string;
  folderOverride?: string;
  refreshLink?(attachment: Attachment): Promise<string | null>;
  previousFiles?: readonly string[];
  onFileDone?(done: number, total: number): void;
}

export interface WriteOutcome {
  plan: ExportPlan;
  markdownPath: string;
  location: SavedLocation;
  savedFiles: number;
  failedFiles: number;
  failures: FileFailure[];
  missingFiles: number;
  writtenFiles: string[];
}

const REFUSED_REASONS = new Set([
  'SERVER_FORBIDDEN',
  'SERVER_UNAUTHORIZED',
  'SERVER_BAD_CONTENT',
  'HTTP_401',
  'HTTP_403',
  'HTTP_404',
  'HTTP_410',
]);

const TRANSIENT_REASONS = new Set([
  'SERVER_FAILED',
  'SERVER_NO_RANGE',
  'SERVER_CONTENT_LENGTH_MISMATCH',
  'HTTP_429',
]);

function reasonOf(error: unknown): string {
  if (error instanceof DownloadInterruptedError || error instanceof FileWriteError) {
    return error.reason;
  }
  if (error instanceof HttpError) {
    return `HTTP_${error.status}`;
  }
  return '';
}

export function isRefusedLink(error: unknown): boolean {
  return REFUSED_REASONS.has(reasonOf(error));
}

export function isTransientFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  const code = reasonOf(error);
  return code.startsWith('NETWORK_') || TRANSIENT_REASONS.has(code) || /^HTTP_5\d\d$/.test(code);
}

function throwIfCancelledOrCoded(error: unknown): void {
  if (error instanceof DownloadInterruptedError && error.saveDialogSuspected) {
    throw new CodedError('download-cancelled', 'A file download was cancelled');
  }
  if (error instanceof CodedError) {
    throw error;
  }
}

export function rethrowIfFatal(
  error: unknown,
  sink: Pick<WritableSink, 'saveDialogSuspected'>,
): void {
  if (error instanceof DownloadInterruptedError && error.saveDialogSuspected) {
    throw new CodedError('download-cancelled', 'A file download was cancelled');
  }
  if (sink.saveDialogSuspected) {
    throw new CodedError('save-dialog', 'Chrome asks where to save each file');
  }
  if (error instanceof CodedError) {
    throw error;
  }
}

function basenameOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(slash + 1) : path;
}

function siblingPath(referenceLink: string, targetPath: string): string {
  const name = basenameOf(targetPath);
  const folder = dirOf(referenceLink);
  return folder ? `${folder}/${name}` : name;
}

function buildHandoffEntries(
  files: readonly PlannedFile[],
  byPath: ReadonlyMap<string, { file: PlannedFile; index: number }>,
  sink: WritableSink,
): HandoffFile[] {
  return files.map((planned) => {
    const ownInfo = sink.savedFile?.(planned.path);
    const first = ownInfo?.sameAs ? byPath.get(ownInfo.sameAs) : undefined;
    const firstInfo = first ? sink.savedFile?.(first.file.path) : undefined;
    const effectiveLink = first ? first.file.link : planned.link;
    const readableSource = ownInfo?.readable ?? firstInfo?.readable;
    const bytes = ownInfo?.bytes ?? firstInfo?.bytes;

    const entry: HandoffFile = {
      attachment: planned.attachment,
      link: effectiveLink,
    };
    if (readableSource) entry.readable = siblingPath(effectiveLink, readableSource);
    if (bytes !== undefined) entry.bytes = bytes;
    if (first) entry.sameAs = first.index + 1;
    return entry;
  });
}

export async function writeConversation(
  conversation: Conversation,
  settings: Settings,
  ctx: WriteContext,
  makeSink: (root: string[]) => WritableSink,
): Promise<WriteOutcome> {
  let plan = planConversationExport(conversation, settings, ctx);
  const sink = makeSink(plan.root);

  try {
    if (ctx.folderOverride) {
      plan = moveToFolder(plan, ctx.folderOverride);
    }
    if (sink.prepareFolder) {
      plan = moveToFolder(plan, await sink.prepareFolder(plan.folderPath));
    }

    const saved = new Map<string, string>();
    const failed = new Map<string, string>();
    const byPath = new Map(plan.files.map((file, index) => [file.path, { file, index }]));
    let missingFiles = 0;
    let completed = 0;
    const total = plan.files.length;

    const recordSuccess = (planned: PlannedFile) => {
      const info = sink.savedFile?.(planned.path);
      const duplicateOf = info?.sameAs ? byPath.get(info.sameAs)?.file : undefined;
      saved.set(planned.attachment.id, duplicateOf ? duplicateOf.link : planned.link);
    };

    const recordError = (planned: PlannedFile, err: unknown) => {
      failed.set(planned.attachment.id, ctx.describeFailure(err));
      if (isTransientFailure(err)) missingFiles += 1;
    };

    const concurrency = sink.fileConcurrency ?? FILE_CONCURRENCY;
    await forEachLimit(plan.files, concurrency, async (planned) => {
      const rawSource = planned.attachment.source;
      if (!rawSource) {
        failed.set(
          planned.attachment.id,
          planned.attachment.unavailableReason || ctx.describeFailure('unavailable'),
        );
        ctx.onFileDone?.(++completed, total);
        return;
      }

      const source: FileSource =
        settings.noteFormat === 'docx' && rawSource.kind === 'url' && embedsInWord(planned.path)
          ? { ...rawSource, forNote: true }
          : rawSource;

      try {
        await sink.writeFile(planned.path, source);
        recordSuccess(planned);
      } catch (firstErr) {
        throwIfCancelledOrCoded(firstErr);
        let handled = false;
        if (source.kind === 'url' && isRefusedLink(firstErr) && ctx.refreshLink) {
          const freshUrl = await ctx.refreshLink(planned.attachment).catch(() => null);
          if (freshUrl && freshUrl !== source.url) {
            handled = true;
            try {
              await sink.writeFile(planned.path, { ...source, url: freshUrl });
              recordSuccess(planned);
            } catch (secondErr) {
              throwIfCancelledOrCoded(secondErr);
              recordError(planned, secondErr);
            }
          }
        }
        if (!handled) {
          recordError(planned, firstErr);
        }
      }

      ctx.onFileDone?.(++completed, total);
      if (sink.saveDialogSuspected) {
        throw new CodedError('save-dialog', 'Chrome asks where to save each file');
      }
    });

    let note = renderNote(conversation, settings, ctx, plan, { saved, failed });
    if (ctx.vault && sink.readText) {
      const previous = await sink.readText(plan.markdownPath).catch(() => null);
      note = mergeNote(note, previous);
    }

    const writeHandoff =
      settings.writeHandoff && !ctx.vault && (sink.id === 'zip' || sink.id === 'folder');
    const handoffPath = writeHandoff ? `${plan.folderPath}/${HANDOFF_NAME}` : null;
    if (handoffPath) {
      const handoffText = renderHandoff({
        conversation,
        messages: exportedMessages(conversation, settings),
        noteName: basenameOf(plan.markdownPath),
        noteText: note,
        files: buildHandoffEntries(plan.files, byPath, sink),
        saved,
        failed,
        exportedAt: ctx.now,
        ...(ctx.timeZone ? { timeZone: ctx.timeZone } : {}),
      });
      try {
        await sink.writeText(handoffPath, handoffText);
      } catch (err) {
        rethrowIfFatal(err, sink);
        log.warn('Read-me file not written', err);
      }
    }

    try {
      if (settings.noteFormat === 'docx') {
        await sink.writeFile(plan.markdownPath, {
          kind: 'docx',
          markdown: note,
          title: conversation.title || ctx.labels.untitled,
        });
      } else {
        await sink.writeText(plan.markdownPath, note);
      }
    } catch (err) {
      throwIfCancelledOrCoded(err);
      throw err;
    }

    if (ctx.previousFiles && sink.removeFile) {
      const keep = new Set<string>([plan.markdownPath]);
      for (const file of plan.files) keep.add(file.path);
      if (handoffPath) keep.add(handoffPath);

      for (const stalePath of ctx.previousFiles) {
        if (keep.has(stalePath)) continue;
        try {
          await sink.removeFile(stalePath);
        } catch (err) {
          rethrowIfFatal(err, sink);
          log.warn('Old file not removed', stalePath, err);
        }
      }
    }

    const failures: FileFailure[] = [];
    const writtenFiles: string[] = [];
    let failedFiles = 0;

    for (const file of plan.files) {
      const id = file.attachment.id;
      if (saved.has(id)) {
        writtenFiles.push(file.path);
      } else if (failed.has(id)) {
        failedFiles += 1;
        const name = basenameOf(file.link);
        const reason = failed.get(id)!;
        log.info('File not saved', conversation.title, name, reason);
        if (failures.length < MAX_LISTED_FAILURES) {
          failures.push({ name, reason });
        }
      }
    }

    const location = await sink.finish(plan.markdownPath);
    return {
      plan,
      markdownPath: plan.markdownPath,
      location,
      savedFiles: writtenFiles.length,
      failedFiles,
      failures,
      missingFiles,
      writtenFiles,
    };
  } catch (err) {
    await sink.abort?.().catch(() => undefined);
    throw err;
  }
}
