/** Character-class helpers for Japanese text. */

const HIRAGANA = /[ぁ-ゟ]/;
const KATAKANA = /[゠-ヿㇰ-ㇿｦ-ﾟ]/;
const KANJI = /[㐀-䶿一-鿿豈-﫿々〆〇]/; // incl. 々〆〇
const JAPANESE = /[ぁ-ゟ゠-ヿㇰ-ㇿｦ-ﾟ㐀-䶿一-鿿豈-﫿々〆〇]/;

export const hasKana = (s: string): boolean => HIRAGANA.test(s) || KATAKANA.test(s);
export const hasKanji = (s: string): boolean => KANJI.test(s);
export const hasJapanese = (s: string): boolean => JAPANESE.test(s);
export const isKanjiChar = (c: string): boolean => [...c].length === 1 && KANJI.test(c);

/** True when the string is exactly one kanji character. */
export const isSingleKanji = (s: string): boolean => {
  const chars = [...s.trim()];
  return chars.length === 1 && KANJI.test(chars[0]!);
};

export const isAllKana = (s: string): boolean =>
  s.length > 0 && [...s].every((c) => HIRAGANA.test(c) || KATAKANA.test(c) || c === 'ー');

/** Katakana → hiragana (leaves everything else untouched). */
export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/**
 * Normalise a raw term: NFKC (full-width ASCII → half-width, half-width kana →
 * full-width), collapse whitespace, trim surrounding punctuation/quotes.
 */
export function cleanTerm(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”‘’「」『』【】()（）\[\]〔〕・、。,.!?！？:：;；~〜]+/, '')
    .replace(/[\s"'“”‘’「」『』【】()（）\[\]〔〕・、。,.!?！？:：;；~〜]+$/, '')
    .trim();
}

/** Safely decode a URI component (returns the input if it is malformed). */
export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}
