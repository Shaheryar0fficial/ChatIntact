/** The words notes and reports are written with, and why a file was not saved. */
import { DownloadInterruptedError } from '../../background/downloader';
import type { ReportLabels } from '../../background/report';
import { HttpError } from '../../util/http';
import { FileWriteError } from '../saving/blob-fetch';
import { t } from '../locale/translate';
import { PLATFORM_LABEL, type Platform } from '../platforms/services';
import type { RenderLabels } from './markdown-note';

/** Looks up wording that takes values; one value is passed alone, several as a list. */
function phrase(key: string, ...values: (string | number)[]): string {
  const texts = values.map(String);
  return t(key, texts.length === 1 ? texts[0]! : texts);
}

/** "45 s" or "3 min 20 s"; never below one second. */
export function duration(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  return whole < 60
    ? phrase('mdSeconds', whole)
    : phrase('mdMinutesSeconds', Math.floor(whole / 60), whole % 60);
}

/** Note words that are fixed text: field name → wording key (`null`: the platform's name). */
const NOTE_WORDS: [keyof RenderLabels, string | null][] = [
  ['user', 'mdUser'],
  ['assistant', null],
  ['untitled', 'untitledChat'],
  ['thinking', 'mdThinking'],
  ['noResults', 'mdNoResults'],
  ['toolError', 'mdToolError'],
  ['attachments', 'mdAttachments'],
  ['extractedOnly', 'mdExtractedOnly'],
  ['extractedPartial', 'mdExtractedPartial'],
  ['rebuiltFromChat', 'mdRebuiltFromChat'],
  ['recompressed', 'mdRecompressed'],
  ['preview', 'mdPreview'],
  ['otherBranches', 'mdOtherBranches'],
  ['stopped', 'mdStopped'],
  ['incomplete', 'mdIncomplete'],
  ['myNotes', 'mdMyNotes'],
  ['keepNotes', 'mdKeepNotes'],
];

/** The note's words for a platform; the wording is looked up at the time of the call. */
export function renderLabels(platform: Platform): RenderLabels {
  const words = Object.fromEntries(
    NOTE_WORDS.map(([field, key]) => [field, key === null ? PLATFORM_LABEL[platform] : t(key)]),
  );
  const phrases = {
    thinkingFor: (seconds: number) => phrase('mdThinkingFor', duration(seconds)),
    webSearch: (query: string) =>
      query === '' ? t('mdWebSearchNoQuery') : phrase('mdWebSearch', query),
    tools: (count: number) => phrase('mdTools', count),
    attachmentFailed: (reason: string) => phrase('mdAttachmentFailed', reason),
    unreadable: (kind: string) => phrase('mdUnreadable', kind),
    branch: (number: number, fork: { branch: number; position: number } | null) => {
      if (fork === null) return phrase('mdBranchFromStart', number);
      if (fork.branch === 1) return phrase('mdBranchAfter', number, fork.position);
      return phrase('mdBranchAfterIn', number, fork.position, fork.branch);
    },
    selection: (chosen: number, total: number) => phrase('mdSelection', chosen, total),
  };
  return { ...words, ...phrases } as RenderLabels;
}

/** The short code behind a failure, when the error carries one. */
function failureCode(error: unknown): string {
  if (error instanceof DownloadInterruptedError || error instanceof FileWriteError) {
    return error.reason;
  }
  return error instanceof HttpError ? `HTTP_${error.status}` : '';
}

/** Failure codes, tried in order; the first pattern found in the code picks the wording. */
const FAILURE_WORDING: [RegExp, string][] = [
  [/^SIGNIN_PAGE$/, 'failSignInPage'],
  [/^INCOMPLETE$/, 'failIncomplete'],
  [/FORBIDDEN|HTTP_401|HTTP_403/, 'failForbidden'],
  [/BAD_CONTENT|HTTP_404/, 'failNotFound'],
  [/^NETWORK_|SERVER_FAILED|HTTP_5/, 'failNetwork'],
];

/** What to tell the user about a file that could not be saved. */
export function describeFailure(error: unknown): string {
  if (error === 'unavailable') return t('failUnavailable');
  const code = failureCode(error);
  const known = FAILURE_WORDING.find(([pattern]) => pattern.test(code));
  if (known) return t(known[1]);
  if (code.startsWith('FILE_')) return phrase('failFile', code);
  const detail = code || (error instanceof Error ? error.message : String(error));
  return phrase('failOther', detail);
}

/** Report words that are fixed text, in the order the report lists them. */
const REPORT_WORDS = [
  ['started', 'reportStarted'],
  ['finished', 'reportFinished'],
  ['cancelled', 'reportCancelled'],
  ['errors', 'reportErrors'],
  ['warnings', 'reportWarnings'],
  ['skipped', 'reportSkipped'],
  ['notReached', 'reportNotReached'],
  ['saved', 'reportSaved'],
  ['takeout', 'reportTakeout'],
  ['incomplete', 'reportIncomplete'],
] as const;

/** The words of the bulk-export report. */
export function reportLabels(): ReportLabels {
  const takeoutPage = chrome.runtime.getURL('src/ui/takeout/index.html');
  const words = Object.fromEntries(
    REPORT_WORDS.map(([field, key]) => [
      field,
      field === 'takeout' ? phrase(key, takeoutPage) : t(key),
    ]),
  );
  return {
    title: (platform: string) => phrase('reportTitle', platform),
    ...words,
    summary: ({ done, warning, error, skipped, total }) =>
      phrase('reportSummary', done + warning, warning, error, skipped, total),
    stopped: (reason: string) => phrase('reportStopped', reason),
    failedFiles: (count: number) => phrase('reportFailedFiles', count),
    moreFiles: (count: number) => phrase('failedFilesMore', count),
  } as ReportLabels;
}
