import { resolveSettings, type Settings } from './settings';
import type { LookupStore } from './storage/store';
import type { Decision, Item, LookupEvent, ReviewEntry, ReviewLogEntry } from './types';
import { META } from './service';

export const BACKUP_FORMAT = 'japanese-lookup-tutor-backup';
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: number;
  settings: Settings;
  events: LookupEvent[];
  items: Item[];
  reviews: ReviewEntry[];
  decisions: Decision[];
  reviewLog: ReviewLogEntry[];
}

export async function exportBackup(store: LookupStore, now: number): Promise<Backup> {
  const [events, items, reviews, decisions, reviewLog, settings] = await Promise.all([
    store.listEvents(),
    store.listItems(),
    store.listReviews(),
    store.listDecisions(),
    store.listReviewLog(),
    store.getMeta<Partial<Settings>>(META.settings),
  ]);
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now,
    settings: resolveSettings(settings),
    events,
    items,
    reviews,
    decisions,
    reviewLog,
  };
}

export class BackupError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasIdAndTime = (v: unknown): boolean =>
  isObj(v) && typeof v.id === 'string' && v.id.length > 0 && typeof v.updatedAt === 'number';

function arrayOf<T>(v: unknown, name: string, check: (x: Record<string, unknown>) => boolean): T[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new BackupError(`"${name}" must be an array`);
  v.forEach((x, i) => {
    if (!hasIdAndTime(x) || !check(x as Record<string, unknown>)) throw new BackupError(`Invalid ${name}[${i}]`);
  });
  return v as T[];
}

/** Validate an untrusted JSON value as a backup (throws BackupError). */
export function parseBackup(json: unknown): Backup {
  if (!isObj(json) || json.format !== BACKUP_FORMAT) throw new BackupError('Not a Japanese Lookup Tutor backup file');
  if (typeof json.version !== 'number' || json.version > BACKUP_VERSION) {
    throw new BackupError(`Unsupported backup version ${String(json.version)}`);
  }
  return {
    format: BACKUP_FORMAT,
    version: json.version,
    exportedAt: typeof json.exportedAt === 'number' ? json.exportedAt : 0,
    settings: resolveSettings(isObj(json.settings) ? (json.settings as Partial<Settings>) : undefined),
    events: arrayOf<LookupEvent>(json.events, 'events', (x) => typeof x.term === 'string' && typeof x.dedupeKey === 'string' && typeof x.visitedAt === 'number'),
    items: arrayOf<Item>(json.items, 'items', (x) => typeof x.key === 'string' && typeof x.lemma === 'string' && isObj(x.card)),
    reviews: arrayOf<ReviewEntry>(json.reviews, 'reviews', (x) => typeof x.urlHash === 'string'),
    decisions: arrayOf<Decision>(json.decisions, 'decisions', (x) => typeof x.urlHash === 'string' && (x.verdict === 'keep' || x.verdict === 'discard')),
    reviewLog: arrayOf<ReviewLogEntry>(json.reviewLog, 'reviewLog', (x) => typeof x.itemId === 'string' && typeof x.reviewedAt === 'number'),
  };
}

export interface ImportResult {
  events: number;
  items: number;
  reviews: number;
  decisions: number;
  reviewLog: number;
}

/**
 * Merge a backup into the store, record by record, last-write-wins on
 * `updatedAt` (the same rule a future sync will use). Items are matched by id,
 * then by key, so importing into a fresh profile and into an existing one both work.
 */
export async function importBackup(
  store: LookupStore,
  backup: Backup,
  opts: { importSettings: boolean } = { importSettings: true },
): Promise<ImportResult> {
  const res: ImportResult = { events: 0, items: 0, reviews: 0, decisions: 0, reviewLog: 0 };
  await store.atomic(async () => {
    const itemIdMap = new Map<string, string>();
    for (const item of backup.items) {
      const byId = await store.getItem(item.id);
      const byKey = byId ?? (await store.getItemByKey(item.key));
      if (byKey && byKey.id !== item.id) {
        itemIdMap.set(item.id, byKey.id);
        if (item.updatedAt > byKey.updatedAt) {
          await store.putItem({ ...item, id: byKey.id });
          res.items++;
        }
        continue;
      }
      if (!byKey || item.updatedAt > byKey.updatedAt) {
        await store.putItem(item);
        res.items++;
      }
    }
    const mapItem = (id: string | undefined) => (id ? (itemIdMap.get(id) ?? id) : id);
    const existingEvents = new Map((await store.listEvents()).map((e) => [e.id, e]));
    const fresh: LookupEvent[] = [];
    for (const e of backup.events) {
      const cur = existingEvents.get(e.id);
      if (cur ? e.updatedAt > cur.updatedAt : !(await store.hasEvent(e.dedupeKey))) {
        const itemId = mapItem(e.itemId);
        fresh.push(itemId ? { ...e, itemId } : e);
      }
    }
    await store.putEvents(fresh);
    res.events = fresh.length;
    const existingReviews = new Map((await store.listReviews()).map((r) => [r.id, r]));
    for (const r of backup.reviews) {
      const cur = existingReviews.get(r.id);
      if (!cur || r.updatedAt > cur.updatedAt) {
        await store.putReview(r);
        res.reviews++;
      }
    }
    for (const d of backup.decisions) {
      const cur = await store.getDecision(d.urlHash);
      if (!cur || d.updatedAt > cur.updatedAt) {
        await store.putDecision(d);
        res.decisions++;
      }
    }
    const logIds = new Set((await store.listReviewLog()).map((l) => l.id));
    for (const l of backup.reviewLog) {
      if (!logIds.has(l.id)) {
        await store.addReviewLog({ ...l, itemId: mapItem(l.itemId) ?? l.itemId });
        res.reviewLog++;
      }
    }
    if (opts.importSettings) await store.setMeta(META.settings, backup.settings);
  });
  return res;
}
