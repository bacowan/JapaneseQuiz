import { ALL_SOURCES } from './sources/registry';

export interface Settings {
  /** Per-source checkbox (source id → enabled). Missing ids use the source default. */
  sources: Record<string, boolean>;
  /** "Other pages with Japanese in the title" (AI candidates). */
  japaneseTitlePages: boolean;
  /** Custom domains: allow → keep, block → discard (block always wins). */
  allowDomains: string[];
  blockDomains: string[];
  includeSyncedHistory: boolean;
  scanIntervalMinutes: number;
  /** How far back the very first scan looks. */
  initialScanDays: number;
  pauseLogging: boolean;
  aiFilterEnabled: boolean;
  /** AI verdicts at/above this confidence are applied automatically. */
  aiConfidenceThreshold: number;
  newCardsPerDay: number;
  sessionSize: number;
}

export function defaultSettings(): Settings {
  const sources: Record<string, boolean> = {};
  for (const s of ALL_SOURCES) sources[s.id] = s.defaultEnabled;
  return {
    sources,
    japaneseTitlePages: false,
    allowDomains: [],
    blockDomains: [],
    includeSyncedHistory: true,
    scanIntervalMinutes: 60,
    initialScanDays: 30,
    pauseLogging: false,
    aiFilterEnabled: false,
    aiConfidenceThreshold: 0.75,
    newCardsPerDay: 10,
    sessionSize: 5,
  };
}

/** Merge stored (possibly older / partial) settings over the defaults. */
export function resolveSettings(stored: Partial<Settings> | undefined | null): Settings {
  const d = defaultSettings();
  if (!stored) return d;
  return {
    ...d,
    ...stored,
    sources: { ...d.sources, ...(stored.sources ?? {}) },
    allowDomains: normaliseDomainList(stored.allowDomains ?? d.allowDomains),
    blockDomains: normaliseDomainList(stored.blockDomains ?? d.blockDomains),
  };
}

export function isSourceEnabled(settings: Settings, sourceId: string): boolean {
  const v = settings.sources[sourceId];
  if (v !== undefined) return v;
  return ALL_SOURCES.find((s) => s.id === sourceId)?.defaultEnabled ?? false;
}

/** Accepts "https://www.Example.com/path", "*.example.com", "example.com". */
export function normaliseDomain(raw: string): string {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '');
  d = d.split(/[/?#]/)[0] ?? '';
  d = d.replace(/:\d+$/, '').replace(/^www\./, '').replace(/\.$/, '');
  return d;
}

export function normaliseDomainList(list: string[]): string[] {
  return [...new Set(list.map(normaliseDomain).filter((d) => d.length > 0))];
}

/** host matches domain exactly or as a subdomain. */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return h === domain || h.endsWith('.' + domain);
}
