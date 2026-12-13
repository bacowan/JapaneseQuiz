import { describe, expect, it } from 'vitest';
import { mergeEventIntoItem } from '../src/aggregate';
import { Dictionary } from '../src/dictionary';
import { buildCard, checkReading, makeCloze, normaliseReadingInput, provenanceText } from '../src/quiz';
import type { Item, LookupEvent } from '../src/types';
import { T0, ev, sampleDict } from './helpers/fixtures';

const dict = new Dictionary(sampleDict);
const itemFrom = (e: LookupEvent, over: Partial<Item> = {}): Item => ({ ...mergeEventIntoItem(undefined, e, T0).item, ...over });

describe('Dictionary', () => {
  it('looks up by kanji or kana (katakana-insensitive)', () => {
    expect(dict.lookup('承る').map((e) => e.id)).toEqual([1]);
    expect(dict.lookup('うけたまわる').map((e) => e.id)).toEqual([1]);
    expect(dict.lookup('ウケタマワル').map((e) => e.id)).toEqual([1]);
    expect(dict.lookup('ありがとう').map((e) => e.id)).toEqual([3, 4]);
    expect(dict.lookup('nothing')).toEqual([]);
  });
  it('returns readings for a written form', () => {
    expect(dict.readingsFor('雨')).toEqual(['あめ']);
    expect(dict.readingsFor('承る')).toEqual(['うけたまわる']);
  });
  it('reverse-looks up English glosses', () => {
    expect(dict.searchGloss('thank you').map((e) => e.id)).toEqual([3, 4]);
    expect(dict.searchGloss('eat').map((e) => e.id)).toEqual([2]);
  });
  it('has kanji entries', () => {
    expect(dict.lookupKanji('雨')).toEqual({ literal: '雨', meanings: ['rain'], on: ['ウ'], kun: ['あめ', 'あま-'] });
  });
});

describe('reading check', () => {
  it.each([
    ['うけたまわる', true],
    ['uketamawaru', true],
    ['UKETAMAWARU', true],
    ['ウケタマワル', true],
    [' uke tamawaru ', true],
    ['uketamaru', false],
    ['', false],
  ])('%s → %s', (input, ok) => {
    expect(checkReading(input, ['うけたまわる'])).toBe(ok);
  });
  it('handles n/ん and long vowels', () => {
    expect(normaliseReadingInput('konnichiha')).toBe('こんにちは');
    expect(checkReading("kan'i", ['かんい'])).toBe(true);
    expect(checkReading('ra-men', ['らーめん'])).toBe(true);
  });
});

describe('cloze', () => {
  it('blanks the longest matching form', () => {
    expect(makeCloze('ご注文を承りました', ['承る', '承り'])).toBe('ご注文を＿＿＿ました');
    expect(makeCloze('関係ない文', ['承る'])).toBeNull();
  });
});

describe('provenance', () => {
  it('formats source, date and device', () => {
    const e = ev({ term: '承る', device: 'synced', visitedAt: Date.UTC(2026, 11, 1, 3) });
    expect(provenanceText(itemFrom(e), e)).toBe('You looked this up on Jisho.org, Tue 1 Dec (phone)');
    const desk = ev({ term: '承る', source: 'google' });
    expect(provenanceText(itemFrom(desk, { lookupCount: 3 }), desk)).toBe(
      'You looked this up on Google, Tue 1 Dec (this computer) – 3 lookups in total',
    );
  });
});

describe('buildCard', () => {
  it('meaning card for vocab', () => {
    const e = ev({ term: '承る' });
    const c = buildCard(itemFrom(e), e, dict);
    expect(c).toMatchObject({ kind: 'meaning', prompt: '承る', answer: { readings: ['うけたまわる'] } });
    expect(c.answer.entries[0]!.senses[0]).toContain('to hear');
    expect(c.sourceUrl).toBe(e.url);
  });

  it('reading card for reading lookups of kanji words', () => {
    const e = ev({ term: '承る', lookupType: 'reading' });
    expect(buildCard(itemFrom(e), e, dict)).toMatchObject({ kind: 'reading', acceptedReadings: ['うけたまわる'] });
  });

  it('falls back to meaning when no reading is known', () => {
    const e = ev({ term: '未知語', lookupType: 'reading' });
    expect(buildCard(itemFrom(e), e, dict).kind).toBe('meaning');
  });

  it('cloze when a context sentence exists', () => {
    const e = ev({ term: '承り', lemma: '承る', contextSentence: 'ご注文を承りました' });
    expect(buildCard(itemFrom(e), e, dict)).toMatchObject({ kind: 'cloze', clozeSentence: 'ご注文を＿＿＿ました' });
  });

  it('kanji card for single kanji', () => {
    const e = ev({ term: '雨' });
    const c = buildCard(itemFrom(e), e, dict);
    expect(c.kind).toBe('kanji');
    expect(c.answer.kanji?.meanings).toEqual(['rain']);
  });

  it('grammar card', () => {
    const e = ev({ term: 'ばかり', lookupType: 'grammar', source: 'bunpro' });
    expect(buildCard(itemFrom(e), e, dict).kind).toBe('grammar');
  });

  it('production card for English terms', () => {
    const e = ev({ term: 'thank you', termLang: 'en', source: 'google' });
    const c = buildCard(itemFrom(e), e, dict);
    expect(c.kind).toBe('production');
    expect(c.answer.entries.map((x) => x.id)).toEqual([3, 4]);
  });

  it('works without a dictionary', () => {
    const e = ev({ term: '承る' });
    expect(buildCard(itemFrom(e), e, null)).toMatchObject({ kind: 'meaning', answer: { entries: [] } });
  });
});
