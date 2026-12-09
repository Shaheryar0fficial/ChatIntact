/** End-to-end orchestration for exporting a single conversation to any configured destination. */
import { describeFailure, renderLabels } from '../../background/labels';
import type { Attachment, Conversation } from '../../model/conversation';
import { obsidianUri, type VaultRules } from '../../obsidian/vault';
import { exportsAsZip, obsidianMode, type Settings } from '../../shared/settings';
import { DownloadsSink } from '../../sinks/downloads-sink';
import { ObsidianRestSink } from '../../sinks/obsidian-rest-sink';
import { FolderSink, ZipSink, type ZipArchive, type ZipTarget } from '../../sinks/offscreen-sinks';
import { localDateTime } from '../../util/dates';
import { fixRecompressedNames } from '../../util/image-type';
import { exportedMessages } from './chat-layout';
import {
  writeConversation,
  type WritableSink,
  type WriteContext,
  type WriteOutcome,
} from './chat-writer';
import { downloadWithRetry, removeDownloaded } from './chrome-downloads';
import type { ExportRecord, RecordDestination, Registry } from './export-registry';
import {
  createBlobUrl,
  createDocxUrl,
  offscreenFiles,
  revokeBlobUrl,
  sniffImageType,
} from './offscreen-bridge';
import { obsidianRest, vaultRules } from './vault-config';

export interface ExportOptions {
  parents?: string[];
  recordId?: string;
  listUpdatedAt?: string | null;
  refreshLink?: (attachment: Attachment) => Promise<string | null>;
  onFileDone?: (done: number, total: number) => void;
}

export function recordDestination(
  settings: Pick<Settings, 'destination'>,
  zip: boolean,
): RecordDestination {
  return zip ? 'zip' : settings.destination;
}

export function zipTarget(
  settings: Pick<Settings, 'destination' | 'onFolderExists'>,
  root: string[],
): ZipTarget {
  const overwrite = settings.onFolderExists === 'overwrite';
  if (settings.destination === 'folder') {
    return { kind: 'folder', overwrite };
  }
  return {
    kind: 'downloads',
    root,
    conflictAction: overwrite ? 'overwrite' : 'uniquify',
    download: downloadWithRetry,
  };
}

export function bulkArchiveName(platformLabel: string, now: Date, timeZone?: string): string {
  const stamp = localDateTime(now, timeZone).split(':').join('-');
  return `${platformLabel} - ${stamp}.zip`;
}

export function reusedFolder(
  settings: Pick<Settings, 'onFolderExists'>,
  destination: RecordDestination,
  previous: ExportRecord | undefined,
): string | null {
  if (!previous) return null;
  if (destination === 'zip' || previous.destination !== destination) return null;
  const incompleteRun = Boolean(previous.missingFiles) || Boolean(previous.incomplete);
  return settings.onFolderExists === 'overwrite' || incompleteRun ? previous.folder : null;
}

function buildDownloadsSink(reg: Registry, root: string[], overwrite: boolean): DownloadsSink {
  return new DownloadsSink(
    {
      download: downloadWithRetry,
      createBlobUrl,
      createDocxUrl,
      revokeBlobUrl,
      reserveFolder: reg.reserveFolder.bind(reg),
      removeDownloaded,
    },
    { root, conflictAction: overwrite ? 'overwrite' : 'uniquify' },
  );
}

export function sinkFactory(
  settings: Settings,
  reg: Registry,
  archive?: ZipArchive,
  zip = false,
): (root: string[]) => WritableSink {
  const overwrite = settings.onFolderExists === 'overwrite';
  return (root: string[]): WritableSink => {
    if (archive !== undefined) return new ZipSink(archive);
    if (zip) return new ZipSink(offscreenFiles, zipTarget(settings, root));
    switch (settings.destination) {
      case 'folder':
        return new FolderSink(offscreenFiles, overwrite);
      case 'obsidian':
        return new ObsidianRestSink(obsidianRest(settings));
      case 'downloads':
        return buildDownloadsSink(reg, root, overwrite);
    }
  };
}

class ConversationExporter {
  private readonly now = new Date();
  private readonly isSelection: boolean;
  private readonly recordKey: string;
  private readonly standaloneZip: boolean;
  private readonly destination: RecordDestination;

