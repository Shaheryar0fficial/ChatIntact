/**
 * Gemini's search sweep: the chat list stops near a thousand chats, so the whole
 * history is reached by asking for words and then for words found in the answers.
 */
import { PlatformFormatError } from '../errors';
import type { FetchLike } from '../../util/http';

const PLATFORM = 'gemini.google.com';

export interface SweepState {
  asked: string[];
  words: [string, number][];
  seen: string[];
}

export type SearchEnd = 'exhausted' | 'stalled' | 'limit' | 'stopped';

/** One search hit, with the text that seeds the next queries. */
export interface SearchHit {
  id: string;
  title: string;
  timestamp: string | null;
  text?: string;
}

/** A hit kept for the result list (without its text). */
export interface FoundHit {
  id: string;
  title: string;
  timestamp: string | null;
}

export interface SweepProgress {
  found: number;
  queries: number;
  hits: FoundHit[];
  state?: SweepState;
}

export interface SweepOptions {
  known: ReadonlySet<string>;
  resume?: SweepState;
  seeds?: readonly string[];
  maxQueries?: number;
  stall?: { window: number; minNew: number };
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (progress: SweepProgress) => void;
  shouldStop?: () => boolean;
}

export interface SweepResult {
  hits: FoundHit[];
  queries: number;
  end: SearchEnd;
  state: SweepState;
}

const RU =
  'и в не на что как это можно нужно сделай напиши помоги объясни план код вопрос пример список задача почему'.split(
    ' ',
  );
const EN = 'the a to is how what write help explain test error'.split(' ');
const WORDS: Record<string, string[]> = {
  ru: RU,
  en: EN,
  de: 'und der die das nicht wie was ist bitte schreibe erkläre'.split(' '),
  es: 'que de el la no cómo qué para escribe explica ayuda'.split(' '),
  fr: 'le la les et de pas comment que pour écris explique'.split(' '),
  pt: 'que de o a não como para escreva explique ajuda exemplo'.split(' '),
  it: 'che di il la non come cosa per scrivi spiega aiuta'.split(' '),
  uk: 'і в не на що як це можна напиши поясни допоможи'.split(' '),
  ja: 'の は を に です ください 方法 書いて 説明 教えて エラー'.split(' '),
  zh: '的 是 我 怎么 什么 如何 请 写 解释 代码 错误'.split(' '),
};

export const SEED_WORDS: string[] = [...RU, ...EN];

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'что',
  'как',
  'это',
  'для',
  'или',
]);

const NOT_WORD = /[^\p{L}\p{N}]+/u;
const ALL_DIGITS = /^\p{N}+$/u;

function dedupe(words: readonly string[]): string[] {
  return [...new Set(words)];
}

/** Words for the page's language first (unless Russian or English), then Russian, then English. */
export function seedWords(language?: string): string[] {
  const code = (language ?? '').toLowerCase().split(/[-_]/)[0] ?? '';
  const own = WORDS[code] ?? [];
  const ordered: string[] = [];
  if (code !== 'ru' && code !== 'en') ordered.push(...own);
  ordered.push(...RU, ...EN);
  return dedupe(ordered);
}

/** The words of a text worth searching for: long, not stop words, not only digits. */
export function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(NOT_WORD)
    .filter((word) => word.length > 3 && !STOP_WORDS.has(word) && !ALL_DIGITS.test(word));
}

const SIGNATURE = /id:`(2\/[A-Za-z0-9+/=]+)`,metadata:\{\},name:`SearchChatsPageRefetchQuery`/;

/** The search query signature written in a script, or null. */
export function signatureIn(code: string): string | null {
  return SIGNATURE.exec(code)?.[1] ?? null;
}

