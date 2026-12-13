/**
 * Shared data model. Every persisted record has a stable UUID `id` and an
 * `updatedAt` (epoch ms) so that a future opt-in sync can merge with
 * last-write-wins. Dates are stored as epoch milliseconds so the records are
 * plain JSON (export/import, IndexedDB, SQLite, Drive appDataFolder).
 */

export type LookupType = 'meaning' | 'reading' | 'pitch' | 'grammar' | 'usage' | 'unknown';
export const LOOKUP_TYPES: readonly LookupType[] = ['meaning', 'reading', 'pitch', 'grammar', 'usage', 'unknown'];

/** Items aggregate lookups per (lemma, family). */
export type LookupFamily = 'vocab' | 'reading' | 'grammar' | 'kanji';

export type Device = 'desktop' | 'synced';
export type FilterStage = 'rules' | 'ai' | 'user';
export type TermLang = 'ja' | 'en';

export type SourceCategory =
  | 'searchEngine'
  | 'dictionary'
  | 'grammar'
  | 'pronunciation'
  | 'translation'
  | 'japaneseTitle'
  | 'custom';

/** A raw browser-history visit. Never persisted: it is filtered in memory. */
export interface HistoryVisit {
  url: string;
  title?: string;
  visitedAt: number;
  device: Device;
  /** Stable per-visit id from the history API, used for de-duplication. */
  visitId?: string;
}

export interface LookupEvent {
  id: string;
  /** De-duplication key: the same visit is never logged twice. */
  dedupeKey: string;
  term: string;
  termLang: TermLang;
  /** Dictionary form (kuromoji) – filled in by the normaliser. */
  lemma: string;
  lookupType: LookupType;
  /** Source id, e.g. "jisho", "google". */
  source: string;
  url: string;
  title: string;
  device: Device;
  visitedAt: number;
  contextSentence?: string;
  filterStage: FilterStage;
  confidence?: number;
  /** Item this event was aggregated into. */
  itemId?: string;
  createdAt: number;
  updatedAt: number;
}

/** Serialisable FSRS card state (mirrors ts-fsrs `Card`, dates as epoch ms). */
export interface CardState {
  due: number;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  /** 0 New, 1 Learning, 2 Review, 3 Relearning (ts-fsrs `State`). */
  state: 0 | 1 | 2 | 3;
  lastReview?: number;
}

export interface Item {
  id: string;
  /** `${family}:${lemma}` – unique. */
  key: string;
  lemma: string;
  family: LookupFamily;
  termLang: TermLang;
  /** Surface forms seen, most recent first. */
  surfaces: string[];
  lookupTypes: LookupType[];
  lookupCount: number;
  firstSeen: number;
  lastSeen: number;
  /** Source ids seen. */
  sources: string[];
  /** Up to MAX_CONTEXTS example context sentences. */
  contexts: string[];
  card: CardState;
  /** "I know this – stop quizzing me". */
  suppressed: boolean;
  /** Last time a re-lookup was fed into FSRS as a lapse. */
  lastLapseAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** A low-confidence AI verdict waiting for the user's Keep/Discard. */
export interface ReviewEntry {
  id: string;
  /** SHA-256 of the normalised URL – the decision cache key. */
  urlHash: string;
  url: string;
  title: string;
  device: Device;
  visitedAt: number;
  dedupeKey: string;
  source: string;
  sourceCategory: SourceCategory;
  suggestedTerm: string;
  suggestedType: LookupType;
  confidence: number;
  createdAt: number;
  updatedAt: number;
}

/**
 * A remembered verdict for a normalised URL (stored by hash only, so the
 * decision cache never contains readable history).
 */
export interface Decision {
  id: string;
  urlHash: string;
  verdict: 'keep' | 'discard';
  term?: string;
  lookupType?: LookupType;
  stage: 'ai' | 'user';
  confidence?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ReviewLogEntry {
  id: string;
  itemId: string;
  rating: 1 | 2 | 3 | 4;
  /** 'quiz' or 'relookup' (a lapse inferred from a repeat lookup). */
  origin: 'quiz' | 'relookup';
  reviewedAt: number;
  cardType?: string;
  /** True when this was the card's first ever review (counts toward the daily new-card cap). */
  wasNew?: boolean;
  createdAt: number;
  updatedAt: number;
}
