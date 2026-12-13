import { describe, expect, it } from 'vitest';
import { BackupError, exportBackup, importBackup, parseBackup } from '../src/backup';
import { gradeItem, ingestEvents, META } from '../src/service';
import { defaultSettings } from '../src/settings';
import { T0, ev, newStore } from './helpers/fixtures';

async function seeded() {
  const s = newStore();
  await s.setMeta(META.settings, { ...defaultSettings(), newCardsPerDay: 7 });
  await ingestEvents(s, [ev({ term: '承る', dedupeKey: 'a' }), ev({ term: '雨', dedupeKey: 'b' })], T0);
  const [item] = await s.listItems();
  await gradeItem(s, item!.id, 3, T0 + 1000);
  await s.putDecision({ id: 'd', urlHash: 'h', verdict: 'discard', stage: 'user', createdAt: T0, updatedAt: T0 });
  return s;
}

describe('backup', () => {
  it('round-trips through JSON into an empty store', async () => {
    const src = await seeded();
    const json = JSON.parse(JSON.stringify(await exportBackup(src, T0)));
    const dst = newStore();
    const r = await importBackup(dst, parseBackup(json));
    expect(r).toMatchObject({ events: 2, items: 2, decisions: 1, reviewLog: 1 });
    expect(await dst.listItems()).toEqual(await src.listItems());
    expect((await dst.getMeta<{ newCardsPerDay: number }>(META.settings))!.newCardsPerDay).toBe(7);
  });

  it('merges last-write-wins and is idempotent', async () => {
    const src = await seeded();
    const backup = await exportBackup(src, T0);
    const r = await importBackup(src, backup);
    expect(r).toEqual({ events: 0, items: 0, reviews: 0, decisions: 0, reviewLog: 0 });

    // A newer item in the backup wins; an older one does not.
    const item = backup.items[0]!;
    const newer = { ...backup, items: [{ ...item, suppressed: true, updatedAt: item.updatedAt + 1 }] };
    await importBackup(src, newer);
    expect((await src.getItem(item.id))!.suppressed).toBe(true);
    const older = { ...backup, items: [{ ...item, suppressed: false, updatedAt: 0 }] };
    await importBackup(src, older);
    expect((await src.getItem(item.id))!.suppressed).toBe(true);
  });

  it('matches items by key when ids differ (two profiles)', async () => {
    const a = await seeded();
    const b = newStore();
    await ingestEvents(b, [ev({ term: '承る', dedupeKey: 'zzz' })], T0);
    await importBackup(b, await exportBackup(a, T0));
    const items = await b.listItems();
    expect(items.filter((i) => i.lemma === '承る')).toHaveLength(1);
    const events = await b.listEvents();
    const id = items.find((i) => i.lemma === '承る')!.id;
    expect(events.filter((e) => e.term === '承る').every((e) => e.itemId === id)).toBe(true);
  });

  it('rejects invalid files', () => {
    expect(() => parseBackup({})).toThrow(BackupError);
    expect(() => parseBackup({ format: 'japanese-lookup-tutor-backup', version: 99 })).toThrow(/version/);
    expect(() =>
      parseBackup({ format: 'japanese-lookup-tutor-backup', version: 1, events: [{ id: 'x' }] }),
    ).toThrow(/events\[0\]/);
    expect(() => parseBackup({ format: 'japanese-lookup-tutor-backup', version: 1, items: 'nope' })).toThrow(/array/);
  });
});
