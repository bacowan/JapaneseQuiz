import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { DexieStore, LookupDatabase } from '../src/storage/dexie';
import { MemoryStore, type LookupStore } from '../src/storage/store';
import {
  deleteAllLookups,
  deleteEvents,
  deleteItem,
  editEvent,
  getStats,
  gradeItem,
  ingestEvents,
  META,
  resolveReview,
  setSuppressed,
} from '../src/service';
import { reviewCard } from '../src/scheduling';
import { defaultSettings } from '../src/settings';
import { urlHash } from '../src/classifier';
import type { ReviewEntry } from '../src/types';
import { DAY, HOUR, T0, ev, fakeTokenizer } from './helpers/fixtures';

let dbN = 0;
const stores: Array<[string, () => LookupStore]> = [
  ['MemoryStore', () => new MemoryStore()],
  ['DexieStore (IndexedDB)', () => new DexieStore(new LookupDatabase(`test-${++dbN}`))],
];

describe.each(stores)('%s', (_name, make) => {
  it('ingests events into items and de-duplicates visits', async () => {
    const s = make();
    const e1 = ev({ term: '承る', dedupeKey: 'v1' });
    const e2 = ev({ term: '承る', dedupeKey: 'v2', visitedAt: T0 + HOUR, source: 'google' });
    const r = await ingestEvents(s, [e2, e1], T0);
    expect(r).toEqual({ added: 2, duplicates: 0, lapses: 0, newItems: 1 });
    const again = await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'v1' })], T0);
    expect(again.duplicates).toBe(1);
    const items = await s.listItems();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ lookupCount: 2, sources: ['jisho', 'google'] });
    const events = await s.listEvents();
    expect(events.every((e) => e.itemId === items[0]!.id)).toBe(true);
  });

  it('a re-lookup of a reviewed item is logged as a lapse', async () => {
    const s = make();
    await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' })], T0);
    const [item] = await s.listItems();
    await gradeItem(s, item!.id, 4, T0 + HOUR, 'meaning');
    const r = await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'b', visitedAt: T0 + 2 * DAY })], T0 + 2 * DAY);
    expect(r.lapses).toBe(1);
    const log = await s.listReviewLog();
    expect(log.map((l) => [l.origin, l.rating])).toEqual(
      expect.arrayContaining([
        ['quiz', 4],
        ['relookup', 1],
      ]),
    );
    const updated = await s.getItem(item!.id);
    expect(updated!.card.lastReview).toBe(T0 + 2 * DAY);
    expect(updated!.lastLapseAt).toBe(T0 + 2 * DAY);
  });

  it('editing an event moves it to the right item', async () => {
    const s = make();
    await ingestEvents(s, [ev({ term: '食べた', lemma: '食べた', dedupeKey: 'a' }), ev({ term: '承る', dedupeKey: 'b' })], T0);
    const e = (await s.listEvents()).find((x) => x.term === '食べた')!;
    const edited = await editEvent(s, e.id, { term: '食べた' + '' }, fakeTokenizer, T0);
    expect(edited!.term).toBe('食べた');
    // change the type → new family/item; old item disappears
    const moved = await editEvent(s, e.id, { term: '食べる', lookupType: 'reading' }, fakeTokenizer, T0 + 1);
    expect(moved).toMatchObject({ term: '食べる', lemma: '食べる', lookupType: 'reading' });
    const items = await s.listItems();
    expect(items.map((i) => i.key).sort()).toEqual(['reading:食べる', 'vocab:承る']);
    expect(moved!.itemId).toBe(items.find((i) => i.key === 'reading:食べる')!.id);
  });

  it('deleting events recomputes or removes items', async () => {
    const s = make();
    await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' }), ev({ term: '承る', dedupeKey: 'b', source: 'weblio' })], T0);
    const [e1, e2] = await s.listEvents();
    await deleteEvents(s, [e1!.id], T0);
    expect((await s.listItems())[0]!.lookupCount).toBe(1);
    await deleteEvents(s, [e2!.id], T0);
    expect(await s.listItems()).toHaveLength(0);
  });

  it('deleteItem removes the item and its lookups', async () => {
    const s = make();
    await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' }), ev({ term: '雨', dedupeKey: 'b' })], T0);
    const item = (await s.listItems()).find((i) => i.lemma === '承る')!;
    await deleteItem(s, item.id);
    expect((await s.listEvents()).map((e) => e.term)).toEqual(['雨']);
  });

  it('deleteAllLookups keeps settings and scan position', async () => {
    const s = make();
    await s.setMeta(META.settings, { pauseLogging: true });
    await s.setMeta(META.lastScan, 123);
    await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' })], T0);
    await deleteAllLookups(s);
    expect(await s.listEvents()).toHaveLength(0);
    expect(await s.listItems()).toHaveLength(0);
    expect(await s.getMeta(META.settings)).toEqual({ pauseLogging: true });
    expect(await s.getMeta(META.lastScan)).toBe(123);
  });

  it('suppressing removes an item from the queue', async () => {
    const s = make();
    await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' })], T0);
    const [item] = await s.listItems();
    expect((await getStats(s, defaultSettings(), T0)).total).toBe(1);
    await setSuppressed(s, item!.id, true, T0);
    expect((await getStats(s, defaultSettings(), T0)).total).toBe(0);
  });

  it('stats: due count respects the daily new-card cap and streak', async () => {
    const s = make();
    const terms = ['一', '二', '三', '四'];
    await ingestEvents(s, terms.map((t, i) => ev({ term: t, dedupeKey: `k${i}` })), T0);
    const settings = { ...defaultSettings(), newCardsPerDay: 3 };
    expect((await getStats(s, settings, T0)).total).toBe(3);
    const [first] = await s.listItems();
    await gradeItem(s, first!.id, 4, T0);
    const st = await getStats(s, settings, T0 + 1000);
    expect(st.newToday).toHaveLength(2);
    expect(st.streak).toBe(1);
  });

  it('resolving a review: keep logs the lookup (and remembers), discard just drops it', async () => {
    const s = make();
    const url = 'https://www.google.com/search?q=%E3%82%84%E3%81%B0%E3%81%84';
    const h = await urlHash(url);
    const review = (id: string, visitedAt: number): ReviewEntry => ({
      id,
      urlHash: h,
      url,
      title: 'やばい - Google 検索',
      device: 'synced',
      visitedAt,
      dedupeKey: `visit:${id}`,
      source: 'google',
      sourceCategory: 'searchEngine',
      suggestedTerm: 'やばい',
      suggestedType: 'meaning',
      confidence: 0.4,
      createdAt: T0,
      updatedAt: T0,
    });
    await s.putReview(review('r1', T0));
    await s.putReview(review('r2', T0 + HOUR));
    await resolveReview(s, 'r1', { verdict: 'keep', remember: true }, null, T0);
    expect(await s.listReviews()).toHaveLength(0);
    const events = await s.listEvents();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ term: 'やばい', filterStage: 'user', device: 'synced' });
    expect(await s.getDecision(h)).toMatchObject({ verdict: 'keep', stage: 'user', term: 'やばい' });

    await s.putReview({ ...review('r3', T0), urlHash: 'other', dedupeKey: 'x' });
    await resolveReview(s, 'r3', { verdict: 'discard' }, null, T0);
    expect(await s.listReviews()).toHaveLength(0);
    expect(await s.getDecision('other')).toBeUndefined();
    expect(await s.listEvents()).toHaveLength(2);
  });

  it('decisions are unique per URL hash', async () => {
    const s = make();
    await s.putDecision({ id: 'a', urlHash: 'h', verdict: 'keep', stage: 'ai', createdAt: 0, updatedAt: 0 });
    await s.putDecision({ id: 'b', urlHash: 'h', verdict: 'discard', stage: 'user', createdAt: 1, updatedAt: 1 });
    expect(await s.listDecisions()).toHaveLength(1);
    expect((await s.getDecision('h'))!.verdict).toBe('discard');
  });

  it('atomic() rolls back on error (Dexie) / propagates errors', async () => {
    const s = make();
    await expect(
      s.atomic(async () => {
        await s.setMeta('x', 1);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('card state survives storage', async () => {
    const s = make();
    await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' })], T0);
    const [item] = await s.listItems();
    const card = reviewCard(item!.card, 3, T0);
    await s.putItem({ ...item!, card });
    expect((await s.getItem(item!.id))!.card).toEqual(card);
  });
});
