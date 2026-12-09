/**
 * Download links for files in a Gemini chat: uploads and generated images.
 *
 * Two things decide whether Google hands over a file:
 *
 * 1. **The Google account.** A user signed in to several accounts opens a chat at
 *    `/u/<n>/app/…`. Upload links do not say which account they belong to, and
 *    without `authuser=<n>` Google checks them against the first account and
 *    answers 403. Every link therefore names the account of the chat.
 * 2. **The size.** A bare `lh3.googleusercontent.com` link gives a 512 px preview.
 *    `=d` asks for the file as it was uploaded, `=s0` for the full size.
 *
 * The first link is the best one; the fallbacks are tried in order if it fails.
 */

const LH3 = /^https:\/\/lh3\.googleusercontent\.com\//;

export interface FileLinks {
  url: string;
  fallbacks: string[];
}

/** `/u/1` -> 1, '' -> 0. */
export function authUserOf(accountPrefix: string): number {
  const m = /^\/u\/(\d+)$/.exec(accountPrefix);
  return m ? Number(m[1]) : 0;
}

/** The link with `authuser=<n>` set, for any account but the first. */
export function withAuthUser(url: string, authUser: number): string {
  if (!authUser) return url;
  try {
    const u = new URL(url);
    u.searchParams.set('authuser', String(authUser));
    return u.toString();
  } catch {
    return url;
  }
}

/** The lh3 link without its size option (`=w512`, `=s0-rj`, `=d`…). */
function lh3Base(url: string): string {
  const u = new URL(url);
  u.search = '';
  u.pathname = u.pathname.replace(/=[^/]*$/, '');
  return u.toString();
}

/**
 * A file attached from Google Drive comes as a link to Drive's page for it
 * (`drive.google.com/open?id=…` or `/file/d/<id>/…`), which answers with a web page,
 * not the file. Drive's download link for the same id gives the file.
 */
export function driveDownloadLink(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.host !== 'drive.google.com') return null;
    const id = u.searchParams.get('id') ?? /^\/file\/d\/([^/]+)/.exec(u.pathname)?.[1];
    if (!id) return null;
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download`;
  } catch {
    return null;
  }
}

/** The links to try for one file, best first, all for the chat's account. */
export function fileLinks(url: string, authUser: number): FileLinks {
  const drive = driveDownloadLink(url);
  if (drive) url = drive;
  const variants = LH3.test(url)
    ? (() => {
        const base = lh3Base(url);
        return [`${base}=d`, `${base}=s0`, url];
      })()
    : [url];
  const links = [...new Set(variants.map((v) => withAuthUser(v, authUser)))];
  // For an account other than the first, the link without the account is a last
  // resort: it works when Google has the right account selected by itself.
  if (authUser) {
    for (const v of variants) if (!links.includes(v)) links.push(v);
  }
  const [first, ...fallbacks] = links;
  return { url: first ?? url, fallbacks };
}
