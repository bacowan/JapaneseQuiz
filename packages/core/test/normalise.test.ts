import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { gunzip, loadKuromojiTokenizer } from '../src/kuromoji';
import { familyFor, itemKey, normaliseTerm, type Tokenizer } from '../src/normalise';

const require = createRequire(import.meta.url);
const dictDir = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');

let tokenizer: Tokenizer;
beforeAll(async () => {
  tokenizer = await loadKuromojiTokenizer(async (f) => {
    const b = await readFile(path.join(dictDir, f));
    return gunzip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  });
});

describe('normaliseTerm with real kuromoji', () => {
  it.each([
    ['食べた', '食べる'],
    ['食べられる', '食べる'],
    ['食べられなかった', '食べる'],
    ['食べて', '食べる'],
    ['承りました', '承る'],
    ['美しかった', '美しい'],
    ['行かない', '行く'],
    ['勉強した', '勉強する'],
    ['承る', '承る'],
    ['猫', '猫'],
    ['一期一会', '一期一会'],
    ['目が点', '目が点'],
  ])('%s → %s', (surface, lemma) => {
    expect(normaliseTerm(surface, tokenizer).lemma).toBe(lemma);
  });

  it('returns the hiragana reading of the surface form', () => {
    expect(normaliseTerm('承る', tokenizer)).toEqual({ surface: '承る', lemma: '承る', reading: 'うけたまわる' });
  });

  it('leaves grammar points, single kanji and English untouched', () => {
    expect(normaliseTerm('ばかり', tokenizer, 'grammar').lemma).toBe('ばかり');
    expect(normaliseTerm('承', tokenizer).lemma).toBe('承');
    expect(normaliseTerm('thank you', tokenizer).lemma).toBe('thank you');
  });

  it('cleans width and whitespace before tokenising', () => {
    expect(normaliseTerm(' ﾀﾍﾞﾀ ', tokenizer).surface).toBe('タベタ');
  });
});

describe('normaliseTerm without a tokenizer', () => {
  it('falls back to the cleaned surface form', () => {
    expect(normaliseTerm('食べた', null)).toEqual({ surface: '食べた', lemma: '食べた' });
  });
});

describe('families and keys', () => {
  it.each([
    ['承る', 'meaning', 'ja', 'vocab'],
    ['承る', 'usage', 'ja', 'vocab'],
    ['承る', 'unknown', 'ja', 'vocab'],
    ['承る', 'reading', 'ja', 'reading'],
    ['雨', 'pitch', 'ja', 'kanji'],
    ['雨', 'meaning', 'ja', 'kanji'],
    ['ばかり', 'grammar', 'ja', 'grammar'],
    ['thank you', 'meaning', 'en', 'vocab'],
  ] as const)('%s/%s → %s', (lemma, type, lang, family) => {
    expect(familyFor(lemma, type, lang)).toBe(family);
  });
  it('keys are case/width-insensitive', () => {
    expect(itemKey('vocab', 'Thank  You')).toBe(itemKey('vocab', 'thank you'));
    expect(itemKey('vocab', 'ｳｹﾀﾏﾜﾙ')).toBe(itemKey('vocab', 'ウケタマワル'));
  });
});
