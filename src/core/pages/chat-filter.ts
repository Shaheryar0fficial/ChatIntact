/** Pure conversation and project filtering, sorting, and filter persistence for the export screen. */
import type { ConversationSummary } from '../../model/conversation';
import type { ProjectSummary } from '../../model/project';

export type SortKey = 'title' | 'createdAt' | 'updatedAt' | 'project';
export type SavedStatus = 'new' | 'saved' | 'changed';
export type ChatSource = 'list' | 'search' | 'takeout' | 'saved';

export interface SavedRecord {
  updatedAt: string | null;
  missingFiles?: number;
  incomplete?: true;
}

export interface ListFilter {
  query: string;
  from: string;
  to: string;
  status: 'all' | SavedStatus;
  source: 'all' | ChatSource;
  project: string | null;
  sort: SortKey;
  descending: boolean;
}

export type ProjectSortKey = 'name' | 'updatedAt' | 'knowledgeCount';

export interface ProjectFilter {
  query: string;
  sort: ProjectSortKey;
  descending: boolean;
}

const FILTER_DEFAULTS: readonly [keyof ListFilter, ListFilter[keyof ListFilter]][] = [
  ['query', ''],
  ['from', ''],
  ['to', ''],
  ['status', 'all'],
  ['source', 'all'],
  ['project', null],
  ['sort', 'updatedAt'],
  ['descending', true],
];

export const DEFAULT_FILTER = Object.fromEntries(FILTER_DEFAULTS) as unknown as ListFilter;

export const DEFAULT_PROJECT_FILTER: ProjectFilter = {
  query: '',
  sort: 'updatedAt',
  descending: true,
};

const SOURCE_RULES: readonly [keyof ConversationSummary, ChatSource][] = [
  ['fromTakeout', 'takeout'],
  ['foundBySearch', 'search'],
  ['savedBefore', 'saved'],
];

/** Where a conversation row came from, in precedence order. */
export function chatSource(chat: ConversationSummary): ChatSource {
  const matched = SOURCE_RULES.find(([flag]) => Boolean(chat[flag]));
  return matched ? matched[1] : 'list';
}

/** Tally conversations per project name (`''` for chats with no project), empty name first. */
export function projectCounts(list: readonly ConversationSummary[]): [string, number][] {
  const histogram = list.reduce((acc, item) => {
    const label = item.project ?? '';
    acc.set(label, (acc.get(label) ?? 0) + 1);
    return acc;
  }, new Map<string, number>());

  return [...histogram.entries()].sort(([left], [right]) => {
    if (left === right) return 0;
    if (!left) return -1;
    if (!right) return 1;
    return left.localeCompare(right);
  });
}

/** Whether a chat is new, unchanged since its last save, or changed/incomplete. */
export function savedStatus(
  chat: ConversationSummary,
  record: SavedRecord | undefined,
): SavedStatus {
  if (record === undefined) return 'new';
  const upToDate =
    chat.updatedAt !== null &&
    chat.updatedAt !== '' &&
    chat.updatedAt === record.updatedAt &&
    !record.missingFiles &&
    !record.incomplete;
  return upToDate ? 'saved' : 'changed';
}

const PERSISTED_VALIDATORS: {
  [K in 'sort' | 'descending' | 'status' | 'source' | 'project']: (
    v: unknown,
  ) => v is ListFilter[K];
} = {
  sort: (v): v is SortKey =>
    typeof v === 'string' && ['title', 'createdAt', 'updatedAt', 'project'].includes(v),
  descending: (v): v is boolean => typeof v === 'boolean',
  status: (v): v is ListFilter['status'] =>
    typeof v === 'string' && ['all', 'new', 'saved', 'changed'].includes(v),
  source: (v): v is ListFilter['source'] =>
    typeof v === 'string' && ['all', 'list', 'search', 'takeout', 'saved'].includes(v),
  project: (v): v is string | null => v === null || typeof v === 'string',
};

const PERSISTED_KEYS = ['sort', 'descending', 'status', 'source', 'project'] as const;

