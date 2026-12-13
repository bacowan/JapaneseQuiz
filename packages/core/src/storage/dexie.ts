import Dexie, { type Table } from 'dexie';
import type { Decision, Item, LookupEvent, ReviewEntry, ReviewLogEntry } from '../types';
import type { LookupStore } from './store';

interface MetaRow {
  key: string;
  value: unknown;
}

/** IndexedDB schema. Every table is keyed by a UUID; indexes support the pipeline's lookups. */
export class LookupDatabase extends Dexie {
  events!: Table<LookupEvent, string>;
  items!: Table<Item, string>;
  reviews!: Table<ReviewEntry, string>;
  decisions!: Table<Decision, string>;
  reviewLog!: Table<ReviewLogEntry, string>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'japanese-lookup-tutor', options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options);
    this.version(1).stores({
      events: 'id, &dedupeKey, itemId, visitedAt, source, lookupType, device, filterStage',
      items: 'id, &key, lemma, family, lastSeen, card.due, suppressed',
      reviews: 'id, urlHash, dedupeKey, visitedAt',
      decisions: 'id, &urlHash',
      reviewLog: 'id, itemId, reviewedAt',
      meta: 'key',
    });
  }
}

export class DexieStore implements LookupStore {
  constructor(readonly db: LookupDatabase = new LookupDatabase()) {}

  private get tables() {
    const d = this.db;
    return [d.events, d.items, d.reviews, d.decisions, d.reviewLog, d.meta];
  }

  atomic<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.transaction('rw', this.tables, fn);
  }

  async hasEvent(dedupeKey: string) {
    return (await this.db.events.where('dedupeKey').equals(dedupeKey).count()) > 0;
  }
  async putEvents(events: LookupEvent[]) {
    await this.db.events.bulkPut(events);
  }
  getEvent(id: string) {
    return this.db.events.get(id);
  }
  listEvents() {
    return this.db.events.orderBy('visitedAt').reverse().toArray();
  }
  eventsForItem(itemId: string) {
    return this.db.events.where('itemId').equals(itemId).toArray();
  }
  async deleteEvents(ids: string[]) {
    await this.db.events.bulkDelete(ids);
  }

  getItem(id: string) {
    return this.db.items.get(id);
  }
  getItemByKey(key: string) {
    return this.db.items.where('key').equals(key).first();
  }
  async putItem(item: Item) {
    await this.db.items.put(item);
  }
  listItems() {
    return this.db.items.toArray();
  }
  async deleteItems(ids: string[]) {
    await this.db.items.bulkDelete(ids);
  }

  listReviews() {
    return this.db.reviews.orderBy('visitedAt').reverse().toArray();
  }
  getReview(id: string) {
    return this.db.reviews.get(id);
  }
  async hasReviewForDedupe(dedupeKey: string) {
    return (await this.db.reviews.where('dedupeKey').equals(dedupeKey).count()) > 0;
  }
  async putReview(r: ReviewEntry) {
    await this.db.reviews.put(r);
  }
  async deleteReviews(ids: string[]) {
    await this.db.reviews.bulkDelete(ids);
  }

  getDecision(urlHash: string) {
    return this.db.decisions.where('urlHash').equals(urlHash).first();
  }
  async putDecision(d: Decision) {
    await this.db.transaction('rw', this.db.decisions, async () => {
      await this.db.decisions.where('urlHash').equals(d.urlHash).and((x) => x.id !== d.id).delete();
      await this.db.decisions.put(d);
    });
  }
  listDecisions() {
    return this.db.decisions.toArray();
  }

  async addReviewLog(e: ReviewLogEntry) {
    await this.db.reviewLog.put(e);
  }
  listReviewLog(since = 0) {
    return this.db.reviewLog.where('reviewedAt').aboveOrEqual(since).toArray();
  }

  async getMeta<T>(key: string) {
    return (await this.db.meta.get(key))?.value as T | undefined;
  }
  async setMeta(key: string, value: unknown) {
    await this.db.meta.put({ key, value });
  }

  async clearAll() {
    await this.db.transaction('rw', this.tables, async () => {
      await Promise.all(this.tables.map((t) => t.clear()));
    });
  }
}
