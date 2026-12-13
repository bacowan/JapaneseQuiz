import type { Stage1Outcome } from './filter';
import { normaliseTerm, type Tokenizer } from './normalise';
import { normaliseUrl, uuid } from './util';
import type { FilterStage, HistoryVisit, LookupEvent, LookupType, SourceCategory, TermLang } from './types';
import { hasJapanese } from './japanese';

/** Stable key for one visit (the history API's visitId, else URL + time). */
export function visitKey(v: Pick<HistoryVisit, 'url' | 'visitedAt' | 'visitId'>): string {
  return v.visitId ? `visit:${v.visitId}` : `${normaliseUrl(v.url)}|${v.visitedAt}`;
}

export interface ExtractInput {
  visit: HistoryVisit;
  terms: string[];
  lookupType: LookupType;
  termLang?: TermLang;
  source: string;
  contextSentence?: string;
  filterStage: FilterStage;
  confidence?: number;
}

/** Build one LookupEvent per term (comparisons like "AとBの違い" give two). */
export function buildEvents(input: ExtractInput, tokenizer: Tokenizer | null, now: number): LookupEvent[] {
  const key = visitKey(input.visit);
  const events: LookupEvent[] = [];
  input.terms.forEach((rawTerm, i) => {
    const termLang: TermLang = input.termLang ?? (hasJapanese(rawTerm) ? 'ja' : 'en');
    const n = termLang === 'ja' ? normaliseTerm(rawTerm, tokenizer, input.lookupType) : { surface: rawTerm.trim(), lemma: rawTerm.trim() };
    if (!n.surface) return;
    const e: LookupEvent = {
      id: uuid(),
      dedupeKey: input.terms.length > 1 ? `${key}#${i}` : key,
      term: n.surface,
      termLang,
      lemma: n.lemma,
      lookupType: input.lookupType,
      source: input.source,
      url: input.visit.url,
      title: input.visit.title ?? '',
      device: input.visit.device,
      visitedAt: input.visit.visitedAt,
      filterStage: input.filterStage,
      createdAt: now,
      updatedAt: now,
    };
    if (input.contextSentence) e.contextSentence = input.contextSentence;
    if (input.confidence !== undefined) e.confidence = input.confidence;
    events.push(e);
  });
  return events;
}

export function eventsFromKeep(
  outcome: Extract<Stage1Outcome, { kind: 'keep' }>,
  visit: HistoryVisit,
  tokenizer: Tokenizer | null,
  now: number,
): LookupEvent[] {
  return buildEvents(
    {
      visit,
      terms: outcome.terms,
      lookupType: outcome.lookupType,
      termLang: outcome.termLang,
      source: outcome.source,
      ...(outcome.contextSentence ? { contextSentence: outcome.contextSentence } : {}),
      filterStage: 'rules',
    },
    tokenizer,
    now,
  );
}

/** A Stage 1 "AI candidate" visit, held only in memory/session storage until judged. */
export interface AiCandidate {
  url: string;
  title: string;
  visitedAt: number;
  device: HistoryVisit['device'];
  visitId?: string;
  source: string;
  category: SourceCategory;
  termGuess: string;
  query?: string;
}

export function candidateFrom(
  outcome: Extract<Stage1Outcome, { kind: 'ai-candidate' }>,
  visit: HistoryVisit,
): AiCandidate {
  const c: AiCandidate = {
    url: visit.url,
    title: visit.title ?? '',
    visitedAt: visit.visitedAt,
    device: visit.device,
    source: outcome.source,
    category: outcome.category,
    termGuess: outcome.termGuess,
  };
  if (visit.visitId) c.visitId = visit.visitId;
  if (outcome.query) c.query = outcome.query;
  return c;
}

export function candidateVisit(c: AiCandidate): HistoryVisit {
  const v: HistoryVisit = { url: c.url, title: c.title, visitedAt: c.visitedAt, device: c.device };
  if (c.visitId) v.visitId = c.visitId;
  return v;
}
