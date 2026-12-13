import { cleanTerm, hasJapanese, safeDecode } from '../japanese';
import type { LookupType, SourceCategory } from '../types';

/** What a site parser extracts from a page URL/title. */
export interface SiteParse {
  terms: string[];
  lookupType: LookupType;
  contextSentence?: string;
}

export interface SourceDef {
  id: string;
  label: string;
  category: SourceCategory;
  defaultEnabled: boolean;
  /** Does this URL belong to the source? */
  matches(url: URL): boolean;
  /** Search engines: the query text, or null when the page is not a search. */
  query?(url: URL): string | null;
  /** Other sources: the looked-up terms, or null when nothing can be extracted. */
  parse?(url: URL, title: string): SiteParse | null;
}

// ---------------------------------------------------------------- helpers

const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '');
const hostIs = (...hosts: string[]) => (u: URL) => hosts.includes(host(u));
const hostEndsWith = (...domains: string[]) => (u: URL) =>
  domains.some((d) => host(u) === d || host(u).endsWith('.' + d));
const param = (u: URL, ...names: string[]): string | null => {
  for (const n of names) {
    const v = u.searchParams.get(n);
    if (v && v.trim()) return v;
  }
  return null;
};
/** Path segments, decoded (URLs in history may be percent-encoded or raw). */
const segments = (u: URL): string[] =>
  u.pathname
    .split('/')
    .filter(Boolean)
    .map((s) => safeDecode(s));

/** First part of a page title before a site-name separator. */
export function titleHead(title: string): string {
  const head = title.split(/\s+[|｜\-–—:]\s+|\s*[|｜]\s*|\s+-\s+/)[0] ?? '';
  return cleanTerm(head);
}

const single = (term: string | null | undefined, lookupType: LookupType): SiteParse | null => {
  const t = term ? cleanTerm(term) : '';
  return t ? { terms: [t], lookupType } : null;
};

const jaOnly = (p: SiteParse | null): SiteParse | null => {
  if (!p) return null;
  const terms = p.terms.filter(hasJapanese);
  return terms.length ? { ...p, terms } : null;
};

// ----------------------------------------------------------- search engines

