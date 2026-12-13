import { describe, expect, it, vi } from 'vitest';
import {
  buildClassifierPrompt,
  CLASSIFIER_SYSTEM_PROMPT,
  parseClassifierResponse,
  runStage2,
  urlHash,
  type ClassifierInput,
  type ClassifierVerdict,
  type LookupClassifier,
} from '../src/classifier';
import type { AiCandidate } from '../src/extract';
import { T0, newStore } from './helpers/fixtures';

const cand = (q: string, over: Partial<AiCandidate> = {}): AiCandidate => ({
  url: `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  title: `${q} - Google 検索`,
  visitedAt: T0,
  device: 'desktop',
  visitId: `v-${q}-${over.visitedAt ?? T0}`,
  source: 'google',
  category: 'searchEngine',
  termGuess: q,
  query: q,
  ...over,
});

/** Mock classifier with a fixed verdict per query. */
function mockClassifier(table: Record<string, Partial<ClassifierVerdict>>): LookupClassifier & { calls: ClassifierInput[][] } {
  const calls: ClassifierInput[][] = [];
  return {
    name: 'mock',
    calls,
    availability: async () => 'available',
    classify: vi.fn(async (batch: ClassifierInput[]) => {
      calls.push(batch);
      return batch.map((b) => ({
        isLanguageLookup: false,
        term: b.termGuess,
        lookupType: 'meaning' as const,
        confidence: 0.9,
        ...table[b.query ?? ''],
      }));
    }),
  };
}

const base = { tokenizer: null, threshold: 0.75, now: T0 };

describe('Stage 2 – runStage2', () => {
  it('high-confidence yes → logged; high-confidence no → discarded; low → needs review', async () => {
    const store = newStore();
    const classifier = mockClassifier({
      承る: { isLanguageLookup: true, confidence: 0.95 },
      '渋谷 ラーメン': { isLanguageLookup: false, confidence: 0.97 },
      やばい: { isLanguageLookup: true, confidence: 0.4 },
    });
    const r = await runStage2([cand('承る'), cand('渋谷 ラーメン'), cand('やばい')], { ...base, store, classifier });
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ term: '承る', filterStage: 'ai', confidence: 0.95, source: 'google' });
    expect(r.discarded).toBe(1);
    expect(r.reviews).toHaveLength(1);
    expect(r.reviews[0]).toMatchObject({ suggestedTerm: 'やばい', confidence: 0.4 });
    expect(r.classified).toBe(3);
  });

  it('caches verdicts per normalised URL so nothing is judged twice', async () => {
    const store = newStore();
    const classifier = mockClassifier({ 承る: { isLanguageLookup: true, confidence: 0.95 } });
    await runStage2([cand('承る')], { ...base, store, classifier });
    // Same query, different tracking params and a later visit
    const again = cand('承る', {
      url: `https://www.google.com/search?q=${encodeURIComponent('承る')}&ei=xyz&sourceid=chrome`,
      visitedAt: T0 + 1000,
      visitId: 'other-visit',
    });
    const r = await runStage2([again], { ...base, store, classifier });
    expect(classifier.calls).toHaveLength(1);
    expect(r.fromCache).toBe(1);
    expect(r.events).toHaveLength(1);
    // The cache stores only a hash, never the URL.
    const decisions = await store.listDecisions();
    expect(decisions).toHaveLength(1);
    expect(JSON.stringify(decisions)).not.toContain('google');
    expect(decisions[0]!.urlHash).toBe(await urlHash(again.url));
  });

  it('low-confidence verdicts are not cached', async () => {
    const store = newStore();
    const classifier = mockClassifier({ やばい: { isLanguageLookup: true, confidence: 0.4 } });
    await runStage2([cand('やばい')], { ...base, store, classifier });
    expect(await store.listDecisions()).toHaveLength(0);
  });

  it('a user decision overrides the classifier', async () => {
    const store = newStore();
    await store.putDecision({
      id: 'd1',
      urlHash: await urlHash(cand('渋谷').url),
      verdict: 'keep',
      term: '渋谷',
      lookupType: 'reading',
      stage: 'user',
      createdAt: T0,
      updatedAt: T0,
    });
    const classifier = mockClassifier({});
    const r = await runStage2([cand('渋谷')], { ...base, store, classifier });
    expect(classifier.calls).toHaveLength(0);
    expect(r.events[0]).toMatchObject({ term: '渋谷', lookupType: 'reading', filterStage: 'user' });
  });

  it('groups visits of the same URL into one classification', async () => {
    const store = newStore();
    const classifier = mockClassifier({ 承る: { isLanguageLookup: true, confidence: 0.95 } });
    const r = await runStage2([cand('承る', { visitId: 'a' }), cand('承る', { visitId: 'b', visitedAt: T0 + 5 })], {
      ...base,
      store,
      classifier,
    });
    expect(classifier.calls.flat()).toHaveLength(1);
    expect(r.events).toHaveLength(2);
  });

  it('batches and rate-limits, returning the rest as remaining', async () => {
    const store = newStore();
    const classifier = mockClassifier({});
    const sleep = vi.fn(async () => {});
    const cands = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((q) => cand(`語${q}`));
    const r = await runStage2(cands, { ...base, store, classifier, batchSize: 2, maxClassifications: 5, sleep, pauseMs: 10 });
    expect(classifier.calls.map((c) => c.length)).toEqual([2, 2, 1]);
    expect(r.classified).toBe(5);
    expect(r.remaining).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('classifier errors keep candidates for later', async () => {
    const store = newStore();
    const classifier: LookupClassifier = {
      name: 'broken',
      availability: async () => 'available',
      classify: async () => {
        throw new Error('model crashed');
      },
    };
    const r = await runStage2([cand('承る')], { ...base, store, classifier });
    expect(r.error).toBe('model crashed');
    expect(r.remaining).toHaveLength(1);
    expect(r.events).toHaveLength(0);
  });

  it('without a classifier (AI off/unavailable) candidates are discarded', async () => {
    const store = newStore();
    const r = await runStage2([cand('承る'), cand('渋谷')], { ...base, store, classifier: null });
    expect(r).toMatchObject({ discarded: 2, events: [], reviews: [] });
  });

  it('skips visits that are already logged or waiting for review', async () => {
    const store = newStore();
    const classifier = mockClassifier({ やばい: { isLanguageLookup: true, confidence: 0.3 } });
    const c = cand('やばい');
    const r1 = await runStage2([c], { ...base, store, classifier });
    for (const rv of r1.reviews) await store.putReview(rv);
    const r2 = await runStage2([c], { ...base, store, classifier });
    expect(r2.reviews).toHaveLength(0);
    expect(classifier.calls).toHaveLength(1);
  });
});

