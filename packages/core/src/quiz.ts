import * as wanakana from 'wanakana';
import type { Dictionary, KanjiEntry, WordEntry } from './dictionary';
import { hasKanji, toHiragana } from './japanese';
import { sourceLabel } from './sources/registry';
import type { Item, LookupEvent } from './types';

export type CardKind = 'meaning' | 'reading' | 'cloze' | 'production' | 'kanji' | 'grammar';

export interface QuizCard {
  kind: CardKind;
  itemId: string;
  /** What is shown on the front. */
  prompt: string;
  /** Extra line under the prompt (context sentence, instruction). */
  hint?: string;
  /** Cloze: sentence with the term blanked out. */
  clozeSentence?: string;
  /** Reading cards: accepted answers in hiragana. */
  acceptedReadings?: string[];
  /** Back of the card. */
  answer: {
    term: string;
    readings: string[];
    entries: WordEntry[];
    kanji?: KanjiEntry;
    note?: string;
  };
  provenance: string;
  /** Link back to where it was looked up (latest lookup). */
  sourceUrl?: string;
}

const BLANK = '＿＿＿';

/** Blank out the term (or any surface form) in a context sentence. */
export function makeCloze(sentence: string, forms: string[]): string | null {
  for (const f of [...forms].sort((a, b) => b.length - a.length)) {
    if (f && sentence.includes(f)) return sentence.split(f).join(BLANK);
  }
  return null;
}

/** Device label: synced visits come from the user's other devices (usually the phone). */
export function deviceLabel(device: LookupEvent['device']): string {
  return device === 'synced' ? 'phone' : 'this computer';
}

export function formatLookupDate(t: number, locale = 'en-GB'): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(t));
}

/** "You looked this up on Jisho, Tue 3 Dec (phone)" – plus a count for repeats. */
export function provenanceText(item: Item, latest: LookupEvent | undefined): string {
  if (!latest) return `Looked up ${item.lookupCount}×`;
  const base = `You looked this up on ${sourceLabel(latest.source)}, ${formatLookupDate(latest.visitedAt)} (${deviceLabel(latest.device)})`;
  return item.lookupCount > 1 ? `${base} – ${item.lookupCount} lookups in total` : base;
}

/** Normalise typed input (romaji or kana) for comparison. */
export function normaliseReadingInput(input: string): string {
  const s = input.trim().normalize('NFKC').replace(/\s+/g, '');
  return toHiragana(wanakana.toHiragana(s, { passRomaji: false })).replace(/[ー－]/g, 'ー');
}

export function checkReading(input: string, accepted: string[]): boolean {
  const got = normaliseReadingInput(input);
  if (!got) return false;
  return accepted.some((a) => toHiragana(a) === got);
}

/**
 * Choose the card type for an item (rule-based, no AI):
 * - context sentence → cloze
 * - reading/pitch lookups of kanji words → type the reading
 * - single kanji → kanji card (meanings + readings)
 * - grammar → recall meaning/usage
 * - English terms ("thank you") → produce the Japanese
 * - otherwise → recall the meaning
 */
export function buildCard(item: Item, latest: LookupEvent | undefined, dict: Dictionary | null): QuizCard {
  const term = item.surfaces[0] ?? item.lemma;
  const entries = dict ? (item.termLang === 'en' ? dict.searchGloss(item.lemma) : dict.lookup(item.lemma)) : [];
  const readings = dict && item.termLang === 'ja' ? dict.readingsFor(item.lemma) : [];
  const base = {
    itemId: item.id,
    provenance: provenanceText(item, latest),
    ...(latest?.url ? { sourceUrl: latest.url } : {}),
  };
  const answer = { term: item.lemma, readings, entries };

  if (item.termLang === 'en') {
    return {
      ...base,
      kind: 'production',
      prompt: item.lemma,
      hint: 'How do you say this in Japanese?',
      answer: { ...answer, ...(entries.length ? {} : { note: 'No dictionary match – check the source page.' }) },
    };
  }
  if (item.family === 'grammar') {
    return {
      ...base,
      kind: 'grammar',
      prompt: item.lemma,
      hint: 'Grammar point – recall its meaning and how it is used.',
      answer: { ...answer, note: 'Open the source page to check the explanation.' },
    };
  }
  const context = item.contexts[0];
  if (context) {
    const cloze = makeCloze(context, [...item.surfaces, item.lemma]);
    if (cloze) {
      return { ...base, kind: 'cloze', prompt: cloze, clozeSentence: cloze, hint: 'Which word fits the blank?', answer };
    }
  }
  if (item.family === 'kanji') {
    const k = dict?.lookupKanji(item.lemma);
    return {
      ...base,
      kind: 'kanji',
      prompt: item.lemma,
      hint: 'Recall the meaning and readings of this kanji.',
      answer: { ...answer, ...(k ? { kanji: k } : {}) },
    };
  }
  if (item.family === 'reading' && hasKanji(item.lemma) && readings.length > 0) {
    return {
      ...base,
      kind: 'reading',
      prompt: item.lemma,
      hint: 'Type the reading (romaji is converted to kana).',
      acceptedReadings: readings,
      answer,
    };
  }
  return {
    ...base,
    kind: 'meaning',
    prompt: item.lemma,
    ...(context ? { hint: context } : {}),
    answer,
  };
}