const CHUNK = /["'`/]((?:[\w.-]+\/)?SearchModalDialog-[\w-]+\.js)/;

function allowed(url: string, origins: readonly string[]): URL | null {
  try {
    const parsed = new URL(url);
    return origins.includes(parsed.origin) ? parsed : null;
  } catch {
    return null;
  }
}

/** The current signature, read from the page's scripts or their search chunk. */
export async function discoverSignature(
  fetch: FetchLike,
  scriptUrls: readonly string[],
  origins: readonly string[],
): Promise<string | null> {
  for (const scriptUrl of scriptUrls) {
    const script = allowed(scriptUrl, origins);
    if (!script) continue;
    let code: string;
    try {
      code = await (await fetch(script.href)).text();
    } catch {
      continue;
    }
    const direct = signatureIn(code);
    if (direct !== null) return direct;

    const chunk = CHUNK.exec(code);
    if (!chunk) continue;
    const chunkUrl = allowed(new URL(chunk[1]!, script.href).href, origins);
    if (!chunkUrl) continue;
    let chunkCode: string;
    try {
      chunkCode = await (await fetch(chunkUrl.href)).text();
    } catch {
      continue;
    }
    const found = signatureIn(chunkCode);
    if (found !== null) return found;
  }
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function hitFromItem(item: unknown): SearchHit | null {
  const entry = record(item);
  const conversation = record(entry?.['conversation']);
  const id = conversation?.['conversationId'];
  if (typeof id !== 'string') return null;

  const rawSnippets = entry?.['snippets'];
  const snippets = Array.isArray(rawSnippets) ? rawSnippets : [];
  const times = snippets
    .map((snippet) => record(snippet)?.['timestamp'])
    .filter((time): time is string => typeof time === 'string')
    .sort();
  const text = snippets
    .map((snippet) => {
      const value = record(snippet)?.['text'];
      return typeof value === 'string' ? value : '';
    })
    .join('\n')
    .slice(0, 20_000);

  return {
    id: id.startsWith('c_') ? id.slice(2) : id,
    title: typeof conversation?.['title'] === 'string' ? conversation['title'] : '',
    timestamp: times.at(-1) ?? null,
    text,
  };
}

/** The hits of one search answer; a null search history means none. */
export function readSearchAnswer(answer: unknown): SearchHit[] {
  const root = Array.isArray(answer) ? (answer as unknown[])[0] : answer;
  const history = record(record(record(record(root)?.['data'])?.['viewer'])?.['rpcs'])?.[
    'searchHistory'
  ];
  if (history === null || history === undefined) return [];
  const snippets = record(history)?.['historySnippets'];
  if (!Array.isArray(snippets)) {
    throw new PlatformFormatError(PLATFORM, 'searchHistory.historySnippets', 'not a list');
  }
  return snippets.map(hitFromItem).filter((hit): hit is SearchHit => hit !== null);
}

function makeState(asked: Set<string>, words: Map<string, number>, seen: Set<string>): SweepState {
  const ranked = [...words.entries()].sort((left, right) => right[1] - left[1]).slice(0, 3000);
  return { asked: [...asked], words: ranked, seen: [...seen] };
}

/** Runs words through `search` and collects the chats that are not already known. */
export async function sweepSearch(
  search: (word: string) => Promise<SearchHit[]>,
  options: SweepOptions,
): Promise<SweepResult> {
  const { known, resume } = options;
  const seeds = options.seeds ?? SEED_WORDS;
  const maxQueries = options.maxQueries ?? 1500;
  const window = options.stall?.window ?? 50;
  const minNew = options.stall?.minNew ?? 5;
  const delayMs = options.delayMs ?? 250;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  const asked = new Set(resume?.asked ?? []);
  const seen = new Set(resume?.seen ?? []);
  const words = new Map<string, number>();
  for (const [word, worth] of resume?.words ?? []) {
    if (!asked.has(word)) words.set(word, worth);
  }
  const queue = seeds.filter((word) => !asked.has(word));

  const state = () => makeState(asked, words, seen);

  const takeWord = (): string | null => {
    const queued = queue.shift();
    if (queued !== undefined) return queued;
    let best: string | null = null;
    let worth = -Infinity;
    for (const [word, value] of words) {
      if (value > worth) {
        best = word;
        worth = value;
      }
    }
    if (best !== null) words.delete(best);
    return best;
  };

  const found: FoundHit[] = [];
  const counts: number[] = [];
  let queries = 0;
  let end: SearchEnd;

  for (;;) {
    if (options.shouldStop?.()) {
      end = 'stopped';
      break;
    }
    if (queries >= maxQueries) {
      end = 'limit';
      break;
    }
    if (counts.length >= window) {
      const recent = counts.slice(-window).reduce((sum, count) => sum + count, 0);
      if (recent < minNew) {
        end = 'stalled';
        break;
      }
    }

    const word = takeWord();
    if (word === null) {
      end = 'exhausted';
      break;
    }
    if (asked.has(word)) continue;

    asked.add(word);
    if (queries > 0 && delayMs !== 0) await sleep(delayMs);
    queries++;

    const hits = await search(word);
    const added: FoundHit[] = [];
    for (const hit of hits) {
      if (seen.has(hit.id)) continue;
      seen.add(hit.id);
      const weight = known.has(hit.id) ? -0.7 : 1;
      for (const next of new Set(searchWords(`${hit.title}\n${hit.text ?? ''}`))) {
        if (asked.has(next)) continue;
        words.set(next, (words.get(next) ?? 0) + weight);
      }
      if (!known.has(hit.id)) {
        const kept: FoundHit = { id: hit.id, title: hit.title, timestamp: hit.timestamp };
        found.push(kept);
        added.push(kept);
      }
    }

    counts.push(added.length);
    options.onProgress?.({
      found: found.length,
      queries,
      hits: added,
      ...(queries % 20 === 0 ? { state: state() } : {}),
    });
  }

  return { hits: found, queries, end, state: state() };
}

/** How much of a listed history a search covered, or null when too little is known. */
export function searchCoverage(
  seen: Iterable<string>,
  listed: ReadonlySet<string>,
): { share: number; older: number } | null {
  let met = 0;
  let unlisted = 0;
  for (const id of seen) {
    if (listed.has(id)) met++;
    else unlisted++;
  }
  if (met < 30 || listed.size === 0) return null;
  const share = met / listed.size;
  return { share, older: Math.round(unlisted / share) };
}
