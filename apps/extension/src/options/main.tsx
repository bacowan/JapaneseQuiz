import {
  ALL_SOURCES,
  CATEGORY_LABELS,
  exportBackup,
  importBackup,
  isSourceEnabled,
  META,
  normaliseDomainList,
  parseBackup,
  type ClassifierAvailability,
  type Settings,
  type SourceCategory,
} from '@jlt/core';
import { useEffect, useState } from 'preact/hooks';
import { downloadModel, promptApiAvailability } from '../lib/ai';
import { getStore, loadSettings, saveSettings } from '../lib/db';
import { notifyDataChanged, send, type Status } from '../lib/messages';
import { fmtDateTime, Layout, mount, relativeTime } from '../ui/common';

const CATEGORY_NOTES: Partial<Record<SourceCategory, string>> = {
  searchEngine:
    'Searches like “承る 意味”, “承る 読み方” or “how to say thank you in japanese” are logged directly. Bare Japanese searches (“承る”, “渋谷 ラーメン”) are only analysed when the on-device AI filter is on – otherwise they are ignored.',
  translation: 'Off by default. Short texts (up to 40 characters) from the URL are logged.',
};

const AI_STATUS_TEXT: Record<ClassifierAvailability, string> = {
  available: 'Available – Gemini Nano is ready on this device.',
  downloadable: 'Downloadable – the model must be downloaded once (about 2 GB+, done by Chrome).',
  downloading: 'Downloading…',
  unavailable: 'Unavailable in this browser or on this hardware. Stage 1 rules keep working without it.',
};

