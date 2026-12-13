import { describe, expect, it } from 'vitest';
import { buildCompactDictionary } from '../src/dictionaryBuild';
import { Dictionary } from '../src/dictionary';

/** Shape of jmdict-simplified 3.x (abridged). */
const jmdict = {
  version: '3.6.1',
  dictDate: '2025-01-01',
  words: [
    {
      id: '1366620',
      kanji: [{ common: true, text: '承る', tags: [] }],
      kana: [{ common: true, text: 'うけたまわる', tags: [], appliesToKanji: ['*'] }],
      sense: [
        {
          partOfSpeech: ['v5r', 'vt', 'hum'],
          gloss: [
            { lang: 'eng', gender: null, type: null, text: 'to hear' },
            { lang: 'eng', gender: null, type: null, text: 'to be told' },
            { lang: 'eng', gender: null, type: null, text: 'to know' },
            { lang: 'eng', gender: null, type: null, text: 'to receive (order)' },
            { lang: 'eng', gender: null, type: null, text: 'extra' },
          ],
        },
        { partOfSpeech: [], gloss: [{ lang: 'ger', text: 'hören' }] },
      ],
    },
    { id: '2', kanji: [], kana: [{ text: 'ない' }], sense: [] },
  ],
};

const kanjidic = {
  characters: [
    {
      literal: '雨',
      misc: { grade: 1, frequency: 950, jlptLevel: 4 },
      readingMeaning: {
        groups: [
          {
            readings: [
              { type: 'pinyin', value: 'yu3' },
              { type: 'ja_on', value: 'ウ' },
              { type: 'ja_kun', value: 'あめ' },
            ],
            meanings: [
              { lang: 'en', value: 'rain' },
              { lang: 'fr', value: 'pluie' },
            ],
          },
        ],
      },
    },
    { literal: '𠀋', misc: { grade: null, frequency: null, jlptLevel: null }, readingMeaning: null },
  ],
};

describe('buildCompactDictionary', () => {
  it('keeps only what the quiz needs', () => {
    const d = buildCompactDictionary(jmdict, kanjidic, 'test');
    expect(d.words).toEqual([[1366620, ['承る'], ['うけたまわる'], [['to hear', 'to be told', 'to know', 'to receive (order)']], ['v5r', 'vt', 'hum']]]);
    expect(d.kanji).toEqual([['雨', ['rain'], ['ウ'], ['あめ']]]);
    const dict = new Dictionary(d);
    expect(dict.readingsFor('承る')).toEqual(['うけたまわる']);
  });
});
