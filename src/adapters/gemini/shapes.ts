/**
 * Reading Gemini's positional arrays: files, turns, chat-list entries, Gems and
 * notebooks. Everything is reached by a path of indexes; missing steps are undefined.
 */
import { PlatformFormatError } from '../errors';

const PLATFORM = 'gemini.google.com';

/** Follows array indexes, giving undefined as soon as a step is not a list. */
export function at(value: unknown, ...path: number[]): unknown {
  let current = value;
  for (const step of path) {
    if (!Array.isArray(current)) return undefined;
    current = current[step];
  }
  return current;
}

/** A `[seconds, nanos?]` pair as ISO text, or null when the seconds are missing. */
export function timestamp(value: unknown): string | null {
  const seconds = at(value, 0);
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  const nanos = at(value, 1);
  const extra = typeof nanos === 'number' ? Math.floor(nanos / 1e6) : 0;
  return new Date(seconds * 1000 + extra).toISOString();
}

/** A file sent or made in a chat. */
export interface GeminiFile {
  kind: number;
  name: string;
  mime?: string;
  url?: string;
  width?: number;
  height?: number;
  size?: number;
}

function httpsText(value: unknown): string | undefined {
  return typeof value === 'string' && value.startsWith('https://') ? value : undefined;
}

/** One file entry, or null when it does not carry a kind and a name. */
export function readFile(entry: unknown): GeminiFile | null {
  const kind = at(entry, 1);
  const name = at(entry, 2);
  if (typeof kind !== 'number' || typeof name !== 'string') return null;

  const file: GeminiFile = { kind, name };
  const mime = at(entry, 11);
  if (typeof mime === 'string' && mime !== '') file.mime = mime;
  const url = httpsText(at(entry, 7, 1)) ?? httpsText(at(entry, 3));
  if (url !== undefined) file.url = url;
  const width = at(entry, 15, 0);
  const height = at(entry, 15, 1);
  const size = at(entry, 15, 2);
  if (typeof width === 'number') file.width = width;
  if (typeof height === 'number') file.height = height;
  if (typeof size === 'number') file.size = size;
  return file;
}

function looksLikeFile(value: unknown[]): boolean {
  return (
    value.length > 11 &&
    at(value, 0) === null &&
    typeof at(value, 1) === 'number' &&
    typeof at(value, 2) === 'string'
  );
}

/** Every file entry anywhere in `value`, down to twelve levels. */
export function findFiles(value: unknown, depth = 0): GeminiFile[] {
  if (!Array.isArray(value) || depth > 12) return [];
  if (looksLikeFile(value)) {
    const file = readFile(value);
    return file ? [file] : [];
  }
  return value.flatMap((item) => findFiles(item, depth + 1));
}

/** One turn of a history page, already read into the shapes the converter wants. */
export interface RawTurn {
  responseId: string;
  prompt: string;
  uploads: GeminiFile[];
  answer: string;
  generated: GeminiFile[];
  model?: string;
  createdAt: string | null;
  unreadable?: true;
}

function chosenCandidate(candidates: unknown[], shownId: string | undefined): unknown {
  const exact = candidates.find((candidate) => at(candidate, 0) === shownId);
  if (exact !== undefined) return exact;
  const withText = candidates.find((candidate) => {
    const text = at(candidate, 1, 0);
    return typeof text === 'string' && text !== '';
  });
  return withText ?? candidates[0];
}

/** One history turn. Throws a format error when the ids or answers are missing. */
export function readTurn(turn: unknown, where: string): RawTurn {
  const responseId = at(turn, 0, 1);
  if (typeof responseId !== 'string') {
    throw new PlatformFormatError(PLATFORM, `${where}[0][1]`, 'expected a response id');
  }
  const promptValue = at(turn, 2, 0, 0);
  const prompt = typeof promptValue === 'string' ? promptValue : '';
  const uploadsValue = at(turn, 2, 0, 4, 0, 3);
  const uploads = Array.isArray(uploadsValue)
    ? uploadsValue.map(readFile).filter((file): file is GeminiFile => file !== null)
    : [];

  const candidates = at(turn, 3, 0);
  if (!Array.isArray(candidates)) {
    throw new PlatformFormatError(PLATFORM, `${where}[3][0]`, 'expected a list of answers');
  }
  const shown = at(turn, 3, 3);
  const chosen = chosenCandidate(candidates, typeof shown === 'string' ? shown : undefined);
  const answerValue = at(chosen, 1, 0);
  const answer = typeof answerValue === 'string' ? answerValue : '';
  const generated = findFiles(at(chosen, 12)).filter(
    (file) => file.kind === 1 && file.url !== undefined,
  );

  const modelValue = at(turn, 3, 21);
  const model = typeof modelValue === 'string' && modelValue !== '' ? modelValue : undefined;
  const createdAt = timestamp(at(turn, 4));

  const result: RawTurn = { responseId, prompt, uploads, answer, generated, createdAt };
  if (model !== undefined) result.model = model;
  return result;
}

