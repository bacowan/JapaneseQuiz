/**
 * Runtime-agnostic kuromoji loader. kuromoji's own loaders use XHR (browser)
 * or `fs` (Node); MV3 service workers have neither, so callers supply a
 * function that returns the *decompressed* bytes of each dictionary file.
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore – CommonJS internals without type declarations
import DynamicDictionaries from 'kuromoji/src/dict/DynamicDictionaries.js';
// @ts-ignore – CommonJS internals without type declarations
import KuromojiTokenizer from 'kuromoji/src/Tokenizer.js';
import type { Token, Tokenizer } from './normalise';

export const KUROMOJI_DICT_FILES = [
  'base.dat.gz',
  'check.dat.gz',
  'tid.dat.gz',
  'tid_pos.dat.gz',
  'tid_map.dat.gz',
  'cc.dat.gz',
  'unk.dat.gz',
  'unk_pos.dat.gz',
  'unk_map.dat.gz',
  'unk_char.dat.gz',
  'unk_compat.dat.gz',
  'unk_invoke.dat.gz',
] as const;

export type DictFileReader = (name: (typeof KUROMOJI_DICT_FILES)[number]) => Promise<ArrayBuffer>;

interface RawTokenizer {
  tokenize(text: string): Token[];
}

/** Gunzip with the standard DecompressionStream (browsers, workers, Node ≥ 18). */
export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export async function loadKuromojiTokenizer(read: DictFileReader): Promise<Tokenizer> {
  const bufs = Object.fromEntries(
    await Promise.all(KUROMOJI_DICT_FILES.map(async (f) => [f, await read(f)] as const)),
  ) as Record<(typeof KUROMOJI_DICT_FILES)[number], ArrayBuffer>;
  const dic = new DynamicDictionaries();
  dic.loadTrie(new Int32Array(bufs['base.dat.gz']), new Int32Array(bufs['check.dat.gz']));
  dic.loadTokenInfoDictionaries(
    new Uint8Array(bufs['tid.dat.gz']),
    new Uint8Array(bufs['tid_pos.dat.gz']),
    new Uint8Array(bufs['tid_map.dat.gz']),
  );
  dic.loadConnectionCosts(new Int16Array(bufs['cc.dat.gz']));
  dic.loadUnknownDictionaries(
    new Uint8Array(bufs['unk.dat.gz']),
    new Uint8Array(bufs['unk_pos.dat.gz']),
    new Uint8Array(bufs['unk_map.dat.gz']),
    new Uint8Array(bufs['unk_char.dat.gz']),
    new Uint32Array(bufs['unk_compat.dat.gz']),
    new Uint8Array(bufs['unk_invoke.dat.gz']),
  );
  const t: RawTokenizer = new KuromojiTokenizer(dic);
  return { tokenize: (text) => t.tokenize(text) };
}