/** The five persisted fields stored under `exportFilter:<platform>`. */
export function keptFilter(
  filter: ListFilter,
): Pick<ListFilter, 'sort' | 'descending' | 'status' | 'source' | 'project'> {
  return Object.fromEntries(PERSISTED_KEYS.map((key) => [key, filter[key]])) as Pick<
    ListFilter,
    'sort' | 'descending' | 'status' | 'source' | 'project'
  >;
}

/** Merge valid persisted filter fields from storage onto a base filter. */
export function withKept(base: ListFilter, stored: unknown): ListFilter {
  const result: ListFilter = { ...base };
  if (typeof stored !== 'object' || stored === null) return result;
  const candidate = stored as Record<string, unknown>;
  for (const key of PERSISTED_KEYS) {
    const val = candidate[key];
    if (PERSISTED_VALIDATORS[key](val)) {
      (result as unknown as Record<string, unknown>)[key] = val;
    }
  }
  return result;
}

function tokenizeQuery(raw: string): string[] {
  const trimmed = raw.trim();
  return trimmed ? trimmed.toLocaleLowerCase().split(/\s+/) : [];
}

function containsAllTokens(parts: readonly string[], tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const corpus = parts.join(' ').toLocaleLowerCase();
  return tokens.every((tok) => corpus.includes(tok));
}

function formatLocalDay(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '';
  const instant = new Date(iso);
  if (!Number.isFinite(instant.valueOf())) return '';
  const options = timeZone ? ({ timeZone } as const) : undefined;
  return instant.toLocaleDateString('sv-SE', options);
}

const CHAT_SORT_VALUE: Record<SortKey, (chat: ConversationSummary) => string> = {
  title: (c) => c.title,
  createdAt: (c) => c.createdAt ?? '',
  updatedAt: (c) => c.updatedAt ?? '',
  project: (c) => c.project ?? '',
};

/** Filter and stably sort conversations according to `filter`. */
export function filterConversations(
  list: readonly ConversationSummary[],
  filter: ListFilter,
  timeZone?: string,
  saved: ReadonlyMap<string, SavedRecord> = new Map(),
): ConversationSummary[] {
  const tokens = tokenizeQuery(filter.query);
  const predicates: Array<(chat: ConversationSummary) => boolean> = [];

  if (tokens.length > 0) {
    predicates.push((c) => containsAllTokens([c.title, c.project ?? ''], tokens));
  }
  if (filter.from || filter.to) {
    predicates.push((c) => {
      const day = formatLocalDay(c.createdAt ?? c.updatedAt, timeZone);
      if (!day) return false;
      if (filter.from && day < filter.from) return false;
      if (filter.to && day > filter.to) return false;
      return true;
    });
  }
  if (filter.status !== 'all') {
    predicates.push((c) => savedStatus(c, saved.get(c.id)) === filter.status);
  }
  if (filter.source !== 'all') {
    predicates.push((c) => chatSource(c) === filter.source);
  }
  if (filter.project !== null) {
    predicates.push((c) => (c.project ?? '') === filter.project);
  }

  const extractor = CHAT_SORT_VALUE[filter.sort];
  const sign = filter.descending ? -1 : 1;

  return list
    .filter((chat) => predicates.every((fn) => fn(chat)))
    .sort((a, b) => extractor(a).localeCompare(extractor(b)) * sign);
}

const PROJECT_COMPARATORS: Record<
  ProjectSortKey,
  (left: ProjectSummary, right: ProjectSummary) => number
> = {
  knowledgeCount: (a, b) => (a.knowledgeCount ?? -1) - (b.knowledgeCount ?? -1),
  name: (a, b) => a.name.localeCompare(b.name),
  updatedAt: (a, b) => (a.updatedAt ?? '').localeCompare(b.updatedAt ?? ''),
};

/** Filter and stably sort projects according to `filter`. */
export function filterProjects(
  list: readonly ProjectSummary[],
  filter: ProjectFilter,
): ProjectSummary[] {
  const tokens = tokenizeQuery(filter.query);
  const compare = PROJECT_COMPARATORS[filter.sort];
  const sign = filter.descending ? -1 : 1;

  return list
    .filter((proj) => containsAllTokens([proj.name, proj.description], tokens))
    .sort((a, b) => compare(a, b) * sign);
}