export interface HistoryPage {
  turns: RawTurn[];
  next: string | null;
}

/** A history page; one broken turn becomes an unreadable turn instead of failing. */
export function readHistoryPage(page: unknown, where: string): HistoryPage {
  const rawTurns = at(page, 0);
  if (!Array.isArray(rawTurns)) {
    throw new PlatformFormatError(PLATFORM, `${where}[0]`, 'expected a list of turns');
  }
  const nextValue = at(page, 1);
  const next = typeof nextValue === 'string' && nextValue !== '' ? nextValue : null;

  const turns = rawTurns.map((turn, index) => {
    const turnWhere = `${where}[0][${index}]`;
    try {
      return readTurn(turn, turnWhere);
    } catch (error) {
      if (!(error instanceof PlatformFormatError)) throw error;
      return {
        responseId: turnWhere,
        prompt: '',
        uploads: [],
        answer: '',
        generated: [],
        createdAt: timestamp(at(turn, 4)),
        unreadable: true,
      } satisfies RawTurn;
    }
  });
  return { turns, next };
}

/** One entry of a chat list. */
export interface ListEntry {
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: string | null;
  gemId: string | null;
}

/** One chat-list entry. Throws when its id is missing. */
export function readListEntry(item: unknown, where: string): ListEntry {
  const rawId = at(item, 0);
  if (typeof rawId !== 'string') {
    throw new PlatformFormatError(PLATFORM, `${where}[0]`, 'expected a conversation id');
  }
  const titleValue = at(item, 1);
  const gemValue = at(item, 7);
  return {
    id: rawId.startsWith('c_') ? rawId.slice(2) : rawId,
    title: typeof titleValue === 'string' ? titleValue : '',
    pinned: at(item, 2) === true,
    updatedAt: timestamp(at(item, 5)),
    gemId: typeof gemValue === 'string' ? gemValue : null,
  };
}

export interface ListPage {
  entries: ListEntry[];
  next: string | null;
}

/** A chat-list page; a null page is an empty one. */
export function readListPage(page: unknown): ListPage {
  const items = at(page, 2);
  const entries = Array.isArray(items)
    ? items.map((item, index) => readListEntry(item, `MaZiqc[2][${index}]`))
    : [];
  const nextValue = at(page, 1);
  return {
    entries,
    next: typeof nextValue === 'string' && nextValue !== '' ? nextValue : null,
  };
}

/** A Gem id-to-name map from one of Google's premade or own Gem lists. */
export function readGems(page: unknown): Map<string, string> {
  const names = new Map<string, string>();
  const items = at(page, 2);
  if (!Array.isArray(items)) return names;
  for (const item of items) {
    const id = at(item, 0);
    const name = at(item, 1, 0);
    if (typeof id === 'string' && id !== '' && typeof name === 'string' && name !== '') {
      names.set(id, name);
    }
  }
  return names;
}

/** A knowledge file of a notebook. */
export interface NotebookSource {
  id: string;
  name: string;
  mime?: string;
  addedAt: string | null;
}

/** A Gemini notebook (its "project"). */
export interface Notebook {
  id: string;
  name: string;
  createdAt: string | null;
  updatedAt: string | null;
  sources: NotebookSource[];
}

/** One notebook, or null when the item is not one. */
export function readNotebook(item: unknown): Notebook | null {
  const rawId = at(item, 0);
  if (typeof rawId !== 'string' || !rawId.startsWith('notebooks/')) return null;
  const id = rawId.slice('notebooks/'.length);
  const nameValue = at(item, 1, 0);

  const sources: NotebookSource[] = [];
  const rawSources = at(item, 1, 10, 0);
  if (Array.isArray(rawSources)) {
    for (const entry of rawSources) {
      const sourceId = at(entry, 5);
      if (typeof sourceId !== 'string' || sourceId === '') continue;
      const sourceName = at(entry, 2);
      const source: NotebookSource = {
        id: sourceId,
        name: typeof sourceName === 'string' ? sourceName : '',
        addedAt: timestamp(at(entry, 9)),
      };
      const mime = at(entry, 11);
      if (typeof mime === 'string' && mime !== '') source.mime = mime;
      sources.push(source);
    }
  }

  return {
    id,
    name: typeof nameValue === 'string' ? nameValue : '',
    createdAt: timestamp(at(item, 1, 14, 4)),
    updatedAt: timestamp(at(item, 1, 14, 1)),
    sources,
  };
}

/** Every notebook of a notebook-list page. */
export function readNotebooks(page: unknown): Notebook[] {
  const items = at(page, 2);
  if (!Array.isArray(items)) return [];
  return items.map(readNotebook).filter((notebook): notebook is Notebook => notebook !== null);
}
