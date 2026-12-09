import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OBSIDIAN_HOSTS,
  OPTIONAL_HOSTS,
  hasPlatformAccess,
  optionalHosts,
  requestPlatformAccess,
} from '../../src/core/platforms/permissions';
import { PLATFORM_LABEL, detectPlatform } from '../../src/core/platforms/services';

afterEach(() => vi.unstubAllGlobals());

describe('detectPlatform', () => {
  it('recognises each service', () => {
    expect(detectPlatform('https://claude.ai/new')).toBe('claude');
    expect(detectPlatform('https://gemini.google.com/app/1')).toBe('gemini');
    expect(detectPlatform('https://grok.com/')).toBe('grok');
    expect(detectPlatform('https://chatgpt.com/c/9')).toBe('chatgpt');
    expect(detectPlatform('https://chat.deepseek.com/a')).toBe('deepseek');
    expect(detectPlatform('https://aistudio.google.com/prompts/x')).toBe('aistudio');
  });
  it('ignores case and port', () => {
    expect(detectPlatform('HTTPS://GROK.COM/x')).toBe('grok');
    expect(detectPlatform('https://chatgpt.com:8443/')).toBe('chatgpt');
  });
  it('refuses everything else', () => {
    for (const url of [
      undefined,
      null,
      '',
      'nonsense',
      'http://claude.ai/',
      'https://www.claude.ai/',
      'https://claude.ai.example.test/',
      'https://deepseek.com/',
    ]) {
      expect(detectPlatform(url)).toBeNull();
    }
  });
  it('labels', () => {
    expect(PLATFORM_LABEL.aistudio).toBe('AI Studio');
    expect(Object.keys(PLATFORM_LABEL)).toHaveLength(6);
  });
});

describe('site access', () => {
  it('lists optional hosts only for deepseek', () => {
    expect(Object.keys(OPTIONAL_HOSTS)).toEqual(['deepseek']);
    expect(optionalHosts('deepseek')).toContain('https://files.deepseeksvc.com/*');
    expect(optionalHosts('claude')).toEqual([]);
    expect(OBSIDIAN_HOSTS).toHaveLength(4);
  });

  it('needs no permission call for built-in sites', async () => {
    const contains = vi.fn();
    vi.stubGlobal('chrome', { permissions: { contains, request: contains } });
    await expect(hasPlatformAccess('gemini')).resolves.toBe(true);
    await expect(requestPlatformAccess('gemini')).resolves.toBe(true);
    expect(contains).not.toHaveBeenCalled();
  });

  it('asks Chrome with a copy of the list', async () => {
    const contains = vi.fn(() => Promise.resolve(false));
    const request = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('chrome', { permissions: { contains, request } });
    await expect(hasPlatformAccess('deepseek')).resolves.toBe(false);
    await expect(requestPlatformAccess('deepseek')).resolves.toBe(true);
    const asked = (contains.mock.calls[0] as unknown as [{ origins: string[] }])[0];
    expect(asked.origins).toEqual(OPTIONAL_HOSTS.deepseek);
    expect(asked.origins).not.toBe(OPTIONAL_HOSTS.deepseek);
    expect(request).toHaveBeenCalledOnce();
  });
});