  constructor(
    private readonly chat: Conversation,
    private readonly prefs: Settings,
    private readonly store: Registry,
    private readonly sharedArchive: ZipArchive | undefined,
    private readonly opts: ExportOptions,
  ) {
    this.isSelection = chat.selection !== undefined;
    this.recordKey = opts.recordId ?? chat.id;
    const hasFiles = exportedMessages(chat, prefs).some((turn) => turn.attachments.length > 0);
    this.standaloneZip = !sharedArchive && exportsAsZip(prefs, { bulk: false, hasFiles });
    this.destination = sharedArchive ? 'zip' : recordDestination(prefs, this.standaloneZip);
  }

  private async normalizeImageExtensions(): Promise<void> {
    if (!this.prefs.saveAttachments) return;
    const cacheInOffscreen =
      this.sharedArchive !== undefined || this.standaloneZip || this.prefs.destination === 'folder';
    await fixRecompressedNames(this.chat, (url) => sniffImageType(url, cacheInOffscreen));
  }

  private effectivePrefs(reusePath: string | null): Settings {
    if (reusePath !== null) return { ...this.prefs, onFolderExists: 'overwrite' };
    if (this.isSelection) return { ...this.prefs, onFolderExists: 'copy' };
    return this.prefs;
  }

  private makeContext(
    vault: VaultRules | undefined,
    reusePath: string | null,
    previous: ExportRecord | undefined,
  ): WriteContext {
    const context: WriteContext = {
      now: this.now,
      labels: renderLabels(this.chat.platform),
      describeFailure,
    };
    if (vault) context.vault = vault;
    if (this.opts.parents) context.parents = this.opts.parents;
    if (reusePath !== null) {
      context.folderOverride = reusePath;
      if (previous?.files) context.previousFiles = previous.files;
    }
    const { refreshLink, onFileDone } = this.opts;
    if (refreshLink) context.refreshLink = (att) => refreshLink(att);
    if (onFileDone) context.onFileDone = (done, total) => onFileDone(done, total);
    return context;
  }

  private async saveHistory(outcome: WriteOutcome): Promise<void> {
    if (this.isSelection) return;
    const updatedAt =
      this.opts.listUpdatedAt !== undefined ? this.opts.listUpdatedAt : this.chat.updatedAt;
    const entry: ExportRecord = {
      updatedAt,
      exportedAt: this.now.toISOString(),
      destination: this.destination,
      folder: outcome.plan.folderPath,
    };
    if (outcome.missingFiles > 0) entry.missingFiles = outcome.missingFiles;
    if (this.chat.incomplete) entry.incomplete = true;
    if (this.destination !== 'zip' && outcome.writtenFiles.length > 0) {
      entry.files = outcome.writtenFiles;
    }
    await this.store.remember(this.chat.platform, this.recordKey, entry);
  }

  async execute(): Promise<WriteOutcome> {
    await this.normalizeImageExtensions();

    const prior = this.isSelection
      ? undefined
      : await this.store.record(this.chat.platform, this.recordKey);
    const reusePath = reusedFolder(this.prefs, this.destination, prior);
    const vault =
      this.sharedArchive === undefined && obsidianMode(this.prefs)
        ? await vaultRules(this.prefs)
        : undefined;

    const writePrefs = this.effectivePrefs(reusePath);
    const context = this.makeContext(vault, reusePath, prior);
    const factory = sinkFactory(writePrefs, this.store, this.sharedArchive, this.standaloneZip);

    const outcome = await writeConversation(this.chat, writePrefs, context, factory);

    if (vault && outcome.location.kind === 'folder') {
      const uri = obsidianUri(vault.name, outcome.markdownPath);
      outcome.location = { ...outcome.location, obsidian: uri };
    }

    await this.saveHistory(outcome);
    return outcome;
  }
}

export function exportConversation(
  conversation: Conversation,
  settings: Settings,
  reg: Registry,
  archive?: ZipArchive,
  options: ExportOptions = {},
): Promise<WriteOutcome> {
  return new ConversationExporter(conversation, settings, reg, archive, options).execute();
}
