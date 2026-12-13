import { MemoryStore } from '../../src/storage/store';
import type { LookupEvent, LookupType } from '../../src/types';
import type { Token, Tokenizer } from '../../src/normalise';
import type { CompactDictionary } from '../../src/dictionary';

export const T0 = Date.UTC(2026, 11, 1, 3, 0, 0); // Tue 1 Dec 2026, 12:00 JST
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

let n = 0;
export function ev(over: Partial<LookupEvent> & { term: string }): LookupEvent {
  n++;
  return {
    id: `ev-${n}`,
    dedupeKey: `dk-${n}`,
    termLang: 'ja',
    lemma: over.term,
    lookupType: 'meaning' as LookupType,
    source: 'jisho',
    url: `https://jisho.org/search/${encodeURIComponent(over.term)}`,
    title: '',
    device: 'desktop',
    visitedAt: T0,
    filterStage: 'rules',
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

export const newStore = () => new MemoryStore();

/** Tiny fake tokenizer: knows a couple of inflections. */
export const fakeTokenizer: Tokenizer = {
  tokenize(text: string): Token[] {
    const table: Record<string, Token[]> = {
      食べた: [
        { surface_form: '食べ', pos: '動詞', pos_detail_1: '自立', basic_form: '食べる', reading: 'タベ' },
        { surface_form: 'た', pos: '助動詞', pos_detail_1: '*', basic_form: 'た', reading: 'タ' },
      ],
    };
    return table[text] ?? [{ surface_form: text, pos: '名詞', pos_detail_1: '一般', basic_form: text }];
  },
};

export const sampleDict: CompactDictionary = {
  version: 1,
  source: 'test',
  label: 'test',
  words: [
    [1, ['承る'], ['うけたまわる'], [['to hear', 'to be told'], ['to receive (an order)']], ['v5r']],
    [2, ['食べる'], ['たべる'], [['to eat']], ['v1']],
    [3, [], ['ありがとう'], [['thank you', 'thanks']], ['int']],
    [4, ['有難う'], ['ありがとう'], [['thank you']], ['int']],
    [5, ['雨'], ['あめ'], [['rain']], ['n']],
    [6, ['飴'], ['あめ'], [['candy']], ['n']],
  ],
  kanji: [['雨', ['rain'], ['ウ'], ['あめ', 'あま-']]],
};
