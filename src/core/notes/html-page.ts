/** A note's Markdown as one self-contained web page. */
import { Marked } from 'marked';
import { PAGE_CSS } from './fixed-texts';
import { hasScheme, safeHref, splitBody, splitNote } from './page-source';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => ENTITIES[char] as string);
}

const PICTURE_PATH = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i;

const titleAttribute = (title: string | null | undefined) =>
  title ? ` title="${escapeHtml(title)}"` : '';

/** Marked, set up so raw HTML is shown as text and only safe links stay links. */
const converter = new Marked({
  gfm: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const label = this.parser.parseInline(tokens);
      const target = safeHref(href);
      if (!target) return label;
      const safe = escapeHtml(target);
      const attributes = titleAttribute(title);
      const file = target.split(/[?#]/, 1)[0] as string;
      if (!hasScheme(target) && PICTURE_PATH.test(file)) {
        const picture = `<img src="${safe}" alt="${escapeHtml(label)}" loading="lazy">`;
        return `<a href="${safe}"${attributes}>${picture}</a>`;
      }
      return `<a href="${safe}"${attributes}>${label}</a>`;
    },
    image({ href, title, text }) {
      const target = safeHref(href);
      if (!target) return escapeHtml(text);
      return `<img src="${escapeHtml(target)}" alt="${escapeHtml(text)}"${titleAttribute(title)} loading="lazy">`;
    },
  },
});

const toHtml = (markdown: string): string => converter.parse(markdown, { async: false });

function propertiesTable(rows: [string, string][]): string {
  const lines = rows.map(
    ([key, value]) => `<tr><td>${escapeHtml(key)}</td><td>${escapeHtml(value)}</td></tr>`,
  );
  return `<table class="properties">${lines.join('')}</table>\n`;
}

/** The note as an HTML document titled `title`. */
export function renderHtml(markdown: string, title: string): string {
  const { rows, body } = splitNote(markdown);
  const pieces = splitBody(body).map((piece) => {
    if (piece.kind === 'plain') return toHtml(piece.text);
    const heading = converter.parseInline(piece.title, { async: false });
    return `<details class="callout ${escapeHtml(piece.type)}"><summary>${heading}</summary>\n${toHtml(piece.inner)}</details>`;
  });
  const content = (rows ? propertiesTable(rows) : '') + pieces.join('\n');
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${PAGE_CSS}</style>`,
    '</head>',
    '<body>',
    '<main>',
    content,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
