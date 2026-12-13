import { describe, expect, it } from 'vitest';
import { mergeEventIntoItem, recomputeItemStats } from '../src/aggregate';
import {
  computeStreak,
  dueSummary,
  formatInterval,
  isNew,
  newCardState,
  pickSession,
  previewIntervals,
  reviewCard,
  shouldApplyRelookupLapse,
  RELOOKUP_LAPSE_WINDOW_MS,
} from '../src/scheduling';
import type { Item } from '../src/types';
import { DAY, HOUR, T0, ev } from './helpers/fixtures';

describe('FSRS transitions', () => {
  it('new card → learning → review', () => {
    const c0 = newCardState(T0);
    expect(c0.state).toBe(0);
    expect(c0.due).toBe(T0);
    const c1 = reviewCard(c0, 3, T0);
    expect(c1.state).toBe(1); // Learning
    expect(c1.reps).toBe(1);
    expect(c1.lastReview).toBe(T0);
    expect(c1.due).toBeGreaterThan(T0);
    const c2 = reviewCard(c1, 3, c1.due);
    expect(c2.state).toBe(2); // Review
    expect(c2.due - c1.due).toBeGreaterThanOrEqual(DAY);
  });

  it('Easy on a new card goes straight to review', () => {
    expect(reviewCard(newCardState(T0), 4, T0).state).toBe(2);
  });

  it('Again on a review card is a lapse → relearning', () => {
    let c = reviewCard(newCardState(T0), 4, T0);
    c = reviewCard(c, 1, c.due);
    expect(c.state).toBe(3); // Relearning
    expect(c.lapses).toBe(1);
  });

  it('intervals grow with the grade', () => {
    const c = reviewCard(newCardState(T0), 4, T0);
    const p = previewIntervals(c, c.due);
    expect(p[1]).toBeLessThan(p[2]);
    expect(p[2]).toBeLessThan(p[3]);
    expect(p[3]).toBeLessThan(p[4]);
  });

  it('card state is plain JSON (round-trips)', () => {
    const c = reviewCard(newCardState(T0), 3, T0);
    expect(JSON.parse(JSON.stringify(c))).toEqual(c);
  });

  it('formats intervals', () => {
    expect(formatInterval(5 / 1440)).toBe('5m');
    expect(formatInterval(0.5)).toBe('12h');
    expect(formatInterval(3)).toBe('3d');
    expect(formatInterval(60)).toBe('2mo');
  });
});

describe('aggregation', () => {
  it('creates an item per (lemma, family)', () => {
    const { item } = mergeEventIntoItem(undefined, ev({ term: '食べた', lemma: '食べる' }), T0);
    expect(item).toMatchObject({
      key: 'vocab:食べる',
      lemma: '食べる',
      family: 'vocab',
      surfaces: ['食べた'],
      lookupCount: 1,
      sources: ['jisho'],
      suppressed: false,
    });
    expect(isNew(item.card)).toBe(true);
  });

  it('merges repeat lookups and tracks first/last seen, sources and contexts', () => {
    let { item } = mergeEventIntoItem(undefined, ev({ term: '承る', visitedAt: T0 }), T0);
    ({ item } = mergeEventIntoItem(item, ev({ term: '承り', lemma: '承る', source: 'google', visitedAt: T0 - DAY, contextSentence: 'ご注文を承りました' }), T0));
    expect(item.lookupCount).toBe(2);
    expect(item.firstSeen).toBe(T0 - DAY);
    expect(item.lastSeen).toBe(T0);
    expect(item.sources).toEqual(['jisho', 'google']);
    expect(item.surfaces).toEqual(['承り', '承る']);
    expect(item.contexts).toEqual(['ご注文を承りました']);
  });

  it('recomputes stats after events are removed', () => {
    const e1 = ev({ term: '承る', visitedAt: T0 });
    const e2 = ev({ term: '承る', visitedAt: T0 + DAY, source: 'weblio' });
    let { item } = mergeEventIntoItem(undefined, e1, T0);
    ({ item } = mergeEventIntoItem(item, e2, T0));
    const r = recomputeItemStats(item, [e1], T0);
    expect(r).toMatchObject({ lookupCount: 1, lastSeen: T0, sources: ['jisho'] });
    expect(recomputeItemStats(item, [], T0)).toBeNull();
  });
});