describe('prompt & response parsing', () => {
  const batch: ClassifierInput[] = [
    { url: 'https://www.google.com/search?q=x', title: '承る - Google 検索', query: '承る', termGuess: '承る' },
    { url: 'https://www.google.com/search?q=y', title: '', query: '渋谷 ラーメン', termGuess: '渋谷 ラーメン' },
  ];

  it('explains the user lives in Japan and lists every entry', () => {
    expect(CLASSIFIER_SYSTEM_PROMPT).toMatch(/LIVES IN JAPAN/);
    expect(CLASSIFIER_SYSTEM_PROMPT).toMatch(/restaurants/);
    const p = buildClassifierPrompt(batch);
    expect(p).toContain('#0');
    expect(p).toContain('"承る"');
    expect(p).toContain('#1');
    expect(p).toContain('www.google.com');
  });

  it('parses structured output', () => {
    const text = JSON.stringify({
      results: [
        { index: 1, isLanguageLookup: false, term: '', lookupType: 'unknown', confidence: 0.9 },
        { index: 0, isLanguageLookup: true, term: '承る', lookupType: 'meaning', confidence: 0.92 },
      ],
    });
    expect(parseClassifierResponse(text, batch)).toEqual([
      { isLanguageLookup: true, term: '承る', lookupType: 'meaning', confidence: 0.92 },
      { isLanguageLookup: false, term: '渋谷 ラーメン', lookupType: 'unknown', confidence: 0.9 },
    ]);
  });

  it('is defensive about junk output', () => {
    expect(parseClassifierResponse('Sorry, I cannot help', batch).every((v) => v.confidence === 0)).toBe(true);
    const odd = '```json\n{"results":[{"index":0,"isLanguageLookup":"yes","term":5,"lookupType":"bogus","confidence":7}]}\n```';
    expect(parseClassifierResponse(odd, batch)[0]).toEqual({
      isLanguageLookup: false,
      term: '承る',
      lookupType: 'unknown',
      confidence: 1,
    });
  });
});
