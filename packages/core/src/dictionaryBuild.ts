import type { CompactDictionary, CompactKanji, CompactWord } from './dictionary';

/**
 * Convert jmdict-simplified JSON (https://github.com/scriptin/jmdict-simplified)
 * into the compact format bundled with the extension. Only the fields the
 * quiz needs are kept, which shrinks the common-words file several times over.
 */

interface JmText {
  text: string;
  common?: boolean;
}
interface JmGloss {
  lang?: string;
  text: string;
}
interface JmSense {
  partOfSpeech?: string[];
  gloss?: JmGloss[];
}
interface JmWord {
  id: string | number;
  kanji?: JmText[];
  kana?: JmText[];
  sense?: JmSense[];
}
export interface JmdictSimplified {
  version?: string;
  dictDate?: string;
  words: JmWord[];
}

interface KdReading {
  type: string;
  value: string;
}
interface KdMeaning {
  lang?: string;
  value: string;
}
interface KdCharacter {
  literal: string;
  misc?: { grade?: number | null; frequency?: number | null; jlptLevel?: number | null };
  readingMeaning?: { groups?: Array<{ readings?: KdReading[]; meanings?: KdMeaning[] }> } | null;
}
export interface KanjidicSimplified {
  version?: string;
  characters: KdCharacter[];
}

export interface CompactOptions {
  maxSenses?: number;
  maxGlossesPerSense?: number;
  /** Keep only kanji with a school grade, frequency rank or JLPT level. */
  commonKanjiOnly?: boolean;
}

export function compactWords(src: JmdictSimplified, o: CompactOptions = {}): CompactWord[] {
  const maxSenses = o.maxSenses ?? 5;
  const maxGlosses = o.maxGlossesPerSense ?? 4;
  const out: CompactWord[] = [];
  for (const w of src.words) {
    const senses = (w.sense ?? [])
      .map((s) => (s.gloss ?? []).filter((g) => !g.lang || g.lang === 'eng').map((g) => g.text).slice(0, maxGlosses))
      .filter((g) => g.length > 0)
      .slice(0, maxSenses);
    if (senses.length === 0) continue;
    out.push([
      Number(w.id),
      (w.kanji ?? []).map((k) => k.text),
      (w.kana ?? []).map((k) => k.text),
      senses,
      w.sense?.[0]?.partOfSpeech ?? [],
    ]);
  }
  return out;
}

export function compactKanji(src: KanjidicSimplified, o: CompactOptions = {}): CompactKanji[] {
  const out: CompactKanji[] = [];
  for (const c of src.characters) {
    const m = c.misc ?? {};
    if ((o.commonKanjiOnly ?? true) && !m.grade && !m.frequency && !m.jlptLevel) continue;
    const groups = c.readingMeaning?.groups ?? [];
    const readings = groups.flatMap((g) => g.readings ?? []);
    const meanings = groups.flatMap((g) => g.meanings ?? []).filter((x) => !x.lang || x.lang === 'en');
    out.push([
      c.literal,
      meanings.map((x) => x.value).slice(0, 6),
      readings.filter((r) => r.type === 'ja_on').map((r) => r.value),
      readings.filter((r) => r.type === 'ja_kun').map((r) => r.value),
    ]);
  }
  return out;
}

export function buildCompactDictionary(
  jmdict: JmdictSimplified,
  kanjidic: KanjidicSimplified | null,
  label: string,
  o: CompactOptions = {},
): CompactDictionary {
  const d: CompactDictionary = {
    version: 1,
    source: 'jmdict-simplified (JMdict/KANJIDIC2 © EDRDG, CC BY-SA 4.0)',
    label,
    words: compactWords(jmdict, o),
  };
  if (kanjidic) d.kanji = compactKanji(kanjidic, o);
  return d;
}