describe('re-lookup = lapse', () => {
  const reviewed = (): Item => {
    const { item } = mergeEventIntoItem(undefined, ev({ term: '承る' }), T0);
    return { ...item, card: reviewCard(reviewCard(item.card, 3, T0), 3, T0 + HOUR) };
  };

  it('does not lapse new (never reviewed) items', () => {
    const { item, lapse } = mergeEventIntoItem(undefined, ev({ term: '承る' }), T0);
    const r = mergeEventIntoItem(item, ev({ term: '承る', visitedAt: T0 + DAY }), T0 + DAY);
    expect(lapse).toBe(false);
    expect(r.lapse).toBe(false);
    expect(isNew(r.item.card)).toBe(true);
  });

  it('feeds "Again" into FSRS for an item already in review', () => {
    const item = reviewed();
    const r = mergeEventIntoItem(item, ev({ term: '承る', visitedAt: T0 + 3 * DAY }), T0 + 3 * DAY);
    expect(r.lapse).toBe(true);
    expect(r.item.card.lastReview).toBe(T0 + 3 * DAY);
    expect(r.item.card.state).not.toBe(2);
    expect(r.item.lastLapseAt).toBe(T0 + 3 * DAY);
  });

  it('ignores lookups before the last review, bursts within the window, and suppressed items', () => {
    const item = reviewed();
    expect(shouldApplyRelookupLapse(item, T0)).toBe(false);
    const lapsed = { ...item, lastLapseAt: T0 + 2 * DAY };
    expect(shouldApplyRelookupLapse(lapsed, T0 + 2 * DAY + HOUR)).toBe(false);
    expect(shouldApplyRelookupLapse(lapsed, T0 + 2 * DAY + RELOOKUP_LAPSE_WINDOW_MS + 1)).toBe(true);
    expect(shouldApplyRelookupLapse({ ...item, suppressed: true }, T0 + 5 * DAY)).toBe(false);
  });
});

describe('due queue', () => {
  const mk = (term: string, over: Partial<Item> = {}): Item => ({
    ...mergeEventIntoItem(undefined, ev({ term }), T0).item,
    ...over,
  });

  it('caps new cards per day, prioritising most-looked-up', () => {
    const items = [mk('a', { lookupCount: 1 }), mk('b', { lookupCount: 5 }), mk('c', { lookupCount: 3 })];
    const s = dueSummary(items, T0, 2, 0);
    expect(s.newToday.map((i) => i.lemma)).toEqual(['b', 'c']);
    expect(dueSummary(items, T0, 2, 1).newToday).toHaveLength(1);
    expect(dueSummary(items, T0, 2, 5).newToday).toHaveLength(0);
  });

  it('includes due reviews, excludes suppressed and not-yet-due', () => {
    const due = mk('due', { card: { ...reviewCard(newCardState(T0), 4, T0 - 30 * DAY) } });
    const notDue = mk('later', { card: reviewCard(newCardState(T0), 4, T0) });
    const suppressed = mk('known', { suppressed: true });
    const s = dueSummary([due, notDue, suppressed], T0, 10, 0);
    expect(s.dueReviews.map((i) => i.lemma)).toEqual(['due']);
    expect(s.newToday).toHaveLength(0);
    expect(s.total).toBe(1);
  });

  it('sessions take reviews first, then new cards, up to the size', () => {
    const due = mk('due', { card: reviewCard(newCardState(T0), 4, T0 - 30 * DAY) });
    const news = ['n1', 'n2', 'n3', 'n4', 'n5'].map((t) => mk(t));
    const session = pickSession(dueSummary([...news, due], T0, 10, 0), 5);
    expect(session).toHaveLength(5);
    expect(session[0]!.lemma).toBe('due');
  });
});

describe('streak', () => {
  it('counts consecutive days ending today or yesterday', () => {
    const now = T0;
    expect(computeStreak([], now)).toBe(0);
    expect(computeStreak([now], now)).toBe(1);
    expect(computeStreak([now, now - DAY, now - 2 * DAY], now)).toBe(3);
    expect(computeStreak([now - DAY, now - 2 * DAY], now)).toBe(2);
    expect(computeStreak([now, now - 2 * DAY], now)).toBe(1);
    expect(computeStreak([now - 3 * DAY], now)).toBe(0);
  });
});