function Section({ title, children }: { title: string; children: preact.ComponentChildren }) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Options() {
  const [s, setS] = useState<Settings | null>(null);
  const [allowText, setAllowText] = useState('');
  const [blockText, setBlockText] = useState('');
  const [saved, setSaved] = useState(false);
  const [ai, setAi] = useState<ClassifierAvailability | 'checking'>('checking');
  const [progress, setProgress] = useState<number | null>(null);
  const [lastExport, setLastExport] = useState<number | undefined>();
  const [status, setStatus] = useState<Status | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const refreshStatus = async () => setStatus(await send<Status>({ type: 'get-status' }).catch(() => null));

  useEffect(() => {
    void (async () => {
      const loaded = await loadSettings();
      setS(loaded);
      setAllowText(loaded.allowDomains.join('\n'));
      setBlockText(loaded.blockDomains.join('\n'));
      setLastExport(await getStore().getMeta<number>(META.lastExport));
      setAi(await promptApiAvailability());
      await refreshStatus();
    })();
  }, []);

  if (!s) {
    return (
      <Layout page="options.html">
        <p class="muted">Loading…</p>
      </Layout>
    );
  }

  const update = async (patch: Partial<Settings>) => {
    const next = { ...s, ...patch };
    setS(next);
    await saveSettings(next);
    await send({ type: 'settings-changed' }).catch(() => undefined);
    setSaved(true);
    setTimeout(() => setSaved(false), 1200);
  };

  const toggleSource = (id: string) => update({ sources: { ...s.sources, [id]: !isSourceEnabled(s, id) } });
  const saveDomains = () =>
    update({
      allowDomains: normaliseDomainList(allowText.split(/[\n,]/)),
      blockDomains: normaliseDomainList(blockText.split(/[\n,]/)),
    });

  const categories = [...new Set(ALL_SOURCES.map((x) => x.category))];

  const doExport = async () => {
    const now = Date.now();
    const backup = await exportBackup(getStore(), now);
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `japanese-lookup-tutor-${new Date(now).toISOString().slice(0, 10)}.json`;
    a.click();
    await getStore().setMeta(META.lastExport, now);
    setLastExport(now);
  };

  const doImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const backup = parseBackup(JSON.parse(await file.text()));
      const importSettings = confirm('Also replace your current settings with the ones in this backup?');
      const r = await importBackup(getStore(), backup, { importSettings });
      setMsg(`Imported ${r.events} lookups, ${r.items} words, ${r.reviewLog} quiz reviews.`);
      if (importSettings) {
        const fresh = await loadSettings();
        setS(fresh);
        setAllowText(fresh.allowDomains.join('\n'));
        setBlockText(fresh.blockDomains.join('\n'));
        await send({ type: 'settings-changed' });
      }
      notifyDataChanged();
    } catch (e) {
      setMsg(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const wipe = async () => {
    if (!confirm('Wipe ALL data – lookups, words, quiz progress, reviews and settings? This cannot be undone. Export a backup first if unsure.')) return;
    const store = getStore();
    await store.clearAll();
    // Start fresh from now: history visited before the wipe is not re-imported.
    await store.setMeta(META.lastScan, Date.now());
    await send({ type: 'settings-changed' });
    location.reload();
  };

  const download = async () => {
    setProgress(0);
    try {
      await downloadModel((f) => setProgress(f));
      setAi(await promptApiAvailability());
    } catch (e) {
      setMsg(`Model download failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setProgress(null);
    }
  };

  const runAiNow = async () => {
    setMsg('Running the on-device AI filter…');
    const r = await send<{ classified: number; added: number; reviews: number; status: string; error?: string }>({
      type: 'process-ai-queue',
    });
    setMsg(`AI filter: ${r.status}${r.error ? ` (${r.error})` : ''} – ${r.classified} judged, ${r.added} logged, ${r.reviews} need review.`);
    await refreshStatus();
  };

  return (
    <Layout page="options.html">
      <div class="row">
        <h1>Options</h1>
        <span class="spacer" />
        {saved && <span class="small" style={{ color: 'var(--ok)' }}>Saved ✓</span>}
      </div>
      {msg && <p class="notice info">{msg}</p>}
      {!lastExport && (
        <p class="notice">
          Your data lives only in this Chrome profile on this computer and is not synced or backed up by Chrome. Uninstalling the
          extension deletes it. <strong>Last exported: never</strong> – <button class="link" onClick={doExport}>export a backup</button>.
        </p>
      )}

      <Section title="What counts as a lookup">
        <p class="muted small">
          Each history entry is either logged, passed to the optional on-device AI filter, or discarded immediately. Discarded
          entries are never stored.
        </p>
        {categories.map((cat) => (
          <fieldset>
            <legend>{CATEGORY_LABELS[cat]}</legend>
            {CATEGORY_NOTES[cat] && <p class="small muted">{CATEGORY_NOTES[cat]}</p>}
            {ALL_SOURCES.filter((x) => x.category === cat).map((src) => (
              <label class="check">
                <input type="checkbox" checked={isSourceEnabled(s, src.id)} onChange={() => toggleSource(src.id)} />
                <span>{src.label}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <fieldset>
          <legend>{CATEGORY_LABELS.japaneseTitle}</legend>
          <label class="check">
            <input type="checkbox" checked={s.japaneseTitlePages} onChange={() => update({ japaneseTitlePages: !s.japaneseTitlePages })} />
            <span>
              Consider any other page with Japanese in its title
              <div class="small muted">
                Only analysed when the on-device AI filter is on (you live in Japan, so most such pages are not lookups).
              </div>
            </span>
          </label>
        </fieldset>
        <fieldset>
          <legend>{CATEGORY_LABELS.custom}</legend>
          <div class="row" style={{ alignItems: 'flex-start' }}>
            <label style={{ flex: 1 }}>
              <strong>Always log</strong> pages from (one domain per line)
              <textarea value={allowText} onInput={(e) => setAllowText((e.target as HTMLTextAreaElement).value)} placeholder="mydictionary.example" />
            </label>
            <label style={{ flex: 1 }}>
              <strong>Never log</strong> pages from (always wins)
              <textarea value={blockText} onInput={(e) => setBlockText((e.target as HTMLTextAreaElement).value)} placeholder="work-intranet.example" />
            </label>
          </div>
          <button onClick={saveDomains}>Save domain lists</button>
        </fieldset>
      </Section>

      <Section title="History scanning">
        <label class="check">
          <input type="checkbox" checked={s.includeSyncedHistory} onChange={() => update({ includeSyncedHistory: !s.includeSyncedHistory })} />
          <span>
            Include history synced from my other devices (e.g. phone, via Chrome Sync)
            <div class="small muted">Requires Chrome Sync with history enabled on both devices.</div>
          </span>
        </label>
        <div class="row">
          <label>
            Scan every{' '}
            <select value={s.scanIntervalMinutes} onChange={(e) => update({ scanIntervalMinutes: Number((e.target as HTMLSelectElement).value) })}>
              {[15, 30, 60, 180, 360, 720, 1440].map((m) => (
                <option value={m}>{m < 60 ? `${m} minutes` : m === 60 ? 'hour' : `${m / 60} hours`}</option>
              ))}
            </select>
          </label>
          <label>
            First scan looks back{' '}
            <select value={s.initialScanDays} onChange={(e) => update({ initialScanDays: Number((e.target as HTMLSelectElement).value) })}>
              {[1, 7, 30, 90].map((d) => (
                <option value={d}>{d} day{d === 1 ? '' : 's'}</option>
              ))}
            </select>
          </label>
        </div>
        <label class="check">
          <input
            type="checkbox"
            checked={s.pauseLogging}
            onChange={async () => {
              await send({ type: 'set-paused', paused: !s.pauseLogging });
              setS(await loadSettings());
            }}
          />
          <span>
            Pause logging<div class="small muted">History visited while paused is never logged.</div>
          </span>
        </label>
        <p class="small muted">
          {status?.lastScan ? `Last scan: ${fmtDateTime(status.lastScan)} (${relativeTime(status.lastScan)})` : 'Not scanned yet.'}
          {status?.lastSummary?.error ? ` Last error: ${status.lastSummary.error}` : ''}
          {status?.lastSummary && !status.lastSummary.tokenizer ? ' (kuromoji failed to load – terms stored without lemmatisation)' : ''}
        </p>
      </Section>

      <Section title="On-device AI filter (optional)">
        <p class="small muted">
          Uses Chrome's built-in Gemini Nano through the Prompt API. It runs entirely on this computer, only on entries Stage 1
          marked as candidates (bare Japanese searches and, if enabled, Japanese-titled pages), only while you are idle, and
          caches each verdict so nothing is judged twice. Nothing is sent anywhere.
        </p>
        <p>
          Status: <strong>{ai === 'checking' ? 'checking…' : AI_STATUS_TEXT[ai]}</strong>
        </p>
        {(ai === 'downloadable' || ai === 'downloading') && (
          <p>
            <button onClick={download} disabled={progress !== null}>
              {progress !== null ? `Downloading… ${Math.round(progress * 100)}%` : 'Download model'}
            </button>
          </p>
        )}
        {ai !== 'checking' && ai !== 'unavailable' ? (
          <>
            <label class="check">
              <input type="checkbox" checked={s.aiFilterEnabled} onChange={() => update({ aiFilterEnabled: !s.aiFilterEnabled })} />
              <span>Use the on-device AI filter</span>
            </label>
            <label>
              Auto-accept verdicts at or above{' '}
              <input
                type="number"
                min={50}
                max={100}
                step={5}
                value={Math.round(s.aiConfidenceThreshold * 100)}
                onChange={(e) => update({ aiConfidenceThreshold: Number((e.target as HTMLInputElement).value) / 100 })}
              />
              % confidence (lower-confidence ones go to <a href="lookups.html#review">Needs review</a>)
            </label>
            {s.aiFilterEnabled && (
              <p class="small">
                Waiting to be judged: {status?.aiQueue ?? 0}{' '}
                <button class="link" onClick={runAiNow} disabled={!status?.aiQueue}>
                  run now
                </button>
                {status?.lastAi && ` · last run ${relativeTime(status.lastAi.at)}: ${status.lastAi.status}`}
              </p>
            )}
          </>
        ) : (
          ai === 'unavailable' && (
            <p class="small muted">
              To try it: Chrome 138+, then see the README (chrome://flags → “Prompt API for Gemini Nano”, and
              chrome://on-device-internals).
            </p>
          )
        )}
      </Section>

      <Section title="Quiz">
        <div class="row">
          <label>
            New words per day{' '}
            <input type="number" min={0} max={100} value={s.newCardsPerDay} onChange={(e) => update({ newCardsPerDay: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <label>
            Cards per session{' '}
            <input type="number" min={1} max={50} value={s.sessionSize} onChange={(e) => update({ sessionSize: Number((e.target as HTMLInputElement).value) })} />
          </label>
        </div>
      </Section>

      <Section title="Backup">
        <p class="small muted">
          Your data is stored only in this Chrome profile and is <strong>not</strong> synced to your Google account. Export a
          JSON backup now and then; importing merges it with what is already here.
        </p>
        <p>Last exported: {lastExport ? fmtDateTime(lastExport) : <strong>never</strong>}</p>
        <div class="row">
          <button class="primary" onClick={doExport}>
            Export JSON
          </button>
          <label class="btn">
            Import JSON
            <input type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={(e) => doImport((e.target as HTMLInputElement).files?.[0])} />
          </label>
        </div>
      </Section>

      <Section title="Danger zone">
        <button class="danger" onClick={wipe}>
          Wipe all data
        </button>{' '}
        <span class="small muted">Deletes everything this extension has stored, including settings.</span>
      </Section>
    </Layout>
  );
}

mount(<Options />);
