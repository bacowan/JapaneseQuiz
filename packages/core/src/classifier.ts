import { buildEvents, candidateVisit, visitKey, type AiCandidate } from './extract';
import { cleanTerm } from './japanese';
import type { Tokenizer } from './normalise';
import type { LookupStore } from './storage/store';
import { LOOKUP_TYPES, type Decision, type LookupEvent, type LookupType, type ReviewEntry } from './types';
import { normaliseUrl, sha256Hex, uuid } from './util';

/**
 * Stage 2 – optional on-device AI filter. Any on-device model can be plugged
 * in behind this interface (Chrome's Prompt API / Gemini Nano in v1).
 */
export type ClassifierAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface ClassifierInput {
  url: string;
  title: string;
  query?: string;
  termGuess: string;
}

export interface ClassifierVerdict {
  isLanguageLookup: boolean;
  term: string;
  lookupType: LookupType;
  /** 0–1 */
  confidence: number;
}

export interface LookupClassifier {
  readonly name: string;
  availability(): Promise<ClassifierAvailability>;
  /** Classify a batch; must return one verdict per input, in order. */
  classify(batch: ClassifierInput[]): Promise<ClassifierVerdict[]>;
}

// ------------------------------------------------------------------ prompt

export const CLASSIFIER_SYSTEM_PROMPT = `You classify browser-history entries for a Japanese learner who LIVES IN JAPAN.
Decide for each entry whether the user was looking up a Japanese word, phrase, kanji or grammar point in order to understand it (a language lookup).
Everyday Japanese searches are NOT language lookups: restaurants, shops, places, stations, train times, weather, news, products, shopping, people, companies, events, recipes, how-to tasks.
Searching a bare word or short phrase on its own (e.g. "承る", "やばい", "お疲れ様です") usually IS a language lookup.
For each entry return: isLanguageLookup (boolean), term (the Japanese word/phrase looked up, in its original script, or "" if none), lookupType (one of "meaning", "reading", "pitch", "grammar", "usage", "unknown"), and confidence (0 to 1).`;

/** JSON schema for `responseConstraint` (structured output). */
export const CLASSIFIER_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          isLanguageLookup: { type: 'boolean' },
          term: { type: 'string' },
          lookupType: { type: 'string', enum: [...LOOKUP_TYPES] },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
        required: ['index', 'isLanguageLookup', 'term', 'lookupType', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
} as const;

export function buildClassifierPrompt(batch: ClassifierInput[]): string {
  const lines = batch.map((c, i) => {
    let host = '';
    try {
      host = new URL(c.url).hostname;
    } catch {
      /* ignore */
    }
    const parts = [`#${i}`, `site: ${host}`];
    if (c.query) parts.push(`search query: ${JSON.stringify(c.query)}`);
    if (c.title) parts.push(`page title: ${JSON.stringify(c.title.slice(0, 200))}`);
    return parts.join(' | ');
  });
  return `Classify these ${batch.length} entries. Answer with JSON: {"results":[{"index":0,...}, ...]} containing exactly one result per entry.\n${lines.join('\n')}`;
}

const clamp01 = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/**
 * Parse a model response defensively. Missing/invalid results become
 * zero-confidence verdicts (→ "Needs review"), never silent keeps.
 */
export function parseClassifierResponse(text: string, batch: ClassifierInput[]): ClassifierVerdict[] {
  let data: unknown;
  try {
    const m = /\{[\s\S]*\}/.exec(text);
    data = JSON.parse(m ? m[0] : text);
  } catch {
    data = null;
  }
  const results: unknown[] = Array.isArray((data as { results?: unknown })?.results)
    ? ((data as { results: unknown[] }).results)
    : Array.isArray(data)
      ? (data as unknown[])
      : [];
  return batch.map((input, i) => {
    const r = (results.find((x) => (x as { index?: unknown })?.index === i) ?? results[i]) as
      | Partial<ClassifierVerdict>
      | undefined;
    if (!r || typeof r !== 'object') {
      return { isLanguageLookup: false, term: input.termGuess, lookupType: 'unknown', confidence: 0 };
    }
    const lookupType = LOOKUP_TYPES.includes(r.lookupType as LookupType) ? (r.lookupType as LookupType) : 'unknown';
    const term = typeof r.term === 'string' && cleanTerm(r.term) ? cleanTerm(r.term) : input.termGuess;
    return { isLanguageLookup: r.isLanguageLookup === true, term, lookupType, confidence: clamp01(r.confidence) };
  });
}

// --------------------------------------------------------------- run stage

export interface Stage2Options {
  store: LookupStore;
  classifier: LookupClassifier | null;
  tokenizer: Tokenizer | null;
  threshold: number;
  now: number;
  batchSize?: number;
  /** Rate limit: max distinct URLs classified per run; the rest is returned in `remaining`. */
  maxClassifications?: number;
  /** Pause between batches (rate limiting). */
  sleep?: (ms: number) => Promise<void>;
  pauseMs?: number;
}

