import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadInterruptedError } from '../../src/background/downloader';
import { FileWriteError } from '../../src/core/saving/blob-fetch';
import { StatusError } from '../../src/core/net/fetch-json';
import { describeFailure, duration, renderLabels, reportLabels } from '../../src/core/notes/labels';

/** Wording stand-in: the key, then every substitution. */
function stubChrome() {
  vi.stubGlobal('chrome', {
    i18n: {
      getMessage: (key: string, subs?: string | string[]) =>
        [key, ...(subs === undefined ? [] : Array.isArray(subs) ? subs : [subs])].join('|'),
    },
    runtime: { getURL: (path: string) => `chrome-extension://id/${path}` },
  });
}

beforeEach(stubChrome);
afterEach(() => vi.unstubAllGlobals());

describe('duration', () => {
  it('counts seconds, then minutes and seconds', () => {
    expect(duration(0.2)).toBe('mdSeconds|1');
    expect(duration(59.4)).toBe('mdSeconds|59');
    expect(duration(125)).toBe('mdMinutesSeconds|2|5');
    expect(duration(-5)).toBe('mdSeconds|1');
    expect(duration(NaN)).toBe('mdMinutesSeconds|NaN|NaN');
  });
});

describe('renderLabels', () => {
  const make = () => renderLabels('gemini');

  it('fills the plain words', () => {
    const labels = make();
    expect(labels.user).toBe('mdUser');
    expect(labels.assistant).toBe('Gemini');
    expect(labels.untitled).toBe('untitledChat');
    expect(labels.keepNotes).toBe('mdKeepNotes');
  });

  it('builds phrases', () => {
    const labels = make();
    expect(labels.thinkingFor(90)).toBe('mdThinkingFor|mdMinutesSeconds|1|30');
    expect(labels.webSearch('cats')).toBe('mdWebSearch|cats');
    expect(labels.webSearch('')).toBe('mdWebSearchNoQuery');
    expect(labels.tools(3)).toBe('mdTools|3');
    expect(labels.attachmentFailed('why')).toBe('mdAttachmentFailed|why');
    expect(labels.unreadable('chart')).toBe('mdUnreadable|chart');
    expect(labels.selection(2, 9)).toBe('mdSelection|2|9');
    expect(labels.branch(2, null)).toBe('mdBranchFromStart|2');
    expect(labels.branch(3, { branch: 1, position: 4 })).toBe('mdBranchAfter|3|4');
    expect(labels.branch(4, { branch: 2, position: 1 })).toBe('mdBranchAfterIn|4|1|2');
  });
});

describe('describeFailure', () => {
  it.each([
    ['unavailable', 'failUnavailable'],
    [new DownloadInterruptedError('SIGNIN_PAGE'), 'failSignInPage'],
    [new FileWriteError('INCOMPLETE'), 'failIncomplete'],
    [new StatusError(403, 'u'), 'failForbidden'],
    [new FileWriteError('FORBIDDEN_X'), 'failForbidden'],
    [new StatusError(404, 'u'), 'failNotFound'],
    [new FileWriteError('BAD_CONTENT'), 'failNotFound'],
    [new StatusError(503, 'u'), 'failNetwork'],
    [new FileWriteError('NETWORK_STALLED'), 'failNetwork'],
    [new FileWriteError('FILE_QuotaExceeded'), 'failFile|FILE_QuotaExceeded'],
    [new StatusError(418, 'u'), 'failOther|HTTP_418'],
    [new Error('boom'), 'failOther|boom'],
    [null, 'failOther|null'],
    [{}, 'failOther|[object Object]'],
  ])('%s', (error, expected) => {
    expect(describeFailure(error)).toBe(expected);
  });
});

describe('reportLabels', () => {
  it('has the report words and phrases', () => {
    const labels = reportLabels();
    expect(labels.started).toBe('reportStarted');
    expect(labels.takeout).toBe('reportTakeout|chrome-extension://id/src/ui/takeout/index.html');
    expect(
      labels.summary({ total: 9, done: 4, warning: 2, error: 1, skipped: 1, pending: 1 }),
    ).toBe('reportSummary|6|2|1|1|9');
    expect(labels.title('Claude')).toBe('reportTitle|Claude');
    expect(labels.stopped('x')).toBe('reportStopped|x');
    expect(labels.failedFiles(2)).toBe('reportFailedFiles|2');
    expect(labels.moreFiles(5)).toBe('failedFilesMore|5');
  });
});
