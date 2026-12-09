/**
 * Talking to the "Local REST API" plugin of Obsidian (coddingtonbear/obsidian-local-rest-api)
 * as far as saving a chat into a vault needs. Paths are relative to the vault root, and the
 * key is only ever sent to the address the user typed.
 */
import { CodedError } from '../errors/codes';
import { StatusError, type Fetcher } from '../net/fetch-json';

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export class ObsidianRest {
  /** Checks that Obsidian answers and accepts the key. */
  readonly check: () => Promise<void>;
  /** A note's text, or null when there is no such file. */
  readonly readText: (path: string) => Promise<string | null>;
  /**
   * The vault's `app.json`; null when the plugin does not let the extension read it
   * (it refuses its configuration folder unless the user allowed that).
   */
  readonly readConfig: () => Promise<string | null>;
  /** Creates or replaces a file. */
  readonly write: (path: string, body: Blob) => Promise<void>;
  /** Deletes a file (Obsidian trashes it as the user's settings say); a missing file is fine. */
  readonly remove: (path: string) => Promise<void>;
  /** Shows a note in Obsidian. */
  readonly open: (path: string) => Promise<void>;

  constructor(address: string, key: string, fetcher: Fetcher = (url, init) => fetch(url, init)) {
    const base = address.trim().replace(/\/+$/, '');
    const vaultUrl = (path: string) => `${base}/vault/${encodePath(path)}`;
    const refused = () =>
      new CodedError('obsidian-key', `The Local REST API refused the key (${base})`);

    /** Every request goes through here: adds the key, and turns the usual failures into codes. */
    const ask = async (url: string, init: RequestInit = {}): Promise<Response> => {
      const headers = { ...(init.headers as Record<string, string> | undefined) };
      headers.authorization = `Bearer ${key}`;
      const response = await fetcher(url, { ...init, headers }).catch((problem: unknown) => {
        const why = problem instanceof Error ? problem.message : String(problem);
        throw new CodedError('obsidian-offline', `No answer from ${base}: ${why}`);
      });
      if (response.status === 401) throw refused();
      return response;
    };
    /** Sends a request and fails with the status unless the answer is fine (or `also` allows it). */
    const expectOk = async (url: string, init?: RequestInit, also?: number) => {
      const response = await ask(url, init);
      if (!response.ok && response.status !== also) throw new StatusError(response.status, url);
    };

    this.check = async () => {
      const response = await ask(`${base}/`);
      if (!response.ok) throw new StatusError(response.status, base);
      const info: unknown = await response.json().catch(() => null);
      const signedIn = (info as { authenticated?: unknown } | null)?.authenticated === true;
      if (typeof info !== 'object' || !signedIn) throw refused();
    };
    this.readText = async (path) => {
      const url = vaultUrl(path);
      const response = await ask(url, { headers: { accept: 'text/markdown' } });
      if (response.status === 404) return null;
      if (response.ok) return response.text();
      throw new StatusError(response.status, url);
    };
    this.readConfig = () =>
      this.readText('.obsidian/app.json').catch((problem: unknown) => {
        if (problem instanceof StatusError) return null;
        throw problem;
      });
    this.write = (path, body) =>
      expectOk(vaultUrl(path), {
        method: 'PUT',
        headers: { 'content-type': body.type || 'application/octet-stream' },
        body,
      });
    this.remove = (path) => expectOk(vaultUrl(path), { method: 'DELETE' }, 404);
    this.open = (path) => expectOk(`${base}/open/${encodePath(path)}`, { method: 'POST' });
  }
}

/** The host permission an address needs (ports are not part of a match pattern), or null. */
export function originPattern(address: string): string | null {
  try {
    const { protocol, hostname } = new URL(address.trim());
    return /^https?:$/.test(protocol) ? `${protocol}//${hostname}/*` : null;
  } catch {
    return null;
  }
}
