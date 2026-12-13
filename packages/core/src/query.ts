import * as wanakana from 'wanakana';
import { cleanTerm, hasJapanese } from './japanese';
import type { LookupType, TermLang } from './types';

/**
 * Analyse a search-engine query.
 *
 * - `lookup`: the query contains a lookup pattern together with Japanese, or is
 *   an English lookup of Japanese ("how to say thank you in japanese").
 * - `bare`: Japanese text but no lookup pattern (承る, 渋谷 ラーメン) – only an
 *   on-device AI classifier may decide whether it is a language lookup.
 * - `none`: nothing to do with Japanese.
 */
export type QueryAnalysis =
  | { kind: 'lookup'; terms: string[]; lookupType: LookupType; termLang: TermLang }
  | { kind: 'bare'; termGuess: string }
  | { kind: 'none' };

/** Japanese lookup suffixes/tokens, mapped to lookup type. Longest first. */
const JA_PATTERNS: ReadonlyArray<[string, LookupType]> = [
  ['ってどういう意味', 'meaning'],
  ['どういう意味', 'meaning'],
  ['ってなに', 'meaning'],
  ['って何', 'meaning'],
  ['とは何', 'meaning'],
  ['読み仮名', 'reading'],
  ['よみかた', 'reading'],
  ['ふりがな', 'reading'],
  ['読み方', 'reading'],
  ['書き方', 'reading'],
  ['アクセント', 'pitch'],
  ['使い分け', 'usage'],
  ['使い方', 'usage'],
  ['例文', 'usage'],
  ['用法', 'usage'],
  ['違い', 'usage'],
  ['文法', 'grammar'],
  ['語源', 'meaning'],
  ['由来', 'meaning'],
  ['英語', 'meaning'],
  ['英訳', 'meaning'],
  ['意味', 'meaning'],
  ['いみ', 'meaning'],
  ['発音', 'reading'],
  ['読み', 'reading'],
  ['漢字', 'reading'],
  ['とは', 'meaning'],
];

/** English lookup words that may accompany Japanese text. */
const EN_PATTERNS: ReadonlyArray<[RegExp, LookupType]> = [
  [/\bpitch\s*accent\b/, 'pitch'],
  [/\bpronunciation\b|\bpronounce\b/, 'reading'],
  [/\breading\b|\bfurigana\b|\bhow to read\b/, 'reading'],
  [/\bgrammar\b/, 'grammar'],
  [/\busage\b|\bexample sentences?\b|\bhow to use\b/, 'usage'],
  [/\bvs\.?\b|\bdifference\b/, 'usage'],
  [/\bkanji\b/, 'reading'],
  [/\bmeaning\b|\bmean\b|\bdefinition\b|\bdefine\b|\btranslat\w*\b|\bin english\b|\bhow to say\b|\bin japanese\b/, 'meaning'],
];

/** English filler words removed when extracting a Japanese term. */
const EN_NOISE = new Set(
  (
    'meaning mean means definition define translation translate translated in english japanese ' +
    'reading read how to say pronunciation pronounce vs vs. difference between and grammar usage use ' +
    'example examples sentence sentences kanji pitch accent jisho what does do is the of word furigana'
  ).split(' '),
);

const TRAILING_PARTICLES = /(?:って|とは|の|は|を|が|と)$/;
/** Remove a dangling particle, unless the particle is the whole term (は vs が). */
const stripParticle = (s: string): string => s.replace(TRAILING_PARTICLES, '') || s;
/** Priority when a query matches several patterns. */
const TYPE_PRIORITY: LookupType[] = ['grammar', 'pitch', 'reading', 'usage', 'meaning'];

function pickType(types: LookupType[]): LookupType {
  for (const t of TYPE_PRIORITY) if (types.includes(t)) return t;
  return 'unknown';
}

/** Strip lookup suffixes (and dangling particles) from the end of a segment. */
function stripJaSuffixes(seg: string, found: LookupType[]): string {
  let s = seg;
  for (let guard = 0; guard < 8; guard++) {
    const before = s;
    for (const [p, t] of JA_PATTERNS) {
      // "〜ことは" ("the thing is…") is not the lookup suffix とは.
      if (p === 'とは' && s.endsWith('ことは')) continue;
      if (s.endsWith(p) && s.length >= p.length) {
        s = s.slice(0, -p.length);
        found.push(t);
        break;
      }
    }
    if (s !== before) {
      s = stripParticle(s);
      continue;
    }
    break;
  }
  return s;
}

