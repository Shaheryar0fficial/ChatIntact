/** Snowball-based word stemming and language selection for archive search. */
import EnglishStemmer from '../../search/snowball/english-stemmer.js';
import FrenchStemmer from '../../search/snowball/french-stemmer.js';
import GermanStemmer from '../../search/snowball/german-stemmer.js';
import ItalianStemmer from '../../search/snowball/italian-stemmer.js';
import PortugueseStemmer from '../../search/snowball/portuguese-stemmer.js';
import RussianStemmer from '../../search/snowball/russian-stemmer.js';
import SpanishStemmer from '../../search/snowball/spanish-stemmer.js';

interface WordStemmer {
  stemWord(word: string): string;
}

type StemmerCtor = new () => WordStemmer;

const LATIN_CONSTRUCTORS: Record<string, StemmerCtor> = {
  en: EnglishStemmer,
  de: GermanStemmer,
  es: SpanishStemmer,
  fr: FrenchStemmer,
  pt: PortugueseStemmer,
  it: ItalianStemmer,
};

const cachedStemmers = new Map<string, WordStemmer>();

function getStemmer(lang: string): WordStemmer | null {
  const existing = cachedStemmers.get(lang);
  if (existing !== undefined) return existing;

  let Ctor: StemmerCtor | undefined;
  if (lang === 'ru') {
    Ctor = RussianStemmer;
  } else if (Object.hasOwn(LATIN_CONSTRUCTORS, lang)) {
    Ctor = LATIN_CONSTRUCTORS[lang];
  }
  if (!Ctor) return null;

  const instance = new Ctor();
  cachedStemmers.set(lang, instance);
  return instance;
}

const VALID_WORD = /^[\p{L}\p{M}'’-]+$/u;
const HAS_CYRILLIC = /\p{Script=Cyrillic}/u;
const ONLY_LATIN = /^[\p{Script=Latin}\p{M}'’-]+$/u;
const COMBINING_MARKS = /\p{M}+/gu;

function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(COMBINING_MARKS, '');
}

/** Choose Latin stemming languages from a BCP-47 browser tag. */
export function formLanguages(
  browser: string = (typeof navigator === 'undefined' ? '' : navigator.language) || '',
): string[] {
  const tag = browser.split(/[-_]/, 1)[0]?.toLowerCase() ?? '';
  // Intentionally use `in`: the stored index relies on it.
  if (tag.length > 0 && tag !== 'en' && tag in LATIN_CONSTRUCTORS) {
    return ['en', tag];
  }
  return ['en'];
}

/** Compute accepted Snowball stems for a single word across the given Latin languages (or Russian for Cyrillic). */
export function wordStems(word: string, languages: string[]): string[] {
  if (!VALID_WORD.test(word)) return [];

  let activeLanguages: readonly string[];
  if (HAS_CYRILLIC.test(word)) {
    activeLanguages = ['ru'];
  } else if (ONLY_LATIN.test(word)) {
    activeLanguages = languages;
  } else {
    return [];
  }

  const baseBare = stripDiacritics(word);
  const kept: string[] = [];
  const seen = new Set<string>();

  for (const lang of activeLanguages) {
    const stemmer = getStemmer(lang);
    if (stemmer === null) continue;
    const stem = stemmer.stemWord(word);
    if (stem.length < 3 || stem === word) continue;
    if (!baseBare.startsWith(stripDiacritics(stem).slice(0, 3))) continue;
    if (!seen.has(stem)) {
      seen.add(stem);
      kept.push(stem);
    }
  }

  return kept;
}