const searchEngines: SourceDef[] = [
  {
    id: 'google',
    label: 'Google',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: (u) => /^(?:www\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(u.hostname.toLowerCase()),
    query: (u) => (u.pathname === '/search' || u.pathname === '/webhp' ? param(u, 'q') : null),
  },
  {
    id: 'bing',
    label: 'Bing',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: hostEndsWith('bing.com'),
    query: (u) => (u.pathname.startsWith('/search') ? param(u, 'q') : null),
  },
  {
    id: 'duckduckgo',
    label: 'DuckDuckGo',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: hostIs('duckduckgo.com', 'html.duckduckgo.com', 'lite.duckduckgo.com'),
    query: (u) => param(u, 'q'),
  },
  {
    id: 'yahoojp',
    label: 'Yahoo! JAPAN',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: hostIs('search.yahoo.co.jp'),
    query: (u) => (u.pathname.startsWith('/search') || u.pathname.startsWith('/realtime') ? param(u, 'p') : null),
  },
  {
    id: 'yahoo',
    label: 'Yahoo! (global)',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: (u) => /(^|\.)search\.yahoo\.com$/.test(u.hostname.toLowerCase()),
    query: (u) => (u.pathname.startsWith('/search') ? param(u, 'p', 'q') : null),
  },
  {
    id: 'brave',
    label: 'Brave Search',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: hostIs('search.brave.com'),
    query: (u) => (u.pathname.startsWith('/search') ? param(u, 'q') : null),
  },
  {
    id: 'ecosia',
    label: 'Ecosia',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: hostEndsWith('ecosia.org'),
    query: (u) => (u.pathname.startsWith('/search') ? param(u, 'q') : null),
  },
  {
    id: 'startpage',
    label: 'Startpage',
    category: 'searchEngine',
    defaultEnabled: true,
    matches: hostEndsWith('startpage.com'),
    query: (u) => param(u, 'query', 'q'),
  },
];

// --------------------------------------------------------------- dictionaries

function jishoParse(u: URL): SiteParse | null {
  const segs = segments(u);
  let raw: string | null = null;
  if ((segs[0] === 'search' || segs[0] === 'word') && segs[1]) raw = segs.slice(1).join('/');
  else if (segs[0] === 'search' || u.pathname === '/') raw = param(u, 'keyword', 'q');
  if (!raw) return null;
  let s = safeDecode(raw);
  const isKanjiSearch = /#kanji\b/i.test(s) || /#kanji\b/i.test(safeDecode(u.hash));
  s = s.replace(/#\w+/g, ' ').replace(/[*?]/g, '');
  // /word/ slugs look like 承る or 承る-1 (disambiguation suffix).
  if (segs[0] === 'word') s = s.replace(/-\d+$/, '');
  if (isKanjiSearch) {
    const kanji = [...s].filter((c) => /[一-鿿㐀-䶿]/.test(c));
    return kanji.length ? { terms: [...new Set(kanji)], lookupType: 'meaning' } : null;
  }
  return single(s, 'meaning');
}

function weblioParse(u: URL): SiteParse | null {
  const segs = segments(u);
  const i = segs.indexOf('content');
  if (i >= 0 && segs[i + 1]) return single(segs[i + 1], 'meaning');
  return single(param(u, 'query', 'q'), 'meaning');
}

const dictionaries: SourceDef[] = [
  {
    id: 'jisho',
    label: 'Jisho.org',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('jisho.org'),
    parse: (u) => jishoParse(u),
  },
  {
    id: 'weblio',
    label: 'Weblio 辞書',
    category: 'dictionary',
    defaultEnabled: true,
    matches: (u) => host(u) === 'weblio.jp' || (host(u).endsWith('.weblio.jp') && host(u) !== 'ejje.weblio.jp'),
    parse: (u) => weblioParse(u),
  },
  {
    id: 'weblio-ejje',
    label: 'Weblio 英和和英',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('ejje.weblio.jp'),
    parse: (u) => jaOnly(weblioParse(u)),
  },
  {
    id: 'kotobank',
    label: 'コトバンク',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('kotobank.jp'),
    parse: (u) => {
      const segs = segments(u);
      if (segs[0] === 'word' && segs[1]) return single(segs[1].replace(/-\d+$/, ''), 'meaning');
      if (segs[0] === 'search') return single(param(u, 'q'), 'meaning');
      return null;
    },
  },
  {
    id: 'goo',
    label: 'goo辞書',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('dictionary.goo.ne.jp'),
    parse: (u) => {
      const segs = segments(u);
      if (segs[0] === 'word') {
        // /word/承る/ , /word/en/apple/ , /word/kanji/承/
        const rest = segs.slice(1).filter((s) => !['en', 'kanji', 'person', 'thsrs'].includes(s));
        return jaOnly(single(rest[0]?.replace(/_\w+$/, ''), 'meaning'));
      }
      if (segs[0] === 'srch' && segs[2]) return jaOnly(single(segs[2], 'meaning'));
      return null;
    },
  },
  {
    id: 'takoboto',
    label: 'Takoboto',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('takoboto.jp'),
    parse: (u, title) => {
      const q = param(u, 'q');
      if (q) return single(q, 'meaning');
      if (param(u, 'w')) return jaOnly(single(titleHead(title), 'meaning'));
      return null;
    },
  },
  {
    id: 'wiktionary',
    label: 'Wiktionary (Japanese entries)',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostEndsWith('wiktionary.org'),
    parse: (u) => {
      const segs = segments(u);
      if (segs[0] !== 'wiki' || !segs[1] || segs[1].includes(':')) return null;
      return jaOnly(single(segs.slice(1).join('/').replace(/_/g, ' '), 'meaning'));
    },
  },
  {
    id: 'tangorin',
    label: 'Tangorin',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('tangorin.com'),
    parse: (u) => {
      const segs = segments(u);
      const q = param(u, 'search');
      if (!q) return null;
      if (segs[0] === 'kanji') return jaOnly({ terms: [...cleanTerm(q)].filter(hasJapanese), lookupType: 'meaning' });
      return single(q, segs[0] === 'sentences' ? 'usage' : 'meaning');
    },
  },
  {
    id: 'jpdb',
    label: 'jpdb.io',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('jpdb.io'),
    parse: (u) => {
      const segs = segments(u);
      if (segs[0] === 'search') return single(param(u, 'q'), 'meaning');
      // /vocabulary/1234567/承る/うけたまわる
      if (segs[0] === 'vocabulary' && segs[2]) return single(segs[2], 'meaning');
      if (segs[0] === 'kanji' && segs[1]) return jaOnly(single(segs[1], 'meaning'));
      return null;
    },
  },
  {
    id: 'alc',
    label: '英辞郎 on the WEB (ALC)',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('eow.alc.co.jp'),
    parse: (u) => {
      const q = param(u, 'q');
      if (q) return jaOnly(single(q, 'meaning'));
      const segs = segments(u);
      return segs[0] === 'search' ? null : jaOnly(single(segs[0], 'meaning'));
    },
  },
  {
    id: 'massif',
    label: 'Massif (example sentences)',
    category: 'dictionary',
    defaultEnabled: true,
    matches: hostIs('massif.la'),
    parse: (u) => jaOnly(single(param(u, 'q'), 'usage')),
  },
];

// ----------------------------------------------------------------- grammar

/** Grammar pages: prefer the page title, fall back to the URL slug. */
function grammarTerm(u: URL, title: string, slugIndex = -1): SiteParse | null {
  const head = titleHead(title).replace(/^(?:JLPT\s*N\d\s*Grammar:?|Learn Japanese grammar:?)\s*/i, '');
  const jaInTitle = head.match(/[々ぁ-ヿ㐀-鿿～〜]+/g);
  if (jaInTitle?.length) return single(jaInTitle.join(' '), 'grammar');
  const segs = segments(u);
  const slug = slugIndex < 0 ? segs[segs.length - 1] : segs[slugIndex];
  if (!slug) return null;
  const jaInSlug = slug.match(/[々ぁ-ヿ㐀-鿿～〜]+/g);
  if (jaInSlug?.length) return single(jaInSlug.join(''), 'grammar');
  if (head) return single(head, 'grammar');
  return single(slug.replace(/[-_]+/g, ' '), 'grammar');
}

const grammar: SourceDef[] = [
  {
    id: 'bunpro',
    label: 'Bunpro',
    category: 'grammar',
    defaultEnabled: true,
    matches: hostEndsWith('bunpro.jp'),
    parse: (u, title) => {
      const segs = segments(u);
      const i = segs.findIndex((s) => s === 'grammar_points' || s === 'grammar-points');
      return i >= 0 && segs[i + 1] ? grammarTerm(u, title, i + 1) : null;
    },
  },
  {
    id: 'jlptsensei',
    label: 'JLPT Sensei',
    category: 'grammar',
    defaultEnabled: true,
    matches: hostIs('jlptsensei.com'),
    parse: (u, title) => {
      const segs = segments(u);
      if (segs[0] !== 'learn-japanese-grammar' || !segs[1]) return null;
      // slug: "ばかり-bakari-meaning"
      const ja = segs[1].match(/[々ぁ-ヿ㐀-鿿～〜]+/g);
      if (ja?.length) return single(ja.join(''), 'grammar');
      return grammarTerm(u, title, 1);
    },
  },
  {
    id: 'imabi',
    label: 'IMABI',
    category: 'grammar',
    defaultEnabled: true,
    matches: hostEndsWith('imabi.org', 'imabi.net'),
    parse: (u, title) => (segments(u).length ? grammarTerm(u, title) : null),
  },
  {
    id: 'tofugu',
    label: 'Tofugu (grammar)',
    category: 'grammar',
    defaultEnabled: true,
    matches: hostIs('tofugu.com'),
    parse: (u, title) => {
      const segs = segments(u);
      return segs[0] === 'japanese-grammar' && segs[1] ? grammarTerm(u, title, 1) : null;
    },
  },
];

// ------------------------------------------------------------ pronunciation

const pronunciation: SourceDef[] = [
  {
    id: 'ojad',
    label: 'OJAD (pitch accent)',
    category: 'pronunciation',
    defaultEnabled: true,
    matches: (u) => host(u) === 'gavo.t.u-tokyo.ac.jp' && u.pathname.startsWith('/ojad'),
    parse: (u) => {
      // /ojad/search/index/word:承る  or  ?word=承る
      const m = /\/word:([^/]+)/.exec(u.pathname);
      const raw = m?.[1] ? safeDecode(m[1]) : param(u, 'word', 'data[Search][keyword]');
      if (!raw) return null;
      const terms = raw.split(/[\s　]+/).map(cleanTerm).filter(hasJapanese);
      return terms.length ? { terms: [...new Set(terms)], lookupType: 'pitch' } : null;
    },
  },
  {
    id: 'forvo',
    label: 'Forvo (Japanese)',
    category: 'pronunciation',
    defaultEnabled: true,
    matches: hostEndsWith('forvo.com'),
    parse: (u) => {
      const segs = segments(u);
      if ((segs[0] === 'word' || segs[0] === 'search') && segs[1]) return jaOnly(single(segs[1], 'reading'));
      return null;
    },
  },
];

// -------------------------------------------------------------- translation

/** Longer texts are sentences/paragraphs, not word lookups. */
export const MAX_TRANSLATION_TERM_LENGTH = 40;

function translationParse(text: string | null, sl: string | null, tl: string | null): SiteParse | null {
  if (!text) return null;
  const t = cleanTerm(text);
  if (!t || [...t].length > MAX_TRANSLATION_TERM_LENGTH) return null;
  if (hasJapanese(t) || sl === 'ja') return { terms: [t], lookupType: 'meaning' };
  // English → Japanese: an English lookup of Japanese.
  if (tl === 'ja') return { terms: [t], lookupType: 'meaning' };
  return null;
}

const translation: SourceDef[] = [
  {
    id: 'googletranslate',
    label: 'Google Translate',
    category: 'translation',
    defaultEnabled: false,
    matches: (u) => /^translate\.google\.[a-z.]+$/.test(u.hostname.toLowerCase()),
    parse: (u) => {
      let text = param(u, 'text', 'q');
      let sl = param(u, 'sl');
      let tl = param(u, 'tl');
      // Legacy "#view=home&op=translate&sl=ja&tl=en&text=..." / "#ja/en/text"
      if (!text && u.hash) {
        const h = u.hash.slice(1);
        if (h.includes('=')) {
          const hp = new URLSearchParams(h);
          text = hp.get('text');
          sl = hp.get('sl');
          tl = hp.get('tl');
        } else {
          const [a, b, ...rest] = h.split('/');
          sl = a ?? null;
          tl = b ?? null;
          text = rest.length ? safeDecode(rest.join('/')) : null;
        }
      }
      return translationParse(text, sl, tl);
    },
  },
  {
    id: 'deepl',
    label: 'DeepL',
    category: 'translation',
    defaultEnabled: false,
    matches: hostEndsWith('deepl.com'),
    parse: (u) => {
      // https://www.deepl.com/translator#ja/en/%E6%89%BF%E3%82%8B  (or /en/translator#...)
      if (!u.pathname.includes('translator') || !u.hash) return null;
      const [sl, tl, ...rest] = u.hash.slice(1).split('/');
      const text = rest.length ? safeDecode(rest.join('/')) : null;
      return translationParse(text, sl?.toLowerCase() ?? null, tl?.toLowerCase().slice(0, 2) ?? null);
    },
  },
];

export const ALL_SOURCES: readonly SourceDef[] = [
  ...searchEngines,
  ...dictionaries,
  ...grammar,
  ...pronunciation,
  ...translation,
];

export function findSource(url: URL): SourceDef | undefined {
  return ALL_SOURCES.find((s) => s.matches(url));
}

export function sourceById(id: string): SourceDef | undefined {
  return ALL_SOURCES.find((s) => s.id === id);
}

/** Human-readable source label (custom domains and AI candidates use the host). */
export function sourceLabel(id: string): string {
  return sourceById(id)?.label ?? id;
}

export const CATEGORY_LABELS: Record<SourceCategory, string> = {
  searchEngine: 'Search engines',
  dictionary: 'Dictionary sites',
  grammar: 'Grammar sites',
  pronunciation: 'Pronunciation / pitch-accent sites',
  translation: 'Translation sites',
  japaneseTitle: 'Other pages with Japanese in the title',
  custom: 'Custom domains',
};
