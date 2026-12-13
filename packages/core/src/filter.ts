import { cleanTerm, hasJapanese, safeDecode } from './japanese';
import { analyseQuery } from './query';
import { hostMatchesDomain, isSourceEnabled, type Settings } from './settings';
import { findSource, titleHead } from './sources/registry';
import type { LookupType, SourceCategory, TermLang } from './types';

/**
 * Stage 1 – the rule-based filter. Pure and synchronous; runs on every
 * history entry. Anything that is not `keep` or `ai-candidate` is dropped
 * immediately by the caller and never stored.
 */
export type Stage1Outcome =
  | {
      kind: 'keep';
      source: string;
      category: SourceCategory;
      terms: string[];
      lookupType: LookupType;
      termLang: TermLang;
      contextSentence?: string;
    }
  | {
      kind: 'ai-candidate';
      source: string;
      category: SourceCategory;
      /** Best rule-based guess at the term (bare query or title head). */
      termGuess: string;
      query?: string;
    }
  | { kind: 'discard'; reason: DiscardReason };

export type DiscardReason =
  | 'invalid-url'
  | 'not-web'
  | 'blocked-domain'
  | 'source-disabled'
  | 'not-a-search'
  | 'no-japanese'
  | 'no-term'
  | 'no-rule';

export interface HistoryLike {
  url: string;
  title?: string;
}

const GENERIC_QUERY_PARAMS = ['q', 'query', 'keyword', 'kw', 'search', 'p', 'text', 'word', 'w'];

/** Term extraction for user allow-listed domains. */
function genericTerm(u: URL, title: string): string | null {
  for (const p of GENERIC_QUERY_PARAMS) {
    const v = u.searchParams.get(p);
    if (v && hasJapanese(v)) return cleanTerm(v);
  }
  const segs = u.pathname.split('/').filter(Boolean).map(safeDecode);
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]!;
    if (hasJapanese(s)) return cleanTerm(s.replace(/\.\w+$/, ''));
  }
  const head = titleHead(title);
  return head || null;
}

export function classifyStage1(entry: HistoryLike, settings: Settings): Stage1Outcome {
  let u: URL;
  try {
    u = new URL(entry.url);
  } catch {
    return { kind: 'discard', reason: 'invalid-url' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { kind: 'discard', reason: 'not-web' };
  const title = entry.title ?? '';
  const hostname = u.hostname.toLowerCase();

  // Block list always wins.
  if (settings.blockDomains.some((d) => hostMatchesDomain(hostname, d))) {
    return { kind: 'discard', reason: 'blocked-domain' };
  }
  const allowed = settings.allowDomains.some((d) => hostMatchesDomain(hostname, d));

  const source = findSource(u);
  if (source && isSourceEnabled(settings, source.id)) {
    if (source.category === 'searchEngine' && source.query) {
      const q = source.query(u);
      if (!q) return allowed ? keepGeneric(u, title) : { kind: 'discard', reason: 'not-a-search' };
      const a = analyseQuery(q);
      if (a.kind === 'lookup') {
        return {
          kind: 'keep',
          source: source.id,
          category: source.category,
          terms: a.terms,
          lookupType: a.lookupType,
          termLang: a.termLang,
        };
      }
      if (a.kind === 'bare') {
        return { kind: 'ai-candidate', source: source.id, category: source.category, termGuess: a.termGuess, query: q };
      }
      return { kind: 'discard', reason: 'no-japanese' };
    }
    if (source.parse) {
      const p = source.parse(u, title);
      if (p && p.terms.length) {
        return {
          kind: 'keep',
          source: source.id,
          category: source.category,
          terms: p.terms,
          lookupType: p.lookupType,
          termLang: p.terms.some(hasJapanese) ? 'ja' : 'en',
          ...(p.contextSentence ? { contextSentence: p.contextSentence } : {}),
        };
      }
      return allowed ? keepGeneric(u, title) : { kind: 'discard', reason: 'no-term' };
    }
  }

  if (allowed) return keepGeneric(u, title);
  if (source) return { kind: 'discard', reason: 'source-disabled' };

  if (settings.japaneseTitlePages && hasJapanese(title)) {
    return { kind: 'ai-candidate', source: hostname.replace(/^www\./, ''), category: 'japaneseTitle', termGuess: titleHead(title) };
  }
  return { kind: 'discard', reason: 'no-rule' };
}

function keepGeneric(u: URL, title: string): Stage1Outcome {
  const term = genericTerm(u, title);
  if (!term) return { kind: 'discard', reason: 'no-term' };
  return {
    kind: 'keep',
    source: u.hostname.toLowerCase().replace(/^www\./, ''),
    category: 'custom',
    terms: [term],
    lookupType: 'unknown',
    termLang: hasJapanese(term) ? 'ja' : 'en',
  };
}
