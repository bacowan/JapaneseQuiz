import {
  DAY_MS,
  getStats,
  ingestEvents,
  META,
  runStage2,
  scanHistory,
  type AiCandidate,
} from '@jlt/core';
import { backgroundClassifier } from '../lib/ai';
import { getStore, loadSettings, saveSettings } from '../lib/db';
import { chromeHistory } from '../lib/history';
import type { AiRunSummary, Message, ScanSummary, Status } from '../lib/messages';
import { getTokenizer } from '../lib/tokenizer';

/**
 * Background job: hourly (configurable) history scan + on-demand "Scan now",
 * and the optional on-device AI filter, which runs only while the computer is idle.
 *
 * Privacy: history entries are filtered in memory. Discarded entries are
 * dropped immediately. Stage 1 "AI candidates" are held only in
 * chrome.storage.session (in memory, cleared when the browser closes) until
 * the on-device model judges them.
 */

const SCAN_ALARM = 'scan';
const AI_ALARM = 'ai-retry';
const AI_QUEUE_KEY = 'aiQueue';
const MAX_AI_QUEUE = 500;
const SCAN_OVERLAP_MS = 5 * 60_000;
const AI_MAX_PER_RUN = 30;

let scanning: Promise<ScanSummary> | null = null;
let aiRunning: Promise<AiRunSummary> | null = null;

// ------------------------------------------------------------------ alarms

async function ensureAlarm(): Promise<void> {
  const settings = await loadSettings();
  const period = Math.max(15, settings.scanIntervalMinutes);
  const existing = await chrome.alarms.get(SCAN_ALARM);
  if (!existing || existing.periodInMinutes !== period) {
    await chrome.alarms.create(SCAN_ALARM, { periodInMinutes: period, delayInMinutes: Math.min(period, 1) });
  }
  chrome.idle.setDetectionInterval(120);
}

// -------------------------------------------------------------------- scan

async function doScan(trigger: ScanSummary['trigger']): Promise<ScanSummary> {
  const store = getStore();
  const settings = await loadSettings();
  const now = Date.now();
  const base: ScanSummary = { at: now, trigger, added: 0, newItems: 0, lapses: 0, aiCandidates: 0, pagesScanned: 0, tokenizer: false };
  if (settings.pauseLogging) return { ...base, skipped: 'paused' };

  const lastScan = await store.getMeta<number>(META.lastScan);
  const since = lastScan ? lastScan - SCAN_OVERLAP_MS : now - settings.initialScanDays * DAY_MS;
  const tokenizer = await getTokenizer();
  try {
    const r = await scanHistory({ history: chromeHistory, store, settings, tokenizer, since, now });
    await store.setMeta(META.lastScan, now);
    let queued = 0;
    if (settings.aiFilterEnabled && r.aiCandidates.length) queued = await enqueueCandidates(r.aiCandidates);
    const summary: ScanSummary = {
      ...base,
      added: r.ingest.added,
      newItems: r.ingest.newItems,
      lapses: r.ingest.lapses,
      aiCandidates: queued,
      pagesScanned: r.pagesScanned,
      tokenizer: tokenizer !== null,
    };
    await store.setMeta('lastScanSummary', summary);
    return summary;
  } catch (e) {
    const summary = { ...base, error: e instanceof Error ? e.message : String(e) };
    await store.setMeta('lastScanSummary', summary);
    return summary;
  } finally {
    await updateBadge();
  }
}

function scan(trigger: ScanSummary['trigger']): Promise<ScanSummary> {
  // A manual scan must see history up to *now*: wait for any running scan, then scan again.
  if (scanning && trigger === 'manual') return scanning.then(() => scan('manual'));
  scanning ??= doScan(trigger).finally(() => {
    scanning = null;
  });
  return scanning;
}

// --------------------------------------------------------------- AI queue

async function readQueue(): Promise<AiCandidate[]> {
  const r = await chrome.storage.session.get(AI_QUEUE_KEY);
  return (r[AI_QUEUE_KEY] as AiCandidate[] | undefined) ?? [];
}
async function writeQueue(q: AiCandidate[]): Promise<void> {
  await chrome.storage.session.set({ [AI_QUEUE_KEY]: q.slice(-MAX_AI_QUEUE) });
}
async function enqueueCandidates(cands: AiCandidate[]): Promise<number> {
  const q = await readQueue();
  const seen = new Set(q.map((c) => `${c.url}|${c.visitedAt}`));
  const fresh = cands.filter((c) => !seen.has(`${c.url}|${c.visitedAt}`));
  await writeQueue([...q, ...fresh]);
  return fresh.length;
}

