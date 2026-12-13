import { candidateFrom, eventsFromKeep, type AiCandidate } from './extract';
import { classifyStage1, type DiscardReason } from './filter';
import type { Tokenizer } from './normalise';
import { ingestEvents, type IngestResult } from './service';
import type { Settings } from './settings';
import type { LookupStore } from './storage/store';
import type { HistoryVisit, LookupEvent } from './types';

/**
 * Abstract history API (chrome.history in the extension; a Takeout/file
 * importer or a test fake elsewhere).
 */
export interface HistoryPage {
  url: string;
  title?: string;
  lastVisitTime?: number;
}
export interface HistoryVisitRecord {
  visitId: string;
  visitTime?: number;
  /** false = synced from another device (Chrome Sync). */
  isLocal?: boolean;
}
export interface HistorySource {
  /** Pages visited in [startTime, endTime], newest first, at most maxResults. */
  search(startTime: number, endTime: number, maxResults: number): Promise<HistoryPage[]>;
  visits(url: string): Promise<HistoryVisitRecord[]>;
}

export interface ScanOptions {
  history: HistorySource;
  store: LookupStore;
  settings: Settings;
  tokenizer: Tokenizer | null;
  /** Visits at or after this time are scanned. */
  since: number;
  now: number;
  pageSize?: number;
}

export interface ScanResult {
  pagesScanned: number;
  visitsMatched: number;
  ingest: IngestResult;
  /** Stage 1 AI candidates (to be judged by Stage 2 or dropped). Never persisted to IndexedDB. */
  aiCandidates: AiCandidate[];
  discarded: Partial<Record<DiscardReason | 'synced-excluded', number>>;
}

/** Fetch every page in the window, paging backwards by lastVisitTime. */
async function* allPages(history: HistorySource, since: number, until: number, pageSize: number) {
  let end = until;
  const seen = new Set<string>();
  for (let guard = 0; guard < 1000; guard++) {
    const page = await history.search(since, end, pageSize);
    let oldest = end;
    let fresh = 0;
    for (const p of page) {
      if (p.lastVisitTime !== undefined) oldest = Math.min(oldest, p.lastVisitTime);
      if (seen.has(p.url)) continue;
      seen.add(p.url);
      fresh++;
      yield p;
    }
    if (page.length < pageSize || fresh === 0 || oldest <= since) return;
    end = oldest;
  }
}

/**
 * Collect → Stage 1 → extract → normalise → aggregate. Discarded entries are
 * dropped in memory; nothing about them is stored.
 */
export async function scanHistory(o: ScanOptions): Promise<ScanResult> {
  const res: ScanResult = {
    pagesScanned: 0,
    visitsMatched: 0,
    ingest: { added: 0, duplicates: 0, lapses: 0, newItems: 0 },
    aiCandidates: [],
    discarded: {},
  };
  const drop = (r: DiscardReason | 'synced-excluded', n = 1) => (res.discarded[r] = (res.discarded[r] ?? 0) + n);
  const events: LookupEvent[] = [];

  for await (const page of allPages(o.history, o.since, o.now, o.pageSize ?? 1000)) {
    res.pagesScanned++;
    const outcome = classifyStage1(page, o.settings);
    if (outcome.kind === 'discard') {
      drop(outcome.reason);
      continue;
    }
    const visits = (await o.history.visits(page.url)).filter(
      (v) => v.visitTime !== undefined && v.visitTime >= o.since && v.visitTime <= o.now,
    );
    for (const v of visits) {
      const device = v.isLocal === false ? 'synced' : 'desktop';
      if (device === 'synced' && !o.settings.includeSyncedHistory) {
        drop('synced-excluded');
        continue;
      }
      const visit: HistoryVisit = {
        url: page.url,
        title: page.title ?? '',
        visitedAt: v.visitTime!,
        device,
        visitId: v.visitId,
      };
      res.visitsMatched++;
      if (outcome.kind === 'keep') events.push(...eventsFromKeep(outcome, visit, o.tokenizer, o.now));
      else res.aiCandidates.push(candidateFrom(outcome, visit));
    }
  }
  res.ingest = await ingestEvents(o.store, events, o.now);
  return res;
}
