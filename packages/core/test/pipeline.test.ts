import { describe, expect, it } from 'vitest';
import { scanHistory, type HistoryPage, type HistorySource, type HistoryVisitRecord } from '../src/pipeline';
import { defaultSettings, type Settings } from '../src/settings';
import { runStage2, type LookupClassifier } from '../src/classifier';
import { ingestEvents } from '../src/service';
import { HOUR, T0, fakeTokenizer, newStore } from './helpers/fixtures';

const enc = encodeURIComponent;

interface FakePage extends HistoryPage {
  visits: HistoryVisitRecord[];
}

/** In-memory stand-in for chrome.history. */
function fakeHistory(pages: FakePage[]): HistorySource & { searches: number } {
  const h = {
    searches: 0,
    async search(startTime: number, endTime: number, maxResults: number) {
      h.searches++;
      return pages
        .filter((p) => p.lastVisitTime! >= startTime && p.lastVisitTime! <= endTime)
        .sort((a, b) => b.lastVisitTime! - a.lastVisitTime!)
        .slice(0, maxResults)
        .map(({ url, title, lastVisitTime }) => ({ url, title, lastVisitTime }));
    },
    async visits(url: string) {
      return pages.find((p) => p.url === url)?.visits ?? [];
    },
  };
  return h;
}

const page = (url: string, title: string, times: Array<[number, boolean?]>): FakePage => ({
  url,
  title,
  lastVisitTime: Math.max(...times.map(([t]) => t)),
  visits: times.map(([t, isLocal = true], i) => ({ visitId: `${url}#${i}`, visitTime: t, isLocal })),
});

const history = () =>
  fakeHistory([
    page(`https://jisho.org/search/${enc('承る')}`, '承る - Jisho.org', [[T0 + 1 * HOUR], [T0 + 2 * HOUR, false]]),
    page(`https://www.google.com/search?q=${enc('食べた 意味')}`, '食べた 意味 - Google 検索', [[T0 + 3 * HOUR]]),
    page(`https://www.google.com/search?q=${enc('承る')}`, '承る - Google 検索', [[T0 + 4 * HOUR, false]]),
    page(`https://www.google.com/search?q=${enc('渋谷 ラーメン')}`, '渋谷 ラーメン - Google 検索', [[T0 + 5 * HOUR]]),
    page('https://github.com/some/repo', 'some/repo', [[T0 + 6 * HOUR]]),
    page('https://mail.google.com/mail/u/0/#inbox', 'Inbox', [[T0 + 7 * HOUR]]),
    page('https://www.nhk.or.jp/news/123', '東京で大雪 | NHK', [[T0 + 8 * HOUR]]),
  ]);

const scan = (settings: Partial<Settings> = {}, h = history(), store = newStore()) =>
  scanHistory({
    history: h,
    store,
    settings: { ...defaultSettings(), ...settings },
    tokenizer: fakeTokenizer,
    since: T0,
    now: T0 + DAY_END,
    pageSize: 3,
  }).then((r) => ({ r, store }));
const DAY_END = 24 * HOUR;

describe('scanHistory', () => {
  it('keeps lookups, collects AI candidates, discards the rest without storing it', async () => {
    const { r, store } = await scan();
    expect(r.pagesScanned).toBe(7);
    expect(r.ingest.added).toBe(3); // 2 jisho visits + google 食べた
    expect(r.aiCandidates.map((c) => c.termGuess).sort()).toEqual(['承る', '渋谷 ラーメン'].sort());
    expect(r.discarded['no-rule']).toBe(3); // github, gmail, nhk (title pages off)

    const events = await store.listEvents();
    expect(events.map((e) => e.lemma).sort()).toEqual(['承る', '承る', '食べる']);
    expect(events.find((e) => e.device === 'synced')).toBeTruthy();
    // Nothing from discarded pages is stored anywhere.
    const dump = JSON.stringify([events, await store.listItems(), await store.listReviews(), await store.listDecisions()]);
    expect(dump).not.toContain('github');
    expect(dump).not.toContain('NHK');
    expect(dump).not.toContain('ラーメン');
  });

  it('records device: synced visits (isLocal: false) are "synced"', async () => {
    const { store } = await scan();
    const jisho = (await store.listEvents()).filter((e) => e.source === 'jisho');
    expect(jisho.map((e) => e.device).sort()).toEqual(['desktop', 'synced']);
  });

  it('can exclude synced (phone) history', async () => {
    const { r, store } = await scan({ includeSyncedHistory: false });
    expect(r.discarded['synced-excluded']).toBe(2);
    expect((await store.listEvents()).every((e) => e.device === 'desktop')).toBe(true);
    expect(r.aiCandidates.map((c) => c.termGuess)).toEqual(['渋谷 ラーメン']);
  });

  it('is idempotent: re-scanning the same window adds nothing', async () => {
    const h = history();
    const { store } = await scan({}, h);
    const { r } = await scan({}, h, store);
    expect(r.ingest.added).toBe(0);
    expect(r.ingest.duplicates).toBe(3);
  });

  it('"Japanese in title" pages become AI candidates when enabled', async () => {
    const { r } = await scan({ japaneseTitlePages: true });
    expect(r.aiCandidates.map((c) => c.category)).toContain('japaneseTitle');
  });

  it('end-to-end with a mocked AI classifier', async () => {
    const { r, store } = await scan();
    const classifier: LookupClassifier = {
      name: 'mock',
      availability: async () => 'available',
      classify: async (batch) =>
        batch.map((b) =>
          b.query === '承る'
            ? { isLanguageLookup: true, term: '承る', lookupType: 'meaning', confidence: 0.9 }
            : { isLanguageLookup: false, term: '', lookupType: 'unknown', confidence: 0.95 },
        ),
    };
    const s2 = await runStage2(r.aiCandidates, { store, classifier, tokenizer: fakeTokenizer, threshold: 0.75, now: T0 });
    await ingestEvents(store, s2.events, T0);
    const items = await store.listItems();
    expect(items.find((i) => i.lemma === '承る')!.lookupCount).toBe(3);
    expect(items.find((i) => i.lemma === '承る')!.sources).toEqual(['jisho', 'google']);
    expect(s2.discarded).toBe(1);
  });
});