async function doProcessAiQueue(force: boolean): Promise<AiRunSummary> {
  const store = getStore();
  const settings = await loadSettings();
  const now = Date.now();
  const queue = await readQueue();
  const summary: AiRunSummary = { at: now, classified: 0, added: 0, reviews: 0, discarded: 0, remaining: queue.length, status: 'idle' };
  if (!settings.aiFilterEnabled || settings.pauseLogging) {
    if (!settings.aiFilterEnabled) await writeQueue([]);
    return { ...summary, remaining: settings.aiFilterEnabled ? queue.length : 0, status: 'disabled' };
  }
  if (queue.length === 0) return summary;
  if (!force && (await chrome.idle.queryState(120)) !== 'idle') return { ...summary, status: 'waiting-for-idle' };

  const classifier = backgroundClassifier();
  const availability = await classifier.availability();
  if (availability !== 'available') return { ...summary, status: `model-${availability}` };

  const tokenizer = await getTokenizer();
  const r = await runStage2(queue, {
    store,
    classifier,
    tokenizer,
    threshold: settings.aiConfidenceThreshold,
    now,
    batchSize: 5,
    maxClassifications: AI_MAX_PER_RUN,
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    pauseMs: 1500,
  });
  const ing = await ingestEvents(store, r.events, now);
  for (const rv of r.reviews) await store.putReview(rv);
  await writeQueue(r.remaining);
  await classifier.close?.();
  if (r.remaining.length) await chrome.alarms.create(AI_ALARM, { delayInMinutes: 2 });
  const out: AiRunSummary = {
    at: now,
    classified: r.classified,
    added: ing.added,
    reviews: r.reviews.length,
    discarded: r.discarded,
    remaining: r.remaining.length,
    status: r.error ? 'error' : 'done',
    ...(r.error ? { error: r.error } : {}),
  };
  await store.setMeta('lastAiSummary', out);
  await updateBadge();
  return out;
}

function processAiQueue(force = false): Promise<AiRunSummary> {
  aiRunning ??= doProcessAiQueue(force).finally(() => {
    aiRunning = null;
  });
  return aiRunning;
}

// ------------------------------------------------------------------- badge

async function updateBadge(): Promise<void> {
  try {
    const store = getStore();
    const settings = await loadSettings();
    const stats = await getStats(store, settings, Date.now());
    if (settings.pauseLogging) {
      await chrome.action.setBadgeText({ text: '❚❚' });
      await chrome.action.setBadgeBackgroundColor({ color: '#888' });
    } else if (stats.needsReview > 0) {
      // Items waiting for the user's Keep/Discard decision.
      await chrome.action.setBadgeText({ text: String(Math.min(stats.needsReview, 99)) });
      await chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
    const title = [
      'Japanese Lookup Tutor',
      `Due today: ${stats.total}`,
      stats.needsReview ? `${stats.needsReview} lookups need review` : '',
      settings.pauseLogging ? 'Logging paused' : '',
    ]
      .filter(Boolean)
      .join('\n');
    await chrome.action.setTitle({ title });
  } catch (e) {
    console.warn('badge update failed', e);
  }
}

// ---------------------------------------------------------------- pausing

async function setPaused(paused: boolean): Promise<void> {
  const settings = await loadSettings();
  if (paused === settings.pauseLogging) return;
  if (paused) {
    // Log everything up to now, then stop.
    await scan('manual');
    await saveSettings({ ...(await loadSettings()), pauseLogging: true });
    await writeQueue([]);
  } else {
    // History visited while paused is never logged.
    await getStore().setMeta(META.lastScan, Date.now());
    await saveSettings({ ...(await loadSettings()), pauseLogging: false });
  }
  await updateBadge();
}

// --------------------------------------------------------------- listeners

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarm().then(() => scan('install'));
});
chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm().then(updateBadge);
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SCAN_ALARM) void scan('alarm').then(() => processAiQueue());
  if (alarm.name === AI_ALARM) void processAiQueue();
});
chrome.idle.onStateChanged.addListener((state) => {
  if (state === 'idle') void processAiQueue();
});

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  if ('target' in msg) return false; // for the offscreen document
  const handle = async (): Promise<unknown> => {
    switch (msg.type) {
      case 'scan-now': {
        const s = await scan('manual');
        const ai = await processAiQueue(true);
        return { scan: s, ai };
      }
      case 'process-ai-queue':
        return processAiQueue(true);
      case 'set-paused':
        await setPaused(msg.paused);
        return { ok: true };
      case 'settings-changed':
        await ensureAlarm();
        if (!(await loadSettings()).aiFilterEnabled) await writeQueue([]);
        await updateBadge();
        return { ok: true };
      case 'data-changed':
        await updateBadge();
        return { ok: true };
      case 'get-status': {
        const store = getStore();
        const status: Status = {
          scanning: scanning !== null,
          aiQueue: (await readQueue()).length,
        };
        const lastScan = await store.getMeta<number>(META.lastScan);
        const lastSummary = await store.getMeta<ScanSummary>('lastScanSummary');
        const lastAi = await store.getMeta<AiRunSummary>('lastAiSummary');
        if (lastScan) status.lastScan = lastScan;
        if (lastSummary) status.lastSummary = lastSummary;
        if (lastAi) status.lastAi = lastAi;
        return status;
      }
      default:
        return undefined;
    }
  };
  handle().then(sendResponse, (e) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
  return true;
});

void ensureAlarm().then(updateBadge);
