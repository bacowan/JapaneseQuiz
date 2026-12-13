/**
 * Builds the bundled dictionary (apps/extension/public/dict/jmdict.json) from
 * jmdict-simplified's "jmdict-eng-common" + "kanjidic2-en" release files.
 *
 *   pnpm build:dict                     # download the latest release from GitHub
 *   pnpm build:dict --if-missing        # skip when the file already exists
 *   pnpm build:dict --jmdict f.json[.tgz] --kanjidic k.json[.tgz]   # use local files
 *
 * This is a developer build step: it runs on your machine at build time.
 * The extension itself never makes network requests.
 *
 * TODO(v2): ship the full JMdict (not only common words), e.g. as a
 * lazily-loaded IndexedDB import, once size/perf has been measured.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildCompactDictionary, type JmdictSimplified, type KanjidicSimplified } from '../packages/core/src/index';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(root, 'apps/extension/public/dict/jmdict.json');
const cacheDir = path.join(root, 'scripts/.cache');
const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/** Extract the first .json file from a (gzipped) tar archive. */
function jsonFromTar(buf: Buffer): string {
  const tar = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf;
  let off = 0;
  while (off + 512 <= tar.length) {
    const name = tar.subarray(off, off + 100).toString('utf8').replace(/\0.*$/s, '');
    if (!name) break;
    const size = parseInt(tar.subarray(off + 124, off + 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
    const start = off + 512;
    if (name.endsWith('.json')) return tar.subarray(start, start + size).toString('utf8');
    off = start + Math.ceil(size / 512) * 512;
  }
  throw new Error('No .json file found in archive');
}

function readLocal(file: string): unknown {
  const buf = readFileSync(file);
  const text = /\.(tgz|tar\.gz|tar)$/.test(file) ? jsonFromTar(buf) : buf.toString('utf8');
  return JSON.parse(text);
}

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': 'japanese-lookup-tutor-build' } });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fromLatestRelease(): Promise<{ jmdict: unknown; kanjidic: unknown; label: string }> {
  const rel = (await (
    await fetch('https://api.github.com/repos/scriptin/jmdict-simplified/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'japanese-lookup-tutor-build' },
    })
  ).json()) as { tag_name: string; assets: Array<{ name: string; browser_download_url: string }> };
  if (!rel?.assets) throw new Error('Could not read the jmdict-simplified release list from GitHub');
  const find = (re: RegExp) => {
    const a = rel.assets.find((x) => re.test(x.name));
    if (!a) throw new Error(`Release ${rel.tag_name} has no asset matching ${re}`);
    return a;
  };
  const jm = find(/^jmdict-eng-common-.*\.json\.tgz$/);
  const kd = find(/^kanjidic2-en-.*\.json\.tgz$/);
  mkdirSync(cacheDir, { recursive: true });
  const get = async (a: { name: string; browser_download_url: string }) => {
    const cached = path.join(cacheDir, a.name);
    if (existsSync(cached)) return readFileSync(cached);
    console.log(`Downloading ${a.name} …`);
    const b = await download(a.browser_download_url);
    writeFileSync(cached, b);
    return b;
  };
  return {
    jmdict: JSON.parse(jsonFromTar(await get(jm))),
    kanjidic: JSON.parse(jsonFromTar(await get(kd))),
    label: jm.name.replace(/\.json\.tgz$/, ''),
  };
}

async function main() {
  if (args.includes('--if-missing') && existsSync(outFile)) {
    console.log(`Dictionary present: ${path.relative(root, outFile)}`);
    return;
  }
  let src: { jmdict: unknown; kanjidic: unknown; label: string };
  const jmPath = arg('--jmdict');
  if (jmPath) {
    const kdPath = arg('--kanjidic');
    src = { jmdict: readLocal(jmPath), kanjidic: kdPath ? readLocal(kdPath) : null, label: path.basename(jmPath).replace(/\.json.*$/, '') };
  } else {
    try {
      src = await fromLatestRelease();
    } catch (e) {
      const msg = `Could not download JMdict (${(e as Error).message}). The extension will use its small built-in sample dictionary.`;
      if (args.includes('--if-missing')) {
        console.warn(`⚠ ${msg}`);
        return;
      }
      throw new Error(msg);
    }
  }
  const dict = buildCompactDictionary(src.jmdict as JmdictSimplified, src.kanjidic as KanjidicSimplified | null, src.label);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(dict));
  const kb = Math.round(readFileSync(outFile).length / 1024);
  console.log(`Wrote ${path.relative(root, outFile)}: ${dict.words.length} words, ${dict.kanji?.length ?? 0} kanji, ${kb} KiB`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
