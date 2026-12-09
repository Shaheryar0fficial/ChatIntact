/**
 * Re-saving a note into a vault: what the user added to the old copy (extra properties,
 * extra tags, and their own text below the keep line) is carried into the new one.
 */

/** The text a saved note carries to mark where the user's own writing begins. */
export const KEEP_MARK = '%% chatintact:keep';

export function keepLine(explanation: string): string {
  return `${KEEP_MARK} ${explanation} %%`;
}

/** A line that is the mark, a word boundary, anything, and a closing `%%` ending the line. */
const KEEP_LINE = /^%% chatintact:keep\b.*%%[ \t]*$/m;

/** Where the keep line ends in `text`, or null when there is none. */
function endOfKeepLine(text: string): number | null {
  const found = KEEP_LINE.exec(text);
  return found ? found.index + found[0].length : null;
}

/* ------------------------------------------------------------- properties */

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** A property and the lines that belong to it (indented values, list items, comments…). */
interface Block {
  key: string;
  lines: string[];
}

function toBlocks(properties: string): Block[] {
  const blocks: Block[] = [];
  for (const line of properties.split(/\r?\n/)) {
    const startsKey = line !== '' && !/^[\s#]/.test(line) && line.includes(':');
    if (startsKey) blocks.push({ key: line.slice(0, line.indexOf(':')).trim(), lines: [line] });
    else blocks.at(-1)?.lines.push(line);
  }
  return blocks;
}

/** The tags a `tags` block lists, inline (`[a, b]`, `a`) or as a `- item` list. */
function tagsOf(block: Block): string[] {
  const first = block.lines[0] ?? '';
  const inline = first.slice(first.indexOf(':') + 1).trim();
  let raw: string[];
  if (inline.startsWith('[')) raw = inline.replace(/^\[/, '').replace(/\]$/, '').split(',');
  else if (inline !== '') raw = [inline];
  else {
    raw = block.lines.slice(1).flatMap((line) => /^\s*-\s+(.*)$/.exec(line)?.slice(1) ?? []);
  }
  return raw
    .map((tag) => tag.trim().replace(/^["']/, '').replace(/["']$/, ''))
    .filter((tag) => tag !== '');
}

function mergeProperties(fresh: string, existing: string): string | null {
  const freshMatter = FRONT_MATTER.exec(fresh);
  const oldMatter = FRONT_MATTER.exec(existing);
  if (!freshMatter || !oldMatter) return null;
  const freshBlocks = toBlocks(freshMatter[1] ?? '');
  const oldBlocks = toBlocks(oldMatter[1] ?? '');
  const oldTags = oldBlocks.find((block) => block.key === 'tags');
  const taken = new Set(freshBlocks.map((block) => block.key));

  const lines = freshBlocks.flatMap((block) => {
    if (block.key !== 'tags' || !oldTags) return block.lines;
    const all = new Set([...tagsOf(block), ...tagsOf(oldTags)]);
    return [`tags: [${[...all].join(', ')}]`];
  });
  for (const block of oldBlocks) if (!taken.has(block.key)) lines.push(...block.lines);

  return `---\n${lines.join('\n')}\n---\n${fresh.slice(freshMatter[0].length)}`;
}

/* ------------------------------------------------------------ the user's text */

/**
 * The fresh note, with what the user added to the note it replaces: their extra
 * properties and tags, and everything they wrote after the keep line.
 */
export function mergeNote(fresh: string, existing: string | null): string {
  if (!existing) return fresh;
  const note = mergeProperties(fresh, existing) ?? fresh;

  const oldEnd = endOfKeepLine(existing);
  const newEnd = endOfKeepLine(note);
  if (oldEnd === null || newEnd === null) return note;

  const own = existing.slice(oldEnd).replace(/^(?:\r\n|\n)/, '');
  if (own.trim() === '') return note;
  return `${note.slice(0, newEnd)}\n${own.trimEnd()}\n`;
}
