/** ChatGPT canvases: their file names, their code fences, and the edits older chats replay. */
import type { ChatgptMessage, WritingBlock } from './wire';

/** A name made of letters and digits joined by `-`, at most 60 characters. */
export function slugify(title: string): string {
  const words =
    title
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.join('-').slice(0, 60).replace(/-+$/, '') || 'artifact';
}

/** File extension of each canvas language, written as extension: languages. */
const LANGUAGES_BY_EXTENSION: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  ts: 'typescript',
  jsx: 'react jsx',
  tsx: 'tsx',
  html: 'html',
  css: 'css',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  cs: 'csharp',
  go: 'go',
  rs: 'rust',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  sql: 'sql',
  sh: 'bash shell',
  json: 'json',
  yml: 'yaml',
  md: 'markdown',
};

const EXTENSION_OF = new Map(
  Object.entries(LANGUAGES_BY_EXTENSION).flatMap(([extension, names]) =>
    names.split(' ').map((name): [string, string] => [name, extension]),
  ),
);

/** The language of a canvas of this type; null for plain documents. */
export function canvasLanguage(type: string | null | undefined): string | null {
  const language = (type ?? '').replace(/^code\//, '').toLowerCase();
  const plain = !type || type === 'document' || language === 'code';
  return plain ? null : language;
}

export function canvasExtension(type: string | null | undefined): string {
  const language = canvasLanguage(type);
  if (language !== null) return EXTENSION_OF.get(language) ?? 'txt';
  return type?.startsWith('code') ? 'txt' : 'md';
}

export function canvasFileName(
  title: string | null | undefined,
  type: string | null | undefined,
  version: number | null,
): string {
  const versionMark = version === null ? '' : `-v${version}`;
  return ['canvas-', slugify(title || 'canvas'), versionMark, '.', canvasExtension(type)].join('');
}

/** A document's title: its first line with any text, without heading marks, cut to 60. */
export function canvasTitle(content: string): string {
  const lines = content.split('\n').map((line) => line.replace(/^#+\s*/, '').trim());
  return (lines.find((line) => line !== '') ?? '').slice(0, 60);
}

/** A writing block as Markdown: code in a fence, other documents as they are. */
export function writingBlockText(
  block: WritingBlock | undefined,
  variant: string | null,
  inner: string,
): string {
  const content = block ? block.content : inner;
  const language = canvasLanguage(block?.language ?? (variant === 'document' ? null : variant));
  const fence = '`'.repeat(3);
  return language === null ? content : `${fence}${language}\n${content.trimEnd()}\n${fence}`;
}

export interface CanvasVersion {
  doc: number;
  title: string;
  type: string;
  content: string;
  version: number;
}

type CanvasCall = Record<string, unknown>;

/** The canvas edits older chats made through tool calls, replayed in order. */
export class TextdocReplay {
  /** The newest version of each document, in the order the documents were made. */
  private readonly documents: CanvasVersion[] = [];
  private readonly madeBy = new Map<string, CanvasVersion>();
  private readonly newestOf = new Map<number, string>();

  constructor(path: readonly ChatgptMessage[]) {
    for (const message of path) {
      if (message.content.content_type !== 'code') continue;
      const version = this.versionFrom(message.recipient ?? '', message.content.text ?? '');
      if (version === null) continue;
      this.madeBy.set(message.id, version);
      this.newestOf.set(version.doc, message.id);
    }
  }

  versionOf(messageId: string): CanvasVersion | undefined {
    return this.madeBy.get(messageId);
  }

  isNewest(messageId: string): boolean {
    const doc = this.madeBy.get(messageId)?.doc;
    return doc !== undefined && this.newestOf.get(doc) === messageId;
  }

  private versionFrom(recipient: string, input: string): CanvasVersion | null {
    if (!recipient.startsWith('canmore.')) return null;
    let call: CanvasCall;
    try {
      call = JSON.parse(input) as CanvasCall;
    } catch {
      return null;
    }
    if (call === null || typeof call !== 'object') return null;

    switch (recipient) {
      case 'canmore.create_textdoc':
        return typeof call.content === 'string' ? this.createFrom(call, call.content) : null;
      case 'canmore.update_textdoc':
        return Array.isArray(call.updates) ? this.updateWith(call.updates as unknown[]) : null;
      default:
        return null;
    }
  }

  private createFrom(call: CanvasCall, content: string): CanvasVersion {
    const made: CanvasVersion = {
      doc: this.documents.length,
      title: typeof call.name === 'string' ? call.name : canvasTitle(content),
      type: typeof call.type === 'string' ? call.type : 'document',
      content,
      version: 1,
    };
    this.documents.push(made);
    return made;
  }

  /** Edits the document made last; every call counts as a new version. */
  private updateWith(edits: readonly unknown[]): CanvasVersion | null {
    const last = this.documents.length - 1;
    const before = this.documents[last];
    if (!before) return null;
    const content = edits.reduce<string>((text, edit) => editText(text, edit), before.content);
    return (this.documents[last] = { ...before, content, version: before.version + 1 });
  }
}

/** One edit of an update call: a pattern replaced by literal text; odd edits do nothing. */
function editText(content: string, edit: unknown): string {
  const { pattern, replacement, multiple } = edit as Record<string, unknown>;
  if (typeof pattern !== 'string' || typeof replacement !== 'string') return content;
  try {
    return content.replace(new RegExp(pattern, multiple ? 'gs' : 's'), () => replacement);
  } catch {
    return content;
  }
}