export interface Stage2Result {
  events: LookupEvent[];
  reviews: ReviewEntry[];
  discarded: number;
  fromCache: number;
  classified: number;
  /** Candidates not processed this run (rate limit or classifier error). */
  remaining: AiCandidate[];
  error?: string;
}

export async function urlHash(url: string): Promise<string> {
  return sha256Hex(normaliseUrl(url));
}

/**
 * Judge Stage 1 AI candidates. Verdicts are cached per normalised URL (by
 * hash only) so nothing is judged twice; user decisions take precedence.
 */
export async function runStage2(candidates: AiCandidate[], o: Stage2Options): Promise<Stage2Result> {
  const res: Stage2Result = { events: [], reviews: [], discarded: 0, fromCache: 0, classified: 0, remaining: [] };
  const groups = new Map<string, AiCandidate[]>();

  for (const c of candidates) {
    const key = visitKey(c);
    if ((await o.store.hasEvent(key)) || (await o.store.hasReviewForDedupe(key))) continue;
    const h = await urlHash(c.url);
    const d = await o.store.getDecision(h);
    if (d) {
      res.fromCache++;
      if (d.verdict === 'keep') {
        res.events.push(
          ...buildEvents(
            {
              visit: candidateVisit(c),
              terms: [d.term ?? c.termGuess],
              lookupType: d.lookupType ?? 'unknown',
              source: c.source,
              filterStage: d.stage === 'user' ? 'user' : 'ai',
              ...(d.confidence !== undefined ? { confidence: d.confidence } : {}),
            },
            o.tokenizer,
            o.now,
          ),
        );
      } else res.discarded++;
      continue;
    }
    const g = groups.get(h);
    if (g) g.push(c);
    else groups.set(h, [c]);
  }

  const pending = [...groups.entries()];
  if (pending.length === 0) return res;
  if (!o.classifier) {
    // AI disabled/unavailable: candidates are simply discarded.
    res.discarded += pending.reduce((n, [, cs]) => n + cs.length, 0);
    return res;
  }

  const batchSize = o.batchSize ?? 5;
  const limit = o.maxClassifications ?? Infinity;
  let idx = 0;
  while (idx < pending.length && res.classified < limit) {
    const slice = pending.slice(idx, idx + Math.min(batchSize, limit - res.classified));
    const inputs: ClassifierInput[] = slice.map(([, cs]) => {
      const c = cs[0]!;
      const input: ClassifierInput = { url: c.url, title: c.title, termGuess: c.termGuess };
      if (c.query) input.query = c.query;
      return input;
    });
    let verdicts: ClassifierVerdict[];
    try {
      verdicts = await o.classifier.classify(inputs);
    } catch (e) {
      res.error = e instanceof Error ? e.message : String(e);
      break;
    }
    res.classified += slice.length;
    for (let j = 0; j < slice.length; j++) {
      const [hash, cs] = slice[j]!;
      const v = verdicts[j] ?? { isLanguageLookup: false, term: cs[0]!.termGuess, lookupType: 'unknown', confidence: 0 };
      const confident = v.confidence >= o.threshold;
      if (confident) {
        const d: Decision = {
          id: uuid(),
          urlHash: hash,
          verdict: v.isLanguageLookup ? 'keep' : 'discard',
          stage: 'ai',
          confidence: v.confidence,
          createdAt: o.now,
          updatedAt: o.now,
        };
        if (v.isLanguageLookup) {
          d.term = v.term;
          d.lookupType = v.lookupType;
        }
        await o.store.putDecision(d);
      }
      for (const c of cs) {
        if (confident && v.isLanguageLookup) {
          res.events.push(
            ...buildEvents(
              {
                visit: candidateVisit(c),
                terms: [v.term],
                lookupType: v.lookupType,
                source: c.source,
                filterStage: 'ai',
                confidence: v.confidence,
              },
              o.tokenizer,
              o.now,
            ),
          );
        } else if (confident) {
          res.discarded++;
        } else {
          res.reviews.push({
            id: uuid(),
            urlHash: hash,
            url: c.url,
            title: c.title,
            device: c.device,
            visitedAt: c.visitedAt,
            dedupeKey: visitKey(c),
            source: c.source,
            sourceCategory: c.category,
            suggestedTerm: v.term || c.termGuess,
            suggestedType: v.lookupType,
            confidence: v.confidence,
            createdAt: o.now,
            updatedAt: o.now,
          });
        }
      }
    }
    idx += slice.length;
    if (o.sleep && o.pauseMs && idx < pending.length && res.classified < limit) await o.sleep(o.pauseMs);
  }
  for (const [, cs] of pending.slice(idx)) res.remaining.push(...cs);
  return res;
}
