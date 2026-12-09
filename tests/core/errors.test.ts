import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodedError, errorCode, isUserOutcome, userMessage } from '../../src/core/errors/codes';
import { codeText, errorText } from '../../src/core/errors/wording';
import { errorMessage, log } from '../../src/core/locale/console-log';
import { locationLabel } from '../../src/core/locale/place-label';
import { t } from '../../src/core/locale/translate';

/** A tiny dictionary: `$1` is filled from the substitutions. */
const WORDS: Record<string, string> = {
  greet: 'Hi $1',
  error_failed: 'Went wrong: $1',
  error_format_changed_at: 'Layout moved: $1',
  error_rate_limited: 'Slow down',
  error_folder_not_chosen: 'Pick a folder',
  savedToDownloads: 'In Downloads',
  savedToFolder: 'In $1',
  savedToArchive: 'Inside $1',
  savedTo: 'Saved',
  savedToObsidian: 'In the vault',
};

beforeEach(() => {
  vi.stubGlobal('chrome', {
    i18n: {
      getMessage: (key: string, subs?: string | string[]) => {
        const list = subs === undefined ? [] : ([] as string[]).concat(subs);
        return (WORDS[key] ?? '').replace(/\$(\d)/g, (_, n: string) => list[Number(n) - 1] ?? '');
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('CodedError', () => {
  it('is an Error carrying its code', () => {
    const e = new CodedError('busy', 'try later');
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('CodedError');
    expect(e.code).toBe('busy');
    expect(e.message).toBe('try later');
  });
});

describe('errorCode', () => {
  it('reads a text code from anything', () => {
    expect(errorCode(new CodedError('not-a-chat', 'x'))).toBe('not-a-chat');
    expect(errorCode({ code: 'whatever-else' })).toBe('whatever-else');
    expect(errorCode(Object.assign(new Error('e'), { code: '' }))).toBe('');
  });
  it('falls back to failed', () => {
    for (const odd of [null, undefined, 3, 'text', { code: 4 }, { code: null }, new Error('x')]) {
      expect(errorCode(odd)).toBe('failed');
    }
  });
});

describe('userMessage', () => {
  it('drops request addresses', () => {
    expect(userMessage(new Error('HTTP 502 for https://site.test/api/x now'))).toBe('HTTP 502 now');
    expect(userMessage(new Error('a for http://one.test b for https://two.test'))).toBe('a b');
  });
  it('keeps an address without a single leading " for "', () => {
    expect(userMessage(new Error('for https://x.test'))).toBe('for https://x.test');
    expect(userMessage(new Error('got 404 for  https://x.test'))).toBe(
      'got 404 for  https://x.test',
    );
  });
  it('turns other values into text', () => {
    expect(userMessage('plain')).toBe('plain');
    expect(userMessage(12)).toBe('12');
    expect(userMessage(null)).toBe('null');
    expect(userMessage({ message: 'not an Error' })).toBe('[object Object]');
  });
});

describe('isUserOutcome', () => {
  it('knows the codes the user caused', () => {
    expect(isUserOutcome('save-cancelled')).toBe(true);
    expect(isUserOutcome('platform-access')).toBe(true);
    expect(isUserOutcome('folder-permission')).toBe(true);
    expect(isUserOutcome('rate-limited')).toBe(false);
    expect(isUserOutcome('failed')).toBe(false);
  });
});

describe('wording', () => {
  it('t fills in and falls back to the key', () => {
    expect(t('greet', 'Sam')).toBe('Hi Sam');
    expect(t('greet', ['Ada'])).toBe('Hi Ada');
    expect(t('missing_key')).toBe('missing_key');
  });
  it('codeText uses error_ keys with underscores', () => {
    expect(codeText('rate-limited')).toBe('Slow down');
    expect(codeText('folder-not-chosen')).toBe('Pick a folder');
    expect(codeText('obsidian-key')).toBe('error_obsidian_key');
  });
  it('errorText words each kind of failure', () => {
    expect(errorText(new Error('disk full for https://a.test/b'))).toBe('Went wrong: disk full');
    expect(errorText(new CodedError('format-changed', 'no sidebar'))).toBe(
      'Layout moved: no sidebar',
    );
    expect(errorText(new CodedError('rate-limited', 'ignored'))).toBe('Slow down');
  });
  it('locationLabel names each place', () => {
    expect(locationLabel({ kind: 'downloads', path: 'a' })).toBe('In Downloads');
    expect(locationLabel({ kind: 'folder', folder: 'Notes', path: 'a' })).toBe('In Notes');
    expect(locationLabel({ kind: 'archive', archive: 'x.zip', path: 'a' })).toBe('Inside x.zip');
    expect(locationLabel({ kind: 'absolute', path: '/a' })).toBe('Saved');
    expect(locationLabel({ kind: 'obsidian', path: 'a' })).toBe('In the vault');
  });
});

describe('logging', () => {
  it('tags every line', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    log.warn('careful', 3);
    expect(spy).toHaveBeenCalledWith('[chatintact]', 'careful', 3);
    spy.mockRestore();
  });
  it('errorMessage', () => {
    expect(errorMessage(new TypeError('bad'))).toBe('bad');
    expect(errorMessage(undefined)).toBe('undefined');
  });
});
