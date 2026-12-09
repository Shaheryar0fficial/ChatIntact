/** Archive search execution, filtering, sorting, and facet counting. */
import { snippet } from './snippets';
import { formLanguages } from './stemming';
import { holdsTerm, normalize, queryParts, refineParts } from './terms';
import type {
  AttachmentText,
  IndexedNote,
  NoteMessage,
  SearchCounts,
  SearchFilters,
  SearchHit,
  Term,
} from './types';

const messageTextCache = new WeakMap<NoteMessage, string>();
const fileTextCache = new WeakMap<AttachmentText, string>();
const noteCombinedCache = new WeakMap<IndexedNote, string>();

function normalizedMessage(message: NoteMessage): string {
  let cached = messageTextCache.get(message);
  if (cached === undefined) {
    cached = normalize(message.text);
    messageTextCache.set(message, cached);
  }
  return cached;
}

function normalizedFile(file: AttachmentText): string {
  let cached = fileTextCache.get(file);
  if (cached === undefined) {
    cached = normalize(file.text);
    fileTextCache.set(file, cached);
  }
  return cached;
}

function normalizedNoteText(note: IndexedNote): string {
  let cached = noteCombinedCache.get(note);
  if (cached === undefined) {
    const segments: string[] = [];
    for (const msg of note.messages) segments.push(normalizedMessage(msg));
    for (const file of note.files) segments.push(normalizedFile(file));
    cached = segments.join('\n');
    noteCombinedCache.set(note, cached);
  }
  return cached;
}

function activeLanguages(filters: SearchFilters): string[] | null {
  if (filters.forms === false) return null;
  return filters.languages ?? formLanguages();
}

function matchesNoteFilters(
  note: IndexedNote,
  filters: SearchFilters,
  ignorePlatform: boolean,
): boolean {
  if (!ignorePlatform && filters.platform && note.platform !== filters.platform) {
    return false;
  }
  if (filters.project) {
    const needle = normalize(filters.project);
    if (!normalize(note.project ?? '').includes(needle)) {
      return false;
    }
  }
  const day = (note.created ?? '').slice(0, 10);
  if (filters.from && (!day || day < filters.from)) {
    return false;
  }
  if (filters.to && (!day || day > filters.to)) {
    return false;
  }
  return true;
}

function matchesWithin(
  note: IndexedNote,
  within: { include: readonly Term[]; exclude: readonly Term[] },
): boolean {
  if (within.include.length === 0 && within.exclude.length === 0) return true;
  const body = normalizedNoteText(note);
  for (const term of within.include) {
    if (!holdsTerm(body, term)) return false;
  }
  for (const term of within.exclude) {
    if (holdsTerm(body, term)) return false;
  }
  return true;
}

function holdsAllTerms(text: string, terms: readonly Term[]): boolean {
  for (const term of terms) {
    if (!holdsTerm(text, term)) return false;
  }
  return true;
}

function compareNoteDates(left: IndexedNote, right: IndexedNote, oldestFirst: boolean): number {
  const a = left.created || '';
  const b = right.created || '';
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return oldestFirst ? a.localeCompare(b) : b.localeCompare(a);
}

interface MatchedItem {
  message: number | null;
  file: number | null;
  text: string;
}

interface NoteMatchGroup {
  note: IndexedNote;
  items: MatchedItem[];
}

/** Run an archive search across indexed notes with filters, sorting, and hit limit. */
export function search(
  notes: readonly IndexedNote[],
  query: string,
  filters: SearchFilters = {},
  limit = 200,
): { hits: SearchHit[]; total: number; chats: number } {
  const languages = activeLanguages(filters);
  const terms = queryParts(query, languages);
  if (terms.length === 0) {
    return { hits: [], total: 0, chats: 0 };
  }

  const within = refineParts(filters.within ?? '', languages);
  const groups: NoteMatchGroup[] = [];

  for (const note of notes) {
    if (!matchesNoteFilters(note, filters, false)) continue;
    if (!matchesWithin(note, within)) continue;

    const items: MatchedItem[] = [];

    if (filters.where !== 'files') {
      for (let i = 0; i < note.messages.length; i += 1) {
        const msg = note.messages[i]!;
        if (filters.role && msg.role !== filters.role) continue;
        if (holdsAllTerms(normalizedMessage(msg), terms)) {
          items.push({ message: i, file: null, text: msg.text });
        }
      }
    }

    if (!filters.role && filters.where !== 'messages') {
      for (let i = 0; i < note.files.length; i += 1) {
        const file = note.files[i]!;
        if (holdsAllTerms(normalizedFile(file), terms)) {
          items.push({ message: null, file: i, text: file.text });
        }
      }
    }

    if (items.length > 0) {
      groups.push({ note, items });
    }
  }

  if (filters.sort === 'matches') {
    groups.sort(
      (a, b) => b.items.length - a.items.length || compareNoteDates(a.note, b.note, false),
    );
  } else if (filters.sort === 'oldest') {
    groups.sort((a, b) => compareNoteDates(a.note, b.note, true));
  } else {
    groups.sort((a, b) => compareNoteDates(a.note, b.note, false));
  }

  let total = 0;
  const hits: SearchHit[] = [];
  for (const group of groups) {
    total += group.items.length;
    for (const item of group.items) {
      if (hits.length >= limit) continue;
      hits.push({
        note: group.note,
        message: item.message,
        file: item.file,
        snippet: snippet(item.text, terms),
      });
    }
  }

  return { hits, total, chats: groups.length };
}

/** Count matching items broken down by platform, speaker role, and source kind (messages vs files). */
export function searchCounts(
  notes: readonly IndexedNote[],
  query: string,
  filters: SearchFilters = {},
): SearchCounts {
  const platforms: Record<string, number> = { all: 0 };
  const roles = { all: 0, user: 0, assistant: 0 };
  const where = { all: 0, messages: 0, files: 0 };

  const languages = activeLanguages(filters);
  const terms = queryParts(query, languages);
  if (terms.length === 0) {
    return { platforms, roles, where };
  }

  const within = refineParts(filters.within ?? '', languages);

  const tally = (
    platform: IndexedNote['platform'],
    byPlatform: boolean,
    role: 'user' | 'assistant' | null,
  ): void => {
    const byRole = !filters.role || role === filters.role;
    const byWhere = !filters.where || (filters.where === 'files' ? role === null : role !== null);

    if (byRole && byWhere) {
      platforms.all = (platforms.all ?? 0) + 1;
      if (platform !== null) {
        platforms[platform] = (platforms[platform] ?? 0) + 1;
      }
    }
    if (byPlatform && byWhere) {
      roles.all += 1;
      if (role === 'user') roles.user += 1;
      else if (role === 'assistant') roles.assistant += 1;
    }
    if (byPlatform && byRole) {
      where.all += 1;
      if (role !== null) where.messages += 1;
      else where.files += 1;
    }
  };

  for (const note of notes) {
    if (!matchesNoteFilters(note, filters, true)) continue;
    if (!matchesWithin(note, within)) continue;

    const byPlatform = !filters.platform || note.platform === filters.platform;

    for (const msg of note.messages) {
      if (holdsAllTerms(normalizedMessage(msg), terms)) {
        tally(note.platform, byPlatform, msg.role);
      }
    }

    for (const file of note.files) {
      if (holdsAllTerms(normalizedFile(file), terms)) {
        tally(note.platform, byPlatform, null);
      }
    }
  }

  return { platforms, roles, where };
}
