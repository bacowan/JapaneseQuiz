import type { Decision, Item, LookupEvent, ReviewEntry, ReviewLogEntry } from '../types';

/**
 * Persistence boundary. Implemented with Dexie/IndexedDB in the extension
 * (and a future PWA), in memory for tests, and later SQLite in a local helper.
 */
export interface LookupStore {
  /** Run `fn` atomically (a single IndexedDB transaction over all tables). */
  atomic<T>(fn: () => Promise<T>): Promise<T>;

  hasEvent(dedupeKey: string): Promise<boolean>;
  putEvents(events: LookupEvent[]): Promise<void>;
  getEvent(id: string): Promise<LookupEvent | undefined>;
  listEvents(): Promise<LookupEvent[]>;
  eventsForItem(itemId: string): Promise<LookupEvent[]>;
  deleteEvents(ids: string[]): Promise<void>;

  getItem(id: string): Promise<Item | undefined>;
  getItemByKey(key: string): Promise<Item | undefined>;
  putItem(item: Item): Promise<void>;
  listItems(): Promise<Item[]>;
  deleteItems(ids: string[]): Promise<void>;

  listReviews(): Promise<ReviewEntry[]>;
  getReview(id: string): Promise<ReviewEntry | undefined>;
  hasReviewForDedupe(dedupeKey: string): Promise<boolean>;
  putReview(r: ReviewEntry): Promise<void>;
  deleteReviews(ids: string[]): Promise<void>;

  getDecision(urlHash: string): Promise<Decision | undefined>;
  putDecision(d: Decision): Promise<void>;
  listDecisions(): Promise<Decision[]>;

  addReviewLog(e: ReviewLogEntry): Promise<void>;
  listReviewLog(since?: number): Promise<ReviewLogEntry[]>;

  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;

  /** Delete everything (events, items, reviews, decisions, log, meta). */
  clearAll(): Promise<void>;
}

/** Simple in-memory implementation (tests, Node tooling). */
export class MemoryStore implements LookupStore {
  events = new Map<string, LookupEvent>();
  items = new Map<string, Item>();
  reviews = new Map<string, ReviewEntry>();
  decisions = new Map<string, Decision>();
  log: ReviewLogEntry[] = [];
  meta = new Map<string, unknown>();

  async atomic<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }
  async hasEvent(dedupeKey: string) {
    for (const e of this.events.values()) if (e.dedupeKey === dedupeKey) return true;
    return false;
  }
  async putEvents(events: LookupEvent[]) {
    for (const e of events) this.events.set(e.id, structuredClone(e));
  }
  async getEvent(id: string) {
    const e = this.events.get(id);
    return e && structuredClone(e);
  }
  async listEvents() {
    return [...this.events.values()].map((e) => structuredClone(e));
  }
  async eventsForItem(itemId: string) {
    return (await this.listEvents()).filter((e) => e.itemId === itemId);
  }
  async deleteEvents(ids: string[]) {
    for (const id of ids) this.events.delete(id);
  }
  async getItem(id: string) {
    const i = this.items.get(id);
    return i && structuredClone(i);
  }
  async getItemByKey(key: string) {
    for (const i of this.items.values()) if (i.key === key) return structuredClone(i);
    return undefined;
  }
  async putItem(item: Item) {
    this.items.set(item.id, structuredClone(item));
  }
  async listItems() {
    return [...this.items.values()].map((i) => structuredClone(i));
  }
  async deleteItems(ids: string[]) {
    for (const id of ids) this.items.delete(id);
  }
  async listReviews() {
    return [...this.reviews.values()].map((r) => structuredClone(r));
  }
  async getReview(id: string) {
    const r = this.reviews.get(id);
    return r && structuredClone(r);
  }
  async hasReviewForDedupe(dedupeKey: string) {
    for (const r of this.reviews.values()) if (r.dedupeKey === dedupeKey) return true;
    return false;
  }
  async putReview(r: ReviewEntry) {
    this.reviews.set(r.id, structuredClone(r));
  }
  async deleteReviews(ids: string[]) {
    for (const id of ids) this.reviews.delete(id);
  }
  async getDecision(urlHash: string) {
    for (const d of this.decisions.values()) if (d.urlHash === urlHash) return structuredClone(d);
    return undefined;
  }
  async putDecision(d: Decision) {
    for (const [id, x] of this.decisions) if (x.urlHash === d.urlHash && id !== d.id) this.decisions.delete(id);
    this.decisions.set(d.id, structuredClone(d));
  }
  async listDecisions() {
    return [...this.decisions.values()].map((d) => structuredClone(d));
  }
  async addReviewLog(e: ReviewLogEntry) {
    this.log.push(structuredClone(e));
  }
  async listReviewLog(since = 0) {
    return this.log.filter((e) => e.reviewedAt >= since).map((e) => structuredClone(e));
  }
  async getMeta<T>(key: string) {
    return this.meta.get(key) as T | undefined;
  }
  async setMeta(key: string, value: unknown) {
    this.meta.set(key, structuredClone(value));
  }
  async clearAll() {
    this.events.clear();
    this.items.clear();
    this.reviews.clear();
    this.decisions.clear();
    this.log = [];
    this.meta.clear();
  }
}
