/** Rendering and writing the "From Google Takeout" section appended to Markdown and HTML notes. */
import { escapeLinkText, linkTarget } from '../../render/markdown';
import { minuteAt } from './clock';
import { baseName } from './intake';
import { SECTION_END, SECTION_START, withoutSection } from './markers';
import type { ChatCompletion, SectionLabels } from './types';

const BLOCK_ELEMENTS = new Set([
  'P',
  'DIV',
  'LI',
  'TR',
  'PRE',
  'BLOCKQUOTE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'UL',
  'OL',
  'TABLE',
]);

const SKIP_ELEMENTS = new Set(['SCRIPT', 'STYLE']);

const DOT_SEP = ' \u00b7 ';

function collectDomText(node: Node, out: string[]): void {
  if (node.nodeType === 3) {
    if (node.textContent) out.push(node.textContent);
    return;
  }
  if (node.nodeType !== 1) return;

  const tag = (node as Element).tagName;
  if (SKIP_ELEMENTS.has(tag)) return;
  if (tag === 'BR') {
    out.push('\n');
    return;
  }

  const isBlock = BLOCK_ELEMENTS.has(tag);
  if (isBlock) {
    out.push('\n');
    if (tag === 'LI') out.push('- ');
  }

  for (const child of node.childNodes) {
    collectDomText(child, out);
  }

  if (isBlock && tag !== 'LI') {
    out.push('\n');
  }
}

/** Convert Takeout's answer HTML fragment into clean plain/Markdown-ish text. */
export function htmlText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const pieces: string[] = [];
  for (const child of doc.body.childNodes) {
    collectDomText(child, pieces);
  }
  return pieces
    .join('')
    .replace(/^- \n+/gm, '- ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/(^- .*)\n\n(- )/gm, '$1\n$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toHtmlParagraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

const mdFileLink = (path: string): string =>
  `[${escapeLinkText(baseName(path))}](${linkTarget(path)})`;

const htmlFileLink = (path: string): string =>
  `<a href="${escapeHtml(linkTarget(path))}">${escapeHtml(baseName(path))}</a>`;

/** Build the Markdown Takeout section for one completed chat. */
export function markdownSection(
  completion: ChatCompletion,
  labels: SectionLabels,
  date: string,
  timeZone?: string,
): string {
  const fmtTime = (iso: string): string =>
    minuteAt(new Date(iso), completion.chat.offset, timeZone);
  const blocks: string[] = [SECTION_START, `## ${labels.heading}`, labels.intro(date)];

  if (completion.files.length > 0) {
    blocks.push(`### ${labels.files}`);
    blocks.push(
      completion.files
        .map((file) => `- ${fmtTime(file.time)}${DOT_SEP}${mdFileLink(file.path)}`)
        .join('\n'),
    );
  }

  for (const prompt of completion.prompts) {
    const userBlock: string[] = [`### ${labels.user}${DOT_SEP}${fmtTime(prompt.time)}`];
    if (prompt.text !== '') userBlock.push(prompt.text);
    if (prompt.links.length > 0) {
      const items = prompt.links.map((link) =>
        link.path !== null
          ? `- ${mdFileLink(link.path)}`
          : `- ${link.takeoutName} (${labels.notInTakeout})`,
      );
      userBlock.push(`**${labels.attachments}:**\n${items.join('\n')}`);
    }
    blocks.push(userBlock.join('\n\n'));

    const answer = htmlText(prompt.answer);
    if (answer !== '') {
      blocks.push(`### ${labels.assistant}${DOT_SEP}${fmtTime(prompt.time)}\n\n${answer}`);
    }
  }

  blocks.push(SECTION_END);
  return blocks.join('\n\n');
}

/** Build the HTML Takeout section for one completed chat. */
export function htmlSection(
  completion: ChatCompletion,
  labels: SectionLabels,
  date: string,
  timeZone?: string,
): string {
  const fmtTime = (iso: string): string =>
    minuteAt(new Date(iso), completion.chat.offset, timeZone);
  const lines: string[] = [
    SECTION_START,
    '<section class="takeout">',
    `<h2>${escapeHtml(labels.heading)}</h2>`,
    toHtmlParagraphs(labels.intro(date)),
  ];

  if (completion.files.length > 0) {
    const items = completion.files
      .map((file) => `<li>${fmtTime(file.time)}${DOT_SEP}${htmlFileLink(file.path)}</li>`)
      .join('');
    lines.push(`<h3>${escapeHtml(labels.files)}</h3><ul>${items}</ul>`);
  }

  for (const prompt of completion.prompts) {
    lines.push(`<h3>${escapeHtml(labels.user)}${DOT_SEP}${fmtTime(prompt.time)}</h3>`);
    if (prompt.text !== '') lines.push(toHtmlParagraphs(prompt.text));
    if (prompt.links.length > 0) {
      const items = prompt.links
        .map((link) =>
          link.path !== null
            ? `<li>${htmlFileLink(link.path)}</li>`
            : `<li>${escapeHtml(link.takeoutName)} (${escapeHtml(labels.notInTakeout)})</li>`,
        )
        .join('');
      lines.push(`<p><strong>${escapeHtml(labels.attachments)}:</strong></p><ul>${items}</ul>`);
    }
    const answer = htmlText(prompt.answer);
    if (answer !== '') {
      lines.push(
        `<h3>${escapeHtml(labels.assistant)}${DOT_SEP}${fmtTime(prompt.time)}</h3>${toHtmlParagraphs(answer)}`,
      );
    }
  }

  lines.push('</section>', SECTION_END);
  return lines.join('\n');
}

/** Insert or replace the Takeout section in a Markdown or HTML note's text. */
export function withSection(text: string, section: string, format: 'markdown' | 'html'): string {
  const base = withoutSection(text);
  if (format === 'markdown') {
    return `${base.trimEnd()}\n\n${section}\n`;
  }
  const closingBody = base.lastIndexOf('</body>');
  if (closingBody >= 0) {
    return `${base.slice(0, closingBody)}${section}\n${base.slice(closingBody)}`;
  }
  return `${base}${section}\n`;
}

/** Rewrite each Markdown and HTML note of a chat to include its updated Takeout section. */
export async function writeSections(
  completion: ChatCompletion,
  labels: SectionLabels,
  date: string,
  timeZone?: string,
): Promise<void> {
  const decoder = new TextDecoder();
  for (const note of completion.chat.notes) {
    if (note.format !== 'markdown' && note.format !== 'html') continue;
    const fh = await completion.chat.dir.getFileHandle(note.name);
    const current = decoder.decode(new Uint8Array(await (await fh.getFile()).arrayBuffer()));
    const section =
      note.format === 'markdown'
        ? markdownSection(completion, labels, date, timeZone)
        : htmlSection(completion, labels, date, timeZone);
    const updated = withSection(current, section, note.format);
    const writable = await fh.createWritable();
    await writable.write(updated);
    await writable.close();
  }
}
