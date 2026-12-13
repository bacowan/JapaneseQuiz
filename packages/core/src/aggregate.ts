import { familyFor, itemKey } from './normalise';
import { newCardState, reviewCard, shouldApplyRelookupLapse } from './scheduling';
import { uuid } from './util';
import type { Item, LookupEvent, LookupType } from './types';

export const MAX_CONTEXTS = 5;
export const MAX_SURFACES = 10;

const addUnique = <T>(list: T[], v: T, max = Infinity, front = false): T[] => {
  const rest = list.filter((x) => x !== v);
  const out = front ? [v, ...rest] : [...rest, v];
  return out.slice(0, max);
};

export function eventItemKey(e: Pick<LookupEvent, 'lemma' | 'lookupType' | 'termLang'>): string {
  return itemKey(familyFor(e.lemma, e.lookupType, e.termLang), e.lemma);
}

/**
 * Pure aggregation step: fold one event into its item (creating it if
 * needed). Returns whether the event counted as a re-lookup lapse.
 */
export function mergeEventIntoItem(
  existing: Item | undefined,
  event: LookupEvent,
  now: number,
  allowLapse = true,
): { item: Item; lapse: boolean } {
  const family = familyFor(event.lemma, event.lookupType, event.termLang);
  if (!existing) {
    const item: Item = {
      id: uuid(),
      key: itemKey(family, event.lemma),
      lemma: event.lemma,
      family,
      termLang: event.termLang,
      surfaces: [event.term],
      lookupTypes: [event.lookupType],
      lookupCount: 1,
      firstSeen: event.visitedAt,
      lastSeen: event.visitedAt,
      sources: [event.source],
      contexts: event.contextSentence ? [event.contextSentence] : [],
      card: newCardState(now),
      suppressed: false,
      createdAt: now,
      updatedAt: now,
    };
    return { item, lapse: false };
  }
  const item: Item = {
    ...existing,
    surfaces: addUnique(existing.surfaces, event.term, MAX_SURFACES, true),
    lookupTypes: addUnique<LookupType>(existing.lookupTypes, event.lookupType),
    lookupCount: existing.lookupCount + 1,
    firstSeen: Math.min(existing.firstSeen, event.visitedAt),
    lastSeen: Math.max(existing.lastSeen, event.visitedAt),
    sources: addUnique(existing.sources, event.source),
    contexts: event.contextSentence
      ? addUnique(existing.contexts, event.contextSentence, MAX_CONTEXTS, true)
      : existing.contexts,
    updatedAt: now,
  };
  const lapse = allowLapse && shouldApplyRelookupLapse(existing, event.visitedAt);
  if (lapse) {
    item.card = reviewCard(existing.card, 1, event.visitedAt);
    item.lastLapseAt = event.visitedAt;
  }
  return { item, lapse };
}

/**
 * Recompute an item's lookup statistics from its remaining events (after an
 * event was edited away or deleted). The FSRS card state is kept.
 */
export function recomputeItemStats(item: Item, events: LookupEvent[], now: number): Item | null {
  if (events.length === 0) return null;
  const sorted = [...events].sort((a, b) => b.visitedAt - a.visitedAt);
  return {
    ...item,
    surfaces: [...new Set(sorted.map((e) => e.term))].slice(0, MAX_SURFACES),
    lookupTypes: [...new Set(sorted.map((e) => e.lookupType))],
    lookupCount: events.length,
    firstSeen: Math.min(...events.map((e) => e.visitedAt)),
    lastSeen: Math.max(...events.map((e) => e.visitedAt)),
    sources: [...new Set(sorted.map((e) => e.source))],
    contexts: [...new Set(sorted.flatMap((e) => (e.contextSentence ? [e.contextSentence] : [])))].slice(0, MAX_CONTEXTS),
    updatedAt: now,
  };
}
