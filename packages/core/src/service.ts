import { eventItemKey, mergeEventIntoItem, recomputeItemStats } from './aggregate';
import { urlHash } from './classifier';
import { buildEvents } from './extract';
import { normaliseTerm, type Tokenizer } from './normalise';
import { computeStreak, dueSummary, isNew, reviewCard, type DueSummary, type Grade4 } from './scheduling';
import type { LookupStore } from './storage/store';
import type { Settings } from './settings';
import type { Item, LookupEvent, LookupType } from './types';
import { startOfDay, uuid } from './util';

/**
 * High-level operations shared by the background job and the UI pages.
 * Everything goes through a LookupStore, so this runs anywhere.
 */

export interface IngestResult {
  added: number;
  duplicates: number;
  lapses: number;
  newItems: number;
}

/** Store new events and fold them into items (oldest first, so lapses are ordered). */
export async function ingestEvents(store: LookupStore, events: LookupEvent[], now: number): Promise<IngestResult> {
  const res: IngestResult = { added: 0, duplicates: 0, lapses: 0, newItems: 0 };
  const sorted = [...events].sort((a, b) => a.visitedAt - b.visitedAt);
  await store.atomic(async () => {
    for (const e of sorted) {
      if (await store.hasEvent(e.dedupeKey)) {
        res.duplicates++;
        continue;
      }
      const existing = await store.getItemByKey(eventItemKey(e));
      const { item, lapse } = mergeEventIntoItem(existing, e, now);
      if (!existing) res.newItems++;
      await store.putItem(item);
      await store.putEvents([{ ...e, itemId: item.id }]);
      res.added++;
      if (lapse) {
        res.lapses++;
        await store.addReviewLog({
          id: uuid(),
          itemId: item.id,
          rating: 1,
          origin: 'relookup',
          reviewedAt: e.visitedAt,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  });
  return res;
}

async function detachFromItem(store: LookupStore, itemId: string | undefined, now: number): Promise<void> {
  if (!itemId) return;
  const item = await store.getItem(itemId);
  if (!item) return;
  const remaining = await store.eventsForItem(itemId);
  const updated = recomputeItemStats(item, remaining, now);
  if (updated) await store.putItem(updated);
  else await store.deleteItems([itemId]);
}

export interface EventPatch {
  term?: string;
  lookupType?: LookupType;
}

/** Edit a logged lookup's term/type; it moves to the matching item. */
export async function editEvent(
  store: LookupStore,
  id: string,
  patch: EventPatch,
  tokenizer: Tokenizer | null,
  now: number,
): Promise<LookupEvent | undefined> {
  return store.atomic(async () => {
    const e = await store.getEvent(id);
    if (!e) return undefined;
    const lookupType = patch.lookupType ?? e.lookupType;
    const updated: LookupEvent = { ...e, lookupType, updatedAt: now };
    if (patch.term !== undefined && patch.term.trim() && patch.term.trim() !== e.term) {
      const n = e.termLang === 'ja' || /[^\x00-\x7f]/.test(patch.term) ? normaliseTerm(patch.term, tokenizer, lookupType) : null;
      updated.term = n?.surface ?? patch.term.trim();
      updated.lemma = n?.lemma ?? patch.term.trim();
      updated.termLang = /[^\x00-\x7f]/.test(updated.term) ? 'ja' : 'en';
    } else if (lookupType === 'grammar' && e.lookupType !== 'grammar') {
      updated.lemma = e.term;
    }
    const oldItemId = e.itemId;
    // Remove from the old item first, then fold into the (possibly new) one.
    await store.putEvents([{ ...updated, itemId: '' }]);
    await detachFromItem(store, oldItemId, now);
    const existing = await store.getItemByKey(eventItemKey(updated));
    const { item } = mergeEventIntoItem(existing, updated, now, false);
    await store.putItem(item);
    const final = { ...updated, itemId: item.id };
    await store.putEvents([final]);
    return final;
  });
}

export async function deleteEvents(store: LookupStore, ids: string[], now: number): Promise<void> {
  await store.atomic(async () => {
    const itemIds = new Set<string>();
    for (const id of ids) {
      const e = await store.getEvent(id);
      if (e?.itemId) itemIds.add(e.itemId);
    }
    await store.deleteEvents(ids);
    for (const itemId of itemIds) await detachFromItem(store, itemId, now);
  });
}

/** Delete an item and every lookup aggregated into it. */
export async function deleteItem(store: LookupStore, itemId: string): Promise<void> {
  await store.atomic(async () => {
    const events = await store.eventsForItem(itemId);
    await store.deleteEvents(events.map((e) => e.id));
    await store.deleteItems([itemId]);
  });
}

/** Delete all logged lookups, items, reviews and verdicts (settings are kept). */
export async function deleteAllLookups(store: LookupStore): Promise<void> {
  await store.atomic(async () => {
    const meta = await Promise.all(KEPT_META_KEYS.map(async (k) => [k, await store.getMeta(k)] as const));
    await store.clearAll();
    for (const [k, v] of meta) if (v !== undefined) await store.setMeta(k, v);
  });
}

export const META = {
  settings: 'settings',
  lastScan: 'lastScan',
  lastExport: 'lastExport',
} as const;
const KEPT_META_KEYS = [META.settings, META.lastScan, META.lastExport];

export async function gradeItem(
  store: LookupStore,
  itemId: string,
  grade: Grade4,
  now: number,
  cardType?: string,
): Promise<Item | undefined> {
  return store.atomic(async () => {
    const item = await store.getItem(itemId);
    if (!item) return undefined;
    const wasNew = isNew(item.card);
    const updated: Item = { ...item, card: reviewCard(item.card, grade, now), updatedAt: now };
    await store.putItem(updated);
    await store.addReviewLog({
      id: uuid(),
      itemId,
      rating: grade,
      origin: 'quiz',
      reviewedAt: now,
      ...(cardType ? { cardType } : {}),
      wasNew,
      createdAt: now,
      updatedAt: now,
    });
    return updated;
  });
}

export async function setSuppressed(store: LookupStore, itemId: string, suppressed: boolean, now: number): Promise<void> {
  await store.atomic(async () => {
    const item = await store.getItem(itemId);
    if (item) await store.putItem({ ...item, suppressed, updatedAt: now });
  });
}

export interface ReviewResolution {
  verdict: 'keep' | 'discard';
  term?: string;
  lookupType?: LookupType;
  /** Remember this verdict for the same (normalised) URL. */
  remember?: boolean;
}

/** User resolves a "Needs review" entry. Other entries for the same URL are resolved too. */
export async function resolveReview(
  store: LookupStore,
  reviewId: string,
  r: ReviewResolution,
  tokenizer: Tokenizer | null,
  now: number,
): Promise<void> {
  const review = await store.getReview(reviewId);
  if (!review) return;
  const siblings = (await store.listReviews()).filter((x) => x.urlHash === review.urlHash);
  const term = (r.term ?? review.suggestedTerm).trim();
  const lookupType = r.lookupType ?? review.suggestedType;
  if (r.verdict === 'keep' && term) {
    const events = siblings.flatMap((s) =>
      buildEvents(
        {
          visit: { url: s.url, title: s.title, visitedAt: s.visitedAt, device: s.device },
          terms: [term],
          lookupType,
          source: s.source,
          filterStage: 'user',
        },
        tokenizer,
        now,
      ).map((e) => ({ ...e, dedupeKey: s.dedupeKey })),
    );
    await ingestEvents(store, events, now);
  }
  if (r.remember) {
    const existing = await store.getDecision(review.urlHash);
    await store.putDecision({
      id: existing?.id ?? uuid(),
      urlHash: review.urlHash,
      verdict: r.verdict,
      stage: 'user',
      ...(r.verdict === 'keep' ? { term, lookupType } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }
  await store.deleteReviews(siblings.map((s) => s.id));
}

export interface Stats extends DueSummary {
  streak: number;
  needsReview: number;
  itemCount: number;
}

export async function getStats(store: LookupStore, settings: Settings, now: number): Promise<Stats> {
  const [items, log, reviews] = await Promise.all([store.listItems(), store.listReviewLog(), store.listReviews()]);
  const today = startOfDay(now);
  const newIntroducedToday = log.filter((l) => l.origin === 'quiz' && l.wasNew && l.reviewedAt >= today).length;
  const summary = dueSummary(items, now, settings.newCardsPerDay, newIntroducedToday);
  return {
    ...summary,
    streak: computeStreak(log.filter((l) => l.origin === 'quiz').map((l) => l.reviewedAt), now),
    needsReview: reviews.length,
    itemCount: items.length,
  };
}

/** Helper for "a review of an unknown URL" UIs. */
export { urlHash };
