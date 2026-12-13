import { DexieStore, LookupDatabase } from '@jlt/core/dexie';
import { META, resolveSettings, type Settings } from '@jlt/core';

/**
 * One IndexedDB database per Chrome profile, shared by the service worker and
 * every extension page (same origin). It is local to this computer and is not
 * synced by Chrome Sync.
 */
let store: DexieStore | null = null;
export function getStore(): DexieStore {
  return (store ??= new DexieStore(new LookupDatabase()));
}

export async function loadSettings(): Promise<Settings> {
  return resolveSettings(await getStore().getMeta<Partial<Settings>>(META.settings));
}

export async function saveSettings(settings: Settings): Promise<void> {
  await getStore().setMeta(META.settings, settings);
}
