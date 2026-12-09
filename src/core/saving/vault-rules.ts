/**
 * What the extension needs to know about an Obsidian vault: where it keeps attachments,
 * how it writes links, and small path helpers. All pure; the vault's `app.json` text
 * is read elsewhere and passed in.
 */

/** Where Obsidian is set up to keep attachments. */
export type AttachmentPlace =
  /** The vault root (Obsidian's default): use the extension's own `files/` folder instead. */
  | { kind: 'chat' }
  /** `./`: in the note's folder. */
  | { kind: 'beside' }
  /** `./<dir>`: a sub folder of the note's folder. */
  | { kind: 'beside-sub'; dir: string }
  /** `<dir>`: one folder of the vault, with a folder per chat inside it. */
  | { kind: 'shared'; dir: string };

export interface VaultRules {
  /** The vault's name (its folder's name), as `obsidian://open` wants it. */
  name: string;
  attachments: AttachmentPlace;
  /** Wikilinks `[[…]]` when true, Markdown links when false. */
  wiki: boolean;
  /** Only `relative` writes a relative path; the others write a path from the vault root. */
  linkFormat: 'shortest' | 'relative' | 'absolute';
}

/** The usable parts of a path: trimmed, with empty parts, `.` and `..` dropped. */
const usableParts = (path: string): string[] =>
  path.split('/').flatMap((part) => {
    const word = part.trim();
    return ['', '.', '..'].includes(word) ? [] : [word];
  });

function placeOf(setting: string): AttachmentPlace {
  const text = setting.trim();
  const inNoteFolder = text.startsWith('./');
  const dir = usableParts(inNoteFolder ? text.slice(2) : text).join('/');
  if (text === '.') return { kind: 'beside' };
  if (!dir) return { kind: inNoteFolder ? 'beside' : 'chat' };
  return inNoteFolder ? { kind: 'beside-sub', dir } : { kind: 'shared', dir };
}

function readConfig(appJson: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(appJson || 'null');
    return typeof parsed === 'object' && parsed ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const LINK_FORMATS = ['relative', 'absolute'] as const;

/** The vault's rules from the text of `.obsidian/app.json` (null or junk: the defaults). */
export function parseVaultRules(name: string, appJson: string | null): VaultRules {
  const { attachmentFolderPath, useMarkdownLinks, newLinkFormat } = readConfig(appJson);
  return {
    name,
    attachments: placeOf(typeof attachmentFolderPath === 'string' ? attachmentFolderPath : ''),
    wiki: useMarkdownLinks !== true,
    linkFormat: LINK_FORMATS.find((format) => format === newLinkFormat) ?? 'shortest',
  };
}

/** Wikilink-safe name: `# ^ [ ] |` would point at headings or break an embed. */
export const vaultSafeName = (name: string): string =>
  Array.from(name, (letter) => ('#^[]|'.includes(letter) ? '_' : letter)).join('');

/** The path from folder `fromDir` to the file `to` (both relative to the vault root). */
export function relativePath(fromDir: string, to: string): string {
  const from = usableParts(fromDir);
  const target = usableParts(to);
  // The file name (the last part of `to`) is never a shared folder.
  const folders = target.slice(0, -1);
  const split = from.findIndex((part, i) => part !== folders[i]);
  const shared = split < 0 ? from.length : split;
  return [...from.slice(shared).fill('..'), ...target.slice(shared)].join('/');
}

const IMAGE_ENDINGS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif'];

export const isImagePath = (path: string): boolean =>
  IMAGE_ENDINGS.some((ending) => path.toLowerCase().endsWith(ending));

/** Everything before the last `/`; empty when there is none to speak of. */
export const dirOf = (path: string): string => path.split('/').slice(0, -1).join('/');

/** A link that opens the file in Obsidian. */
export function obsidianUri(vault: string, path: string): string {
  return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(path)}`;
}
