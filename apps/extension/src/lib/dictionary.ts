import { Dictionary, type CompactDictionary } from '@jlt/core';

/**
 * The bundled dictionary: dict/jmdict.json (built by `pnpm build:dict` from
 * jmdict-simplified's common-words file) or, if that was not built, the tiny
 * dict/sample.json so the quiz still works.
 */
let pending: Promise<Dictionary | null> | null = null;

async function load(path: string): Promise<CompactDictionary | null> {
  try {
    const res = await fetch(chrome.runtime.getURL(path));
    return res.ok ? ((await res.json()) as CompactDictionary) : null;
  } catch {
    return null;
  }
}

export function getDictionary(): Promise<Dictionary | null> {
  pending ??= (async () => {
    const data = (await load('dict/jmdict.json')) ?? (await load('dict/sample.json'));
    return data ? new Dictionary(data) : null;
  })();
  return pending;
}