/** Convert a romaji word to kana if it converts cleanly (no Latin left). */
function romajiToKana(word: string): string | null {
  const w = word.trim().toLowerCase();
  if (!/^[a-z' -]+$/.test(w) || w.length < 2) return null;
  const kana = wanakana.toHiragana(w.replace(/[\s'-]+/g, ''));
  if (/[a-z]/i.test(kana)) return null;
  return kana;
}

const EN_LOOKUP_RULES: ReadonlyArray<{ re: RegExp; lang: 'en' | 'romaji'; type?: LookupType }> = [
  { re: /^how (?:do (?:you|i|we) |to |would you |can i )?(?:say|write) (.+?) in japanese$/, lang: 'en' },
  { re: /^(?:what is |what's )?(?:the )?japanese (?:word|term|phrase|kanji) for (.+)$/, lang: 'en' },
  { re: /^(?:what does |what is |what's )(.+?) mean(?:ing)? in (?:japanese|english)$/, lang: 'romaji' },
  { re: /^(?:what does |what is |what's )(.+?) mean(?:ing)?$/, lang: 'romaji' },
  { re: /^(?:the )?meaning of (?:the )?(?:japanese (?:word )?)?(.+?)(?: in japanese)?$/, lang: 'romaji' },
  { re: /^how to (?:read|pronounce) (.+?)(?: in japanese)?$/, lang: 'romaji', type: 'reading' },
  { re: /^(.+?) japanese (?:meaning|definition|translation)$/, lang: 'romaji' },
  { re: /^(.+?) (?:meaning|definition) (?:in )?japanese$/, lang: 'romaji' },
  { re: /^(.+?) japanese (?:pronunciation|reading)$/, lang: 'romaji', type: 'reading' },
  { re: /^(.+?) japanese pitch accent$/, lang: 'romaji', type: 'pitch' },
  { re: /^(.+?) japanese grammar$/, lang: 'romaji', type: 'grammar' },
  { re: /^(.+?) in japanese$/, lang: 'en' },
];

function analyseEnglishOnly(q: string): QueryAnalysis {
  const lower = q.toLowerCase().replace(/[?!.]+$/, '').trim();
  if (!/\bjapanese\b/.test(lower) && !/\b(?:jisho)\b/.test(lower)) return { kind: 'none' };
  for (const rule of EN_LOOKUP_RULES) {
    const m = rule.re.exec(lower);
    if (!m?.[1]) continue;
    const raw = m[1].replace(/^["'“]|["'”]$/g, '').trim();
    if (!raw) continue;
    if (rule.lang === 'romaji') {
      const kana = romajiToKana(raw);
      return kana
        ? { kind: 'lookup', terms: [kana], lookupType: rule.type ?? 'meaning', termLang: 'ja' }
        : { kind: 'lookup', terms: [raw], lookupType: rule.type ?? 'meaning', termLang: 'en' };
    }
    return { kind: 'lookup', terms: [raw], lookupType: rule.type ?? 'meaning', termLang: 'en' };
  }
  return { kind: 'none' };
}

/** Split "AとBの違い", "A vs B", "A B 違い" into the compared terms. */
function comparisonTerms(q: string): string[] | null {
  if (!/(違い|使い分け|差|\bvs\.?\b|\bdifference\b)/i.test(q)) return null;
  let s = q.replace(/\bdifference between\b/i, ' ').replace(/\bdifference\b/i, ' ');
  s = s.replace(/\s*(?:の)?(?:違い|使い分け|差)(?:は|って|とは)?\s*$/, '').trim();
  const clean = (parts: string[]) =>
    parts
      .map((p) => stripParticle(stripJaSuffixes(cleanTerm(p), [])))
      .filter((p) => p.length > 0 && hasJapanese(p));
  let parts = clean(s.split(/\s*(?:\bvs\.?\b|\band\b|・|、|,|\/|\s)\s*/i));
  if (parts.length < 2 && !/\s/.test(s)) {
    // "AとB" – split at the first と that is not the first character.
    const i = s.indexOf('と', 1);
    if (i > 0 && i < s.length - 1) parts = clean([s.slice(0, i), s.slice(i + 1)]);
  }
  return parts.length >= 2 ? [...new Set(parts)] : null;
}

export function analyseQuery(rawQuery: string): QueryAnalysis {
  const q = cleanTerm(rawQuery);
  if (!q) return { kind: 'none' };
  if (!hasJapanese(q)) return analyseEnglishOnly(q);

  const lower = q.toLowerCase();
  const found: LookupType[] = [];
  for (const [re, t] of EN_PATTERNS) if (re.test(lower)) found.push(t);

  const comparison = comparisonTerms(q);
  if (comparison) {
    return { kind: 'lookup', terms: comparison, lookupType: 'usage', termLang: 'ja' };
  }

  const segments = q.split(/\s+/);
  const kept: string[] = [];
  for (const seg of segments) {
    if (EN_NOISE.has(seg.toLowerCase())) continue;
    const whole = JA_PATTERNS.find(([p]) => p === seg);
    if (whole) {
      found.push(whole[1]);
      continue;
    }
    const stripped = stripJaSuffixes(seg, found);
    if (stripped && hasJapanese(stripped)) kept.push(stripped);
  }

  if (found.length === 0) return { kind: 'bare', termGuess: q };
  if (kept.length === 0) return { kind: 'none' };
  const term = cleanTerm(kept.join(''));
  if (!term) return { kind: 'none' };
  return { kind: 'lookup', terms: [term], lookupType: pickType(found), termLang: 'ja' };
}
