import type { ClassifierInput, ClassifierVerdict } from '@jlt/core';

/** Messages between pages, the service worker and the offscreen document. */
export type Message =
  | { type: 'scan-now' }
  | { type: 'set-paused'; paused: boolean }
  | { type: 'settings-changed' }
  | { type: 'data-changed' }
  | { type: 'get-status' }
  | { type: 'process-ai-queue' }
  | { target: 'offscreen'; type: 'ai-availability' }
  | { target: 'offscreen'; type: 'ai-classify'; batch: ClassifierInput[] };

export interface ScanSummary {
  at: number;
  trigger: 'install' | 'alarm' | 'manual' | 'startup';
  added: number;
  newItems: number;
  lapses: number;
  aiCandidates: number;
  pagesScanned: number;
  tokenizer: boolean;
  skipped?: 'paused';
  error?: string;
}

export interface AiRunSummary {
  at: number;
  classified: number;
  added: number;
  reviews: number;
  discarded: number;
  remaining: number;
  status: string;
  error?: string;
}

export interface Status {
  scanning: boolean;
  lastScan?: number;
  lastSummary?: ScanSummary;
  lastAi?: AiRunSummary;
  aiQueue: number;
}

export type OffscreenReply =
  | { ok: true; availability?: string; verdicts?: ClassifierVerdict[] }
  | { ok: false; error: string };

export function send<T = unknown>(msg: Message): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

/** Tell the service worker that stored data changed (badge refresh). */
export function notifyDataChanged(): void {
  void send({ type: 'data-changed' }).catch(() => undefined);
}
