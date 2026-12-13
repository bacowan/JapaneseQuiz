import { createEmptyCard, fsrs, Rating, type Card, type FSRS, type Grade } from 'ts-fsrs';
import { DAY_MS, startOfDay } from './util';
import type { CardState, Item } from './types';

export type Grade4 = 1 | 2 | 3 | 4;
export const GRADES = { again: 1, hard: 2, good: 3, easy: 4 } as const satisfies Record<string, Grade4>;
export const GRADE_LABELS: Record<Grade4, string> = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };

let scheduler: FSRS | null = null;
const getScheduler = (): FSRS => (scheduler ??= fsrs({ enable_fuzz: false }));

export function newCardState(now: number): CardState {
  return toState(createEmptyCard(new Date(now)));
}

function toCard(s: CardState): Card {
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    scheduled_days: s.scheduledDays,
    learning_steps: s.learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state,
    last_review: s.lastReview !== undefined ? new Date(s.lastReview) : undefined,
  } as Card;
}

function toState(c: Card): CardState {
  const s: CardState = {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    scheduledDays: c.scheduled_days,
    learningSteps: c.learning_steps ?? 0,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state as CardState['state'],
  };
  if (c.last_review) s.lastReview = new Date(c.last_review).getTime();
  return s;
}

/** Apply a grade at time `now` and return the next card state. */
export function reviewCard(state: CardState, grade: Grade4, now: number): CardState {
  // ts-fsrs rejects reviews dated before the last review; clamp for safety.
  const at = state.lastReview !== undefined ? Math.max(now, state.lastReview) : now;
  const result = getScheduler().next(toCard(state), new Date(at), grade as unknown as Grade);
  return toState(result.card);
}

export const isNew = (s: CardState): boolean => s.state === 0;

/** Days until next due, for UI ("Good → 3d"). */
export function previewIntervals(state: CardState, now: number): Record<Grade4, number> {
  const out = {} as Record<Grade4, number>;
  for (const g of [1, 2, 3, 4] as const) out[g] = (reviewCard(state, g, now).due - now) / DAY_MS;
  return out;
}

export function formatInterval(days: number): string {
  if (days < 1 / 24) return `${Math.max(1, Math.round(days * 1440))}m`;
  if (days < 1) return `${Math.round(days * 24)}h`;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

/**
 * Re-lookup of an item that is already in review = a lapse ("Again").
 * Guards: only after the last review, and at most one lapse per window so a
 * burst of lookups (Google → Jisho → Weblio) counts once.
 */
export const RELOOKUP_LAPSE_WINDOW_MS = 6 * 60 * 60 * 1000;

export function shouldApplyRelookupLapse(item: Pick<Item, 'card' | 'lastLapseAt' | 'suppressed'>, visitedAt: number): boolean {
  if (item.suppressed || isNew(item.card)) return false;
  if (item.card.lastReview !== undefined && visitedAt <= item.card.lastReview) return false;
  if (item.lastLapseAt !== undefined && visitedAt - item.lastLapseAt < RELOOKUP_LAPSE_WINDOW_MS) return false;
  return true;
}

export interface DueSummary {
  /** Cards already in learning/review that are due now. */
  dueReviews: Item[];
  /** New cards available today (after the daily cap). */
  newToday: Item[];
  total: number;
}

/**
 * Work out today's queue. `newIntroducedToday` = number of new cards already
 * reviewed for the first time today (from the review log).
 */
export function dueSummary(items: Item[], now: number, newCardsPerDay: number, newIntroducedToday: number): DueSummary {
  const active = items.filter((i) => !i.suppressed);
  const dueReviews = active
    .filter((i) => !isNew(i.card) && i.card.due <= now)
    .sort((a, b) => a.card.due - b.card.due);
  const remainingNew = Math.max(0, newCardsPerDay - newIntroducedToday);
  const newToday = active
    .filter((i) => isNew(i.card))
    // Most-looked-up first: repeated lookups are the strongest signal.
    .sort((a, b) => b.lookupCount - a.lookupCount || b.lastSeen - a.lastSeen)
    .slice(0, remainingNew);
  return { dueReviews, newToday, total: dueReviews.length + newToday.length };
}

/** Pick the next session: due reviews first, then new cards. */
export function pickSession(summary: DueSummary, size: number): Item[] {
  return [...summary.dueReviews, ...summary.newToday].slice(0, size);
}

/** Consecutive days (ending today or yesterday) with at least one quiz review. */
export function computeStreak(reviewTimes: number[], now: number): number {
  const days = new Set(reviewTimes.map((t) => startOfDay(t)));
  let day = startOfDay(now);
  if (!days.has(day)) day = startOfDay(day - DAY_MS / 2);
  let streak = 0;
  while (days.has(day)) {
    streak++;
    day = startOfDay(day - DAY_MS / 2);
  }
  return streak;
}

export { Rating };
