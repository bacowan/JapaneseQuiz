import { describe, expect, it } from 'vitest';
import { analyseQuery } from '../src/query';

describe('analyseQuery – Japanese with a lookup pattern → lookup', () => {
  it.each([
    ['承る 意味', ['承る'], 'meaning'],
    ['承る意味', ['承る'], 'meaning'],
    ['承るの意味', ['承る'], 'meaning'],
    ['承るとは', ['承る'], 'meaning'],
    ['承る って何', ['承る'], 'meaning'],
    ['承るってどういう意味', ['承る'], 'meaning'],
    ['承る 読み方', ['承る'], 'reading'],
    ['承るの読み方', ['承る'], 'reading'],
    ['承る 読み', ['承る'], 'reading'],
    ['意味 承る', ['承る'], 'meaning'],
    ['承る 使い方', ['承る'], 'usage'],
    ['承る 例文', ['承る'], 'usage'],
    ['一期一会 語源', ['一期一会'], 'meaning'],
    ['ありがとう 漢字', ['ありがとう'], 'reading'],
    ['承る 英語', ['承る'], 'meaning'],
    ['ばかり 文法', ['ばかり'], 'grammar'],
    ['雨 アクセント', ['雨'], 'pitch'],
    ['承る meaning', ['承る'], 'meaning'],
    ['meaning of 承る', ['承る'], 'meaning'],
    ['承る reading', ['承る'], 'reading'],
    ['承る pronunciation', ['承る'], 'reading'],
    ['ばかり grammar', ['ばかり'], 'grammar'],
    ['承る 意味 読み方', ['承る'], 'reading'],
    ['目 が 点 意味', ['目が点'], 'meaning'],
    ['ｳｹﾀﾏﾜﾙ 意味', ['ウケタマワル'], 'meaning'],
  ] as const)('%s', (q, terms, type) => {
    expect(analyseQuery(q)).toEqual({ kind: 'lookup', terms: [...terms], lookupType: type, termLang: 'ja' });
  });

  it.each([
    ['はとがの違い', ['は', 'が']],
    ['は vs が', ['は', 'が']],
    ['は が 違い', ['は', 'が']],
    ['ところとところでの違い', ['ところ', 'ところで']],
    ['見る 観る 違い', ['見る', '観る']],
    ['difference between 見る and 観る', ['見る', '観る']],
  ])('comparison %s', (q, terms) => {
    expect(analyseQuery(q)).toEqual({ kind: 'lookup', terms, lookupType: 'usage', termLang: 'ja' });
  });
});

describe('analyseQuery – bare Japanese → AI candidate', () => {
  it.each(['承る', '渋谷 ラーメン', '意味がわかると怖い話', '大事なことは', '天気 東京'])('%s', (q) => {
    expect(analyseQuery(q)).toEqual({ kind: 'bare', termGuess: q });
  });
});

describe('analyseQuery – English lookups of Japanese → lookup', () => {
  it.each([
    ['how to say thank you in japanese', 'thank you', 'en'],
    ['How do you say thank you in Japanese?', 'thank you', 'en'],
    ['japanese word for tired', 'tired', 'en'],
    ['good morning in japanese', 'good morning', 'en'],
    ['what does sumimasen mean in japanese', 'すみません', 'ja'],
    ['ganbatte japanese meaning', 'がんばって', 'ja'],
    ['tsundoku meaning japanese', 'つんどく', 'ja'],
  ] as const)('%s', (q, term, lang) => {
    expect(analyseQuery(q)).toMatchObject({ kind: 'lookup', terms: [term], termLang: lang, lookupType: 'meaning' });
  });

  it('reading lookups in romaji', () => {
    expect(analyseQuery('kanpai japanese pronunciation')).toMatchObject({
      kind: 'lookup',
      terms: ['かんぱい'],
      lookupType: 'reading',
    });
  });
});

describe('analyseQuery – unrelated → none', () => {
  it.each(['weather tomorrow', 'typescript generics', 'japanese restaurant near me', '', '   ', 'meaning of life'])(
    '%s',
    (q) => {
      expect(analyseQuery(q)).toEqual({ kind: 'none' });
    },
  );
});
