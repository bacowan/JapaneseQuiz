import {
  buildClassifierPrompt,
  CLASSIFIER_RESPONSE_SCHEMA,
  CLASSIFIER_SYSTEM_PROMPT,
  parseClassifierResponse,
  type ClassifierAvailability,
  type ClassifierInput,
  type ClassifierVerdict,
  type LookupClassifier,
} from '@jlt/core';
import type { OffscreenReply } from './messages';

/**
 * Chrome's built-in Prompt API (Gemini Nano). The model runs entirely on the
 * device; nothing is sent to any server. Minimal typings – the API is not in
 * @types/chrome yet.
 */
interface LMSession {
  prompt(input: string, options?: { responseConstraint?: unknown; signal?: AbortSignal }): Promise<string>;
  clone(): Promise<LMSession>;
  destroy(): void;
}
interface LMCreateOptions {
  expectedInputs?: Array<{ type: 'text'; languages: string[] }>;
  expectedOutputs?: Array<{ type: 'text'; languages: string[] }>;
  initialPrompts?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  topK?: number;
  monitor?: (m: EventTarget) => void;
  signal?: AbortSignal;
}
interface LanguageModelStatic {
  availability(options?: LMCreateOptions): Promise<ClassifierAvailability>;
  create(options?: LMCreateOptions): Promise<LMSession>;
}

export const LANGUAGE_OPTIONS: LMCreateOptions = {
  expectedInputs: [{ type: 'text', languages: ['en', 'ja'] }],
  expectedOutputs: [{ type: 'text', languages: ['en', 'ja'] }],
};

export function promptApi(): LanguageModelStatic | null {
  const lm = (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
  return lm ?? null;
}

export async function promptApiAvailability(): Promise<ClassifierAvailability> {
  const lm = promptApi();
  if (!lm) return 'unavailable';
  try {
    return await lm.availability(LANGUAGE_OPTIONS);
  } catch {
    return 'unavailable';
  }
}

/**
 * Start the one-time model download. Must be called from a user gesture
 * (the Options page's "Download model" button).
 */
export async function downloadModel(onProgress: (fraction: number) => void): Promise<void> {
  const lm = promptApi();
  if (!lm) throw new Error('The Prompt API is not available in this browser.');
  const session = await lm.create({
    ...LANGUAGE_OPTIONS,
    monitor(m) {
      m.addEventListener('downloadprogress', (e) => onProgress((e as ProgressEvent).loaded));
    },
  });
  session.destroy();
}

/** LookupClassifier backed by Gemini Nano in the current context. */
export class PromptApiClassifier implements LookupClassifier {
  readonly name = 'gemini-nano';
  private base: Promise<LMSession> | null = null;

  availability(): Promise<ClassifierAvailability> {
    return promptApiAvailability();
  }

  private session(): Promise<LMSession> {
    const lm = promptApi();
    if (!lm) return Promise.reject(new Error('Prompt API unavailable'));
    this.base ??= lm.create({
      ...LANGUAGE_OPTIONS,
      initialPrompts: [{ role: 'system', content: CLASSIFIER_SYSTEM_PROMPT }],
    });
    return this.base;
  }

  async classify(batch: ClassifierInput[]): Promise<ClassifierVerdict[]> {
    const s = await (await this.session()).clone();
    try {
      const text = await s.prompt(buildClassifierPrompt(batch), { responseConstraint: CLASSIFIER_RESPONSE_SCHEMA });
      return parseClassifierResponse(text, batch);
    } finally {
      s.destroy();
    }
  }
}

/**
 * The Prompt API may not be exposed to extension service workers, so the
 * background falls back to an offscreen document that hosts the model.
 */
export class OffscreenClassifier implements LookupClassifier {
  readonly name = 'gemini-nano (offscreen)';

  private async ensureDocument(): Promise<void> {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['DOM_PARSER'],
      justification:
        "Runs Chrome's built-in on-device language model (Prompt API), which is not available to service workers, to classify history entries locally.",
    });
  }

  private async call(msg: { type: 'ai-availability' } | { type: 'ai-classify'; batch: ClassifierInput[] }) {
    await this.ensureDocument();
    const reply = (await chrome.runtime.sendMessage({ target: 'offscreen', ...msg })) as OffscreenReply | undefined;
    if (!reply) throw new Error('No reply from offscreen document');
    if (!reply.ok) throw new Error(reply.error);
    return reply;
  }

  async availability(): Promise<ClassifierAvailability> {
    try {
      return ((await this.call({ type: 'ai-availability' })).availability as ClassifierAvailability) ?? 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  async classify(batch: ClassifierInput[]): Promise<ClassifierVerdict[]> {
    return (await this.call({ type: 'ai-classify', batch })).verdicts ?? [];
  }

  async close(): Promise<void> {
    if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
  }
}

/** Best classifier for the service worker: in-worker if possible, else offscreen. */
export function backgroundClassifier(): LookupClassifier & { close?: () => Promise<void> } {
  return promptApi() ? new PromptApiClassifier() : new OffscreenClassifier();
}
