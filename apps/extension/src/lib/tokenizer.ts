import { gunzip, loadKuromojiTokenizer, type Tokenizer } from '@jlt/core';

/**
 * kuromoji, loaded on-device from the dictionary files bundled in the
 * extension (dist/kuromoji/*.dat.gz). Loading takes a second or two and
 * ~100 MB of memory, so it is done lazily and cached per context.
 */
let pending: Promise<Tokenizer | null> | null = null;

const isGzip = (b: ArrayBuffer) => {
  const v = new Uint8Array(b, 0, 2);
  return v[0] === 0x1f && v[1] === 0x8b;
};

export function getTokenizer(): Promise<Tokenizer | null> {
  pending ??= loadKuromojiTokenizer(async (file) => {
    const res = await fetch(chrome.runtime.getURL(`kuromoji/${file}`));
    if (!res.ok) throw new Error(`Missing kuromoji/${file}`);
    const buf = await res.arrayBuffer();
    return isGzip(buf) ? gunzip(buf) : buf;
  }).catch((e) => {
    console.warn('kuromoji unavailable – terms are stored without lemmatisation', e);
    pending = null;
    return null;
  });
  return pending;
}
