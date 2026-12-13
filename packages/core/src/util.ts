/** Small runtime-agnostic utilities (Web Crypto is available in browsers, workers and Node ≥ 19). */

export function uuid(): string {
  return globalThis.crypto.randomUUID();
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Query parameters that never change what was looked up. */
const TRACKING_PARAMS = new Set([
  'ei', 'ved', 'sxsrf', 'oq', 'gs_lcrp', 'gs_lp', 'sourceid', 'ie', 'oe', 'sca_esv', 'sca_upv', 'rlz', 'uact',
  'bih', 'biw', 'dpr', 'iflsig', 'aqs', 'client', 'sclient', 'form', 'sp', 'pq', 'sc', 'qs', 'cvid', 'ghc',
  'fr', 'fr2', 'x', 'ts', 'aq', 'ai', 'ia', 't', 'source', 'method', 'mkt', 'ref', 'fbclid', 'gclid', 'mc_cid',
  'mc_eid', 'si', 'spell', 'sa', 'start', 'hl', 'gl', 'num', 'safe', 'tbs', 'udm', 'tbm', 'op',
]);

/**
 * Normalise a URL so that equivalent visits share one decision-cache entry:
 * lower-case host without www., no fragment (except translator fragments that
 * carry the query), tracking params dropped, remaining params sorted, and
 * whitespace in values collapsed.
 */
export function normaliseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw.trim();
  }
  const hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.has(k.toLowerCase()) && !k.toLowerCase().startsWith('utm_'))
    .map(([k, v]) => [k, v.normalize('NFKC').replace(/\s+/g, ' ').trim()] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const keepHash = /deepl\.com$|translate\.google\./.test(hostname) ? u.hash : '';
  const path = u.pathname.replace(/\/+$/, '') || '/';
  return `${u.protocol}//${hostname}${path}${qs ? '?' + qs : ''}${keepHash}`;
}

export const DAY_MS = 86_400_000;

/** Local-midnight start of the day containing `t`. */
export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
