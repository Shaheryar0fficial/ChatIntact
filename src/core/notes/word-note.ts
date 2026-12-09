/** A note's Markdown as a Word document, written with marked's tokens. */
import { Lexer, type Token, type Tokens } from 'marked';
import { pictureDimensions } from '../images/sniff';
import { hasScheme, safeHref, splitBody, splitNote, type Row } from './page-source';
import { packWord, type MediaFile, type NumberedList, type Relation } from './word-package';
import { decodeEntities, run, xml, type RunStyle } from './word-text';

/** Looks up the bytes of the image saved for a link in the note. */
export type DocxImages = (href: string) => Uint8Array | undefined | null;

/** Image types Word can show, by file extension, and the extension to store them under. */
const WORD_IMAGE_TYPES = new Map([
  ['png', 'png'],
  ['jpg', 'jpeg'],
  ['jpeg', 'jpeg'],
  ['gif', 'gif'],
]);

const extensionOf = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

/** Whether Word can show a file of this name. */
export function embedsInWord(path: string): boolean {
  // `in` on a plain object on purpose: names every object has (like `constructor`) count too.
  return extensionOf(path) in { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif' };
}

interface Context {
  frame?: 'Quote' | 'Callout';
  list?: { num: number; level: number };
}

const EMU_PER_PIXEL = 9525;
const MAX_WIDTH_EMU = 6120000;
const MAX_HEIGHT_EMU = 9000000;

const quotedFrame = (context: Context): Context => (context.frame ? { frame: context.frame } : {});

class WordWriter {
  readonly relations: Relation[] = [];
  readonly media: MediaFile[] = [];
  readonly lists: NumberedList[] = [];
  private pictures = 0;

  constructor(private readonly images: DocxImages) {}

  private relate(type: string, target: string, external: boolean): string {
    const id = `rId${10 + this.relations.length}`;
    this.relations.push({ id, type, target, external });
    return id;
  }

  /** A picture for a link whose file is saved next to the note, or null. */
  private picture(href: string, alt: string): string | null {
    const target = safeHref(href);
    if (!target || hasScheme(target)) return null;
    const path = target.split(/[?#]/, 1)[0] as string;
    const stored = WORD_IMAGE_TYPES.get(extensionOf(path));
    if (!stored) return null;

    let bytes: Uint8Array | undefined | null;
    try {
      bytes = this.images(decodeURI(path));
    } catch {
      bytes = this.images(path);
    }
    if (!bytes) return null;

    const id = ++this.pictures;
    const name = `image${id}.${stored}`;
    const size = pictureDimensions(bytes);
    const usable = (n: number | undefined) => n !== undefined && n > 0 && n < 30000;
    const [width, height] =
      size && usable(size.width) && usable(size.height) ? [size.width, size.height] : [640, 480];
    this.media.push({ name, bytes });
    const rid = this.relate('image', `media/${name}`, false);

    const wide = width * EMU_PER_PIXEL;
    const tall = height * EMU_PER_PIXEL;
    const shrink = Math.min(1, MAX_WIDTH_EMU / wide, MAX_HEIGHT_EMU / tall);
    const cx = Math.round(wide * shrink);
    const cy = Math.round(tall * shrink);
    return (
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${id}" name="Picture ${id}" descr="${xml(alt)}"/>` +
      `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
      `<pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>` +
      `</wp:inline></w:drawing></w:r>`
    );
  }

  inline(tokens: Token[], style: RunStyle = {}): string {
    return tokens.map((token) => this.inlineToken(token, style)).join('');
  }

  private inlineToken(token: Token, style: RunStyle): string {
    switch (token.type) {
      case 'strong':
        return this.inline((token as Tokens.Strong).tokens, { ...style, bold: true });
      case 'em':
        return this.inline((token as Tokens.Em).tokens, { ...style, italic: true });
      case 'del':
        return this.inline((token as Tokens.Del).tokens, { ...style, strike: true });
      case 'codespan':
        return run((token as Tokens.Codespan).text, { ...style, code: true });
      case 'br':
        return '<w:r><w:br/></w:r>';
      case 'link': {
        const link = token as Tokens.Link;
        const shown = this.picture(link.href, link.text);
        if (shown) return shown;
        const target = safeHref(link.href);
        const label = this.inline(link.tokens, target ? { ...style, link: true } : style);
        if (!target) return label;
        const rid = this.relate('hyperlink', target, true);
        return `<w:hyperlink r:id="${rid}">${label}</w:hyperlink>`;
      }
      case 'image': {
        const image = token as Tokens.Image;
        return this.picture(image.href, image.text) ?? run(image.text, style);
      }
      case 'checkbox':
        return run((token as Tokens.Checkbox).checked ? '☑ ' : '☐ ', style);
      case 'text': {
        const text = token as Tokens.Text;
        return text.tokens
          ? this.inline(text.tokens, style)
          : run(decodeEntities(text.text), style);
      }
      default:
        return run(decodeEntities((token as { text?: string }).text ?? ''), style);
    }
  }

  private paragraph(content: string, context: Context, style?: string, extra = ''): string {
    const chosen = style ?? context.frame;
    const properties =
      (chosen ? `<w:pStyle w:val="${chosen}"/>` : '') +
      (context.list
        ? `<w:numPr><w:ilvl w:val="${context.list.level}"/><w:numId w:val="${context.list.num}"/></w:numPr>`
        : '') +
      extra;
    return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}${content}</w:p>`;
  }

  blocks(tokens: Token[], context: Context = {}, inItem = false): string {
    const plain = quotedFrame(context);
    const indent =
      inItem && context.list ? `<w:ind w:left="${720 * (context.list.level + 1)}"/>` : '';
    return tokens
      .map((token) => {
        switch (token.type) {
          case 'heading': {
            const heading = token as Tokens.Heading;
            return this.paragraph(
              this.inline(heading.tokens),
              plain,
              `Heading${Math.min(heading.depth, 6)}`,
            );
          }
          case 'paragraph':
            return this.paragraph(
              this.inline((token as Tokens.Paragraph).tokens),
              plain,
              undefined,
              indent,
            );
          case 'text': {
            const text = token as Tokens.Text;
            return this.paragraph(this.inline(text.tokens ?? [token]), plain, undefined, indent);
          }
          case 'code':
            return this.paragraph(run((token as Tokens.Code).text, {}), plain, 'Code', indent);
          case 'blockquote':
            return this.blocks(
              (token as Tokens.Blockquote).tokens,
              { ...context, frame: context.frame ?? 'Quote' },
              inItem,
            );
          case 'list':
            return this.list(token as Tokens.List, context);
          case 'table':
            return this.table(token as Tokens.Table, context);
          case 'hr':
            return this.paragraph('', plain, 'Rule');
          case 'html':
            return this.paragraph(
              run((token as Tokens.HTML).text.trim(), {}),
              plain,
              undefined,
              indent,
            );
          default:
            return '';
        }
      })
      .join('');
  }

  private list(token: Tokens.List, context: Context): string {
    const level = context.list ? context.list.level + 1 : 0;
    this.lists.push({ ordered: token.ordered, start: Number(token.start) || 1 });
    const inList: Context = { ...context, list: { num: this.lists.length, level } };
    return token.items
      .map((item) => {
        if (item.tokens.length === 0) return this.paragraph('', inList);
        let lead = '';
        let first = true;
        const out: string[] = [];
        for (const part of item.tokens) {
          if ((part as { type: string }).type === 'checkbox') {
            lead += this.inline([part]);
          } else if (first && (part.type === 'text' || part.type === 'paragraph')) {
            const inner = (part as Tokens.Text).tokens ?? [part];
            out.push(this.paragraph(lead + this.inline(inner), inList));
            first = false;
          } else {
            if (first) {
              out.push(this.paragraph(lead, inList));
              first = false;
            }
            out.push(this.blocks([part], inList, true));
          }
        }
        return out.join('');
      })
      .join('');
  }

  private table(token: Tokens.Table, context: Context): string {
    const inFrame = quotedFrame(context);
    const alignment = (column: number) => {
      const align = token.align[column];
      return align
        ? `<w:jc w:val="${align === 'center' || align === 'right' ? align : 'left'}"/>`
        : '';
    };
    const row = (cells: Tokens.TableCell[], header: boolean) =>
      '<w:tr>' +
      (header ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
      cells
        .map((cell, column) => {
          const content = this.inline(cell.tokens, header ? { bold: true } : {});
          return (
            '<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>' +
            this.paragraph(content, inFrame, undefined, alignment(column)) +
            '</w:tc>'
          );
        })
        .join('') +
      '</w:tr>';
    return (
      '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr>' +
      row(token.header, true) +
      token.rows.map((cells) => row(cells, false)).join('') +
      '</w:tbl><w:p></w:p>'
    );
  }

  callout(title: string, inner: string): string {
    const heading = this.paragraph(
      this.inline(new Lexer().inlineTokens(title)),
      {},
      'CalloutTitle',
    );
    return heading + this.blocks(new Lexer({ gfm: true }).lex(inner), { frame: 'Callout' });
  }
}

function propertiesTable(rows: Row[]): string {
  if (rows.length === 0) return '';
  const cell = (text: string) =>
    '<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr><w:p><w:pPr><w:pStyle w:val="Property"/></w:pPr>' +
    `${run(text, {})}</w:p></w:tc>`;
  const lines = rows.map(([key, value]) => `<w:tr>${cell(key)}${cell(value)}</w:tr>`);
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblLook w:val="0000"/></w:tblPr>' +
    `${lines.join('')}</w:tbl><w:p></w:p>`
  );
}

/** The note's Markdown as the bytes of a .docx file; `images` supplies saved pictures. */
export function renderDocx(markdown: string, title: string, images: DocxImages): Uint8Array {
  const writer = new WordWriter(images);
  const { rows, body } = splitNote(markdown);
  const parts: string[] = rows ? [propertiesTable(rows)] : [];
  for (const piece of splitBody(body)) {
    parts.push(
      piece.kind === 'callout'
        ? writer.callout(piece.title, piece.inner)
        : writer.blocks(new Lexer({ gfm: true }).lex(piece.text)),
    );
  }
  return packWord({
    title,
    body: parts.join(''),
    relations: writer.relations,
    lists: writer.lists,
    media: writer.media,
  });
}
