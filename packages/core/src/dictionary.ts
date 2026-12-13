import { cleanTerm, toHiragana } from './japanese';

/**
 * Compact dictionary format produced by `scripts/build-dict.mjs` from
 * jmdict-simplified (JMdict/KANJIDIC2 © EDRDG, CC BY-SA 4.0).
 *
 * words: [id, kanji[], kana[], senses (each a list of glosses), partsOfSpeech]
 * kanji: [literal, meanings[], onyomi[], kunyomi[]]
 */
export type CompactWord = [id: number, kanji: string[], kana: string[], senses: string[][], pos: string[]];
export type CompactKanji = [literal: string, meanings: string[], on: string[], kun: string[]];

export interface CompactDictionary {
  version: 1;
  source: string;
  /** e.g. "jmdict-eng-common 3.6.1+20250101" or "sample". */
  label: string;
  words: CompactWord[];
  kanji?: CompactKanji[];
}

export interface WordEntry {
  id: number;
  kanji: string[];
  kana: string[];
  senses: string[][];
  pos: string[];
}

export interface KanjiEntry {
  literal: string;
  meanings: string[];
  on: string[];
  kun: string[];
}

const toWord = (w: CompactWord): WordEntry => ({ id: w[0], kanji: w[1], kana: w[2], senses: w[3], pos: w[4] });

export class Dictionary {
  readonly label: string;
  private words: CompactWord[];
  private byForm = new Map<string, number[]>();
  private kanji = new Map<string, KanjiEntry>();
  private glossIndex: Map<string, number[]> | null = null;

  constructor(data: CompactDictionary) {
    this.label = data.label;
    this.words = data.words;
    data.words.forEach((w, i) => {
      for (const f of [...w[1], ...w[2]]) {
        const key = Dictionary.formKey(f);
        const list = this.byForm.get(key);
        if (list) list.push(i);
        else this.byForm.set(key, [i]);
      }
    });
    for (const k of data.kanji ?? []) this.kanji.set(k[0], { literal: k[0], meanings: k[1], on: k[2], kun: k[3] });
  }

  static formKey(s: string): string {
    return toHiragana(cleanTerm(s).normalize('NFKC'));
  }

  get size(): number {
    return this.words.length;
  }

  /** Entries whose kanji or kana form matches the term (katakana/hiragana-insensitive). */
  lookup(term: string): WordEntry[] {
    const exact = (this.byForm.get(Dictionary.formKey(term)) ?? []).map((i) => toWord(this.words[i]!));
    // Prefer entries whose written form matches exactly over reading-only matches.
    return exact.sort((a, b) => Number(b.kanji.includes(term) || b.kana.includes(term)) - Number(a.kanji.includes(term) || a.kana.includes(term)));
  }

  lookupKanji(char: string): KanjiEntry | undefined {
    return this.kanji.get(char);
  }

  /** Readings (hiragana) for a written form. */
  readingsFor(term: string): string[] {
    const entries = this.lookup(term).filter((e) => e.kanji.includes(term) || e.kana.includes(term));
    return [...new Set(entries.flatMap((e) => e.kana.map(toHiragana)))];
  }

  /** Reverse lookup by English gloss (for English-term items like "thank you"). */
  searchGloss(english: string, limit = 5): WordEntry[] {
    const q = english.toLowerCase().replace(/^to\s+/, '').trim();
    if (!q) return [];
    if (!this.glossIndex) {
      this.glossIndex = new Map();
      this.words.forEach((w, i) => {
        for (const sense of w[3]) {
          for (const g of sense) {
            const key = g.toLowerCase().replace(/^to\s+/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
            const list = this.glossIndex!.get(key);
            if (list) list.push(i);
            else this.glossIndex!.set(key, [i]);
          }
        }
      });
    }
    return [...new Set(this.glossIndex.get(q) ?? [])].slice(0, limit).map((i) => toWord(this.words[i]!));
  }
}
