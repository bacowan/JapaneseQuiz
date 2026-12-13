import { cleanTerm, hasJapanese, isSingleKanji, toHiragana } from './japanese';
import type { LookupFamily, LookupType, TermLang } from './types';

/** Minimal morphological token (subset of kuromoji's IpadicFeatures). */
export interface Token {
  surface_form: string;
  /** 品詞: 名詞, 動詞, 形容詞, 助動詞, 助詞, … */
  pos: string;
  pos_detail_1: string;
  /** Dictionary form, or "*" for unknown words. */
  basic_form: string;
  reading?: string;
}

/** Anything that can split Japanese text into tokens (kuromoji in production, a fake in tests). */
export interface Tokenizer {
  tokenize(text: string): Token[];
}

export interface NormalisedTerm {
  surface: string;
  lemma: string;
  /** Hiragana reading of the surface form, when the tokenizer knows it. */
  reading?: string;
}

const INFLECTABLE = new Set(['動詞', '形容詞', '形容動詞']);

/** Tokens that may follow an inflectable word without changing its lemma. */
function isInflectionTail(t: Token): boolean {
  if (t.pos === '助動詞') return true;
  if (t.pos === '動詞' && (t.pos_detail_1 === '接尾' || t.pos_detail_1 === '非自立')) return true;
  if (t.pos === '助詞' && (t.pos_detail_1 === '接続助詞' || t.surface_form === 'て' || t.surface_form === 'で')) return true;
  if (t.pos === '形容詞' && t.pos_detail_1 === '非自立') return true;
  return false;
}

/**
 * Reduce a looked-up term to its dictionary form:
 * 食べた → 食べる, 食べられる → 食べる, 美しかった → 美しい.
 * Multi-word phrases (目が点, 一期一会) keep their surface form.
 */
export function normaliseTerm(raw: string, tokenizer: Tokenizer | null, lookupType: LookupType = 'meaning'): NormalisedTerm {
  const surface = cleanTerm(raw);
  if (!surface || !hasJapanese(surface) || lookupType === 'grammar' || isSingleKanji(surface) || !tokenizer) {
    return { surface, lemma: surface };
  }
  const tokens = tokenizer.tokenize(surface).filter((t) => t.surface_form.trim() !== '');
  if (tokens.length === 0) return { surface, lemma: surface };

  const readingOf = (ts: Token[]) =>
    ts.every((t) => t.reading && t.reading !== '*') ? toHiragana(ts.map((t) => t.reading).join('')) : undefined;
  const reading = readingOf(tokens);
  const withReading = (lemma: string): NormalisedTerm => (reading ? { surface, lemma, reading } : { surface, lemma });

  const first = tokens[0]!;
  const base = first.basic_form && first.basic_form !== '*' ? first.basic_form : first.surface_form;
  if (tokens.length === 1) return withReading(base);
  if (INFLECTABLE.has(first.pos) && tokens.slice(1).every(isInflectionTail)) {
    return withReading(base);
  }
  // サ変 nouns + する (勉強した → 勉強する)
  if (
    first.pos === '名詞' &&
    first.pos_detail_1 === 'サ変接続' &&
    tokens[1]?.basic_form === 'する' &&
    tokens.slice(2).every(isInflectionTail)
  ) {
    return withReading(first.surface_form + 'する');
  }
  return withReading(surface);
}

/** lookupType → item family. Single kanji are tracked as kanji items. */
export function familyFor(lemma: string, lookupType: LookupType, termLang: TermLang): LookupFamily {
  if (lookupType === 'grammar') return 'grammar';
  if (termLang === 'ja' && isSingleKanji(lemma)) return 'kanji';
  if (lookupType === 'reading' || lookupType === 'pitch') return 'reading';
  return 'vocab';
}

export function itemKey(family: LookupFamily, lemma: string): string {
  return `${family}:${termKeyForm(lemma)}`;
}

/** Case/width-insensitive form used in keys (English terms are lower-cased). */
export function termKeyForm(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}
