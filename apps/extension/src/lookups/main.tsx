import {
  deleteAllLookups,
  deleteEvents,
  deleteItem,
  editEvent,
  LOOKUP_TYPES,
  normaliseDomain,
  resolveReview,
  setSuppressed,
  sourceLabel,
  type Item,
  type LookupEvent,
  type LookupType,
  type ReviewEntry,
} from '@jlt/core';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getStore, loadSettings, saveSettings } from '../lib/db';
import { notifyDataChanged, send } from '../lib/messages';
import { getTokenizer } from '../lib/tokenizer';
import { fmtDate, fmtDateTime, Layout, LOOKUP_TYPE_LABELS, mount, STAGE_LABELS } from '../ui/common';

type Tab = 'lookups' | 'words' | 'review';
const PAGE = 200;

function TypeSelect({ value, onChange }: { value: LookupType; onChange: (t: LookupType) => void }) {
  return (
    <select value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value as LookupType)}>
      {LOOKUP_TYPES.map((t) => (
        <option value={t}>{LOOKUP_TYPE_LABELS[t]}</option>
      ))}
    </select>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// ------------------------------------------------------------- lookups tab

function EventRow({ e, onChanged }: { e: LookupEvent; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [term, setTerm] = useState(e.term);
  const [type, setType] = useState<LookupType>(e.lookupType);

  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    // kuromoji is only needed (and only loaded) when the term itself changed.
    const tokenizer = term.trim() !== e.term ? await getTokenizer() : null;
    await editEvent(getStore(), e.id, { term, lookupType: type }, tokenizer, Date.now());
    setSaving(false);
    setEditing(false);
    onChanged();
  };
  const remove = async () => {
    await deleteEvents(getStore(), [e.id], Date.now());
    onChanged();
  };

  return (
    <tr>
      <td class={`term ${e.termLang === 'ja' ? 'jp' : ''}`}>
        {editing ? (
          <input type="text" value={term} onInput={(x) => setTerm((x.target as HTMLInputElement).value)} size={12} />
        ) : (
          <>
            {e.term}
            {e.lemma !== e.term && <div class="small muted">→ {e.lemma}</div>}
          </>
        )}
      </td>
      <td>{editing ? <TypeSelect value={type} onChange={setType} /> : LOOKUP_TYPE_LABELS[e.lookupType]}</td>
      <td>
        <a href={e.url} target="_blank" rel="noreferrer" title={e.title || e.url}>
          {sourceLabel(e.source)}
        </a>
      </td>
      <td>{e.device === 'synced' ? 'Phone / synced' : 'This computer'}</td>
      <td class="small">{fmtDateTime(e.visitedAt)}</td>
      <td>
        <span class={`tag ${e.filterStage}`}>
          {STAGE_LABELS[e.filterStage]}
          {e.confidence !== undefined ? ` ${Math.round(e.confidence * 100)}%` : ''}
        </span>
      </td>
      <td>
        <div class="row">
          {editing ? (
            <>
              <button class="primary" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button onClick={() => setEditing(false)}>Cancel</button>
            </>
          ) : (
            <>
              <button onClick={() => setEditing(true)}>Edit</button>
              <button class="danger" onClick={remove} title="Delete this lookup">
                Delete
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

function LookupsTab({ events, onChanged }: { events: LookupEvent[]; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [source, setSource] = useState('');
  const [device, setDevice] = useState('');
  const [stage, setStage] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const sources = useMemo(() => [...new Set(events.map((e) => e.source))].sort(), [events]);
  const filtered = events.filter(
    (e) =>
      (!q || [e.term, e.lemma, e.title, e.url].some((s) => s.toLowerCase().includes(q.toLowerCase()))) &&
      (!type || e.lookupType === type) &&
      (!source || e.source === source) &&
      (!device || e.device === device) &&
      (!stage || e.filterStage === stage),
  );
  const val = (e: Event) => (e.target as HTMLInputElement).value;

  return (
    <>
      <div class="row" style={{ marginBottom: '0.75rem' }}>
        <input type="search" placeholder="Search term, title or URL" value={q} onInput={(e) => setQ(val(e))} />
        <select value={type} onChange={(e) => setType(val(e))}>
          <option value="">All types</option>
          {LOOKUP_TYPES.map((t) => (
            <option value={t}>{LOOKUP_TYPE_LABELS[t]}</option>
          ))}
        </select>
        <select value={source} onChange={(e) => setSource(val(e))}>
          <option value="">All sources</option>
          {sources.map((s) => (
            <option value={s}>{sourceLabel(s)}</option>
          ))}
        </select>
        <select value={device} onChange={(e) => setDevice(val(e))}>
          <option value="">All devices</option>
          <option value="desktop">This computer</option>
          <option value="synced">Phone / synced</option>
        </select>
        <select value={stage} onChange={(e) => setStage(val(e))}>
          <option value="">Any detection</option>
          <option value="rules">Rule</option>
          <option value="ai">On-device AI</option>
          <option value="user">You</option>
        </select>
        <span class="muted small">
          {filtered.length} of {events.length}
        </span>
      </div>
      {events.length === 0 ? (
        <p class="muted">
          Nothing recorded yet. Look something up (e.g. search <span class="jp">「承る 意味」</span> or open a Jisho page),
          then press <em>Scan now</em> in the toolbar popup.
        </p>
      ) : (
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Term</th>
                <th>Type</th>
                <th>Source</th>
                <th>Device</th>
                <th>Date</th>
                <th>Detected by</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, limit).map((e) => (
                <EventRow key={e.id + e.updatedAt} e={e} onChanged={onChanged} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > limit && (
        <p>
          <button onClick={() => setLimit(limit + PAGE)}>Show more</button>
        </p>
      )}
    </>
  );
}

// --------------------------------------------------------------- words tab

const STATE_LABELS = ['New', 'Learning', 'Review', 'Relearning'];

function WordsTab({ items, onChanged }: { items: Item[]; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const sorted = [...items]
    .filter((i) => !q || i.lemma.toLowerCase().includes(q.toLowerCase()) || i.surfaces.some((s) => s.includes(q)))
    .sort((a, b) => b.lookupCount - a.lookupCount || b.lastSeen - a.lastSeen);
  return (
    <>
      <div class="row" style={{ marginBottom: '0.75rem' }}>
        <input type="search" placeholder="Search words" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <span class="muted small">Each word groups every lookup of the same dictionary form and kind.</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Word</th>
              <th>Kind</th>
              <th>Lookups</th>
              <th>Last looked up</th>
              <th>Quiz</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, 500).map((i) => (
              <tr key={i.id}>
                <td class={`term ${i.termLang === 'ja' ? 'jp' : ''}`}>
                  {i.lemma}
                  {i.surfaces.some((s) => s !== i.lemma) && (
                    <div class="small muted">{i.surfaces.filter((s) => s !== i.lemma).join('、')}</div>
                  )}
                </td>
                <td>{i.family}</td>
                <td>{i.lookupCount}</td>
                <td class="small">{fmtDate(i.lastSeen)}</td>
                <td class="small">
                  {i.suppressed ? (
                    <span class="tag user">Known</span>
                  ) : (
                    <>
                      {STATE_LABELS[i.card.state]}
                      {i.card.state !== 0 && <div class="muted">due {fmtDate(i.card.due)}</div>}
                    </>
                  )}
                </td>
                <td>
                  <div class="row">
                    <button
                      onClick={async () => {
                        await setSuppressed(getStore(), i.id, !i.suppressed, Date.now());
                        onChanged();
                      }}
                    >
                      {i.suppressed ? 'Quiz me again' : 'I know this'}
                    </button>
                    <button
                      class="danger"
                      onClick={async () => {
                        if (!confirm(`Delete “${i.lemma}” and its ${i.lookupCount} lookup(s)?`)) return;
                        await deleteItem(getStore(), i.id);
                        onChanged();
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// -------------------------------------------------------------- review tab

function ReviewCard({ r, onChanged }: { r: ReviewEntry; onChanged: () => void }) {
  const [term, setTerm] = useState(r.suggestedTerm);
  const [type, setType] = useState<LookupType>(r.suggestedType);
  const [remember, setRemember] = useState(true);
  const [domainRule, setDomainRule] = useState(false);
  const domain = normaliseDomain(hostOf(r.url));
  const isSearch = r.sourceCategory === 'searchEngine';

  const decide = async (verdict: 'keep' | 'discard') => {
    await resolveReview(getStore(), r.id, { verdict, term, lookupType: type, remember }, await getTokenizer(), Date.now());
    if (domainRule && !isSearch) {
      const s = await loadSettings();
      const key = verdict === 'keep' ? 'allowDomains' : 'blockDomains';
      if (!s[key].includes(domain)) await saveSettings({ ...s, [key]: [...s[key], domain] });
      await send({ type: 'settings-changed' });
    }
    notifyDataChanged();
    onChanged();
  };

  return (
    <div class="card stack">
      <div class="row">
        <strong>{r.title || hostOf(r.url)}</strong>
        <span class="spacer" />
        <span class="tag ai">AI confidence {Math.round(r.confidence * 100)}%</span>
      </div>
      <div class="small muted">
        <a href={r.url} target="_blank" rel="noreferrer">
          {r.url.length > 90 ? r.url.slice(0, 90) + '…' : r.url}
        </a>{' '}
        · {fmtDateTime(r.visitedAt)} · {r.device === 'synced' ? 'phone / synced' : 'this computer'}
      </div>
      <div class="row">
        <label>
          Term{' '}
          <input class="jp" type="text" value={term} onInput={(e) => setTerm((e.target as HTMLInputElement).value)} />
        </label>
        <TypeSelect value={type} onChange={setType} />
        <span class="spacer" />
        <button class="primary" onClick={() => decide('keep')} disabled={!term.trim()}>
          Keep
        </button>
        <button onClick={() => decide('discard')}>Discard</button>
      </div>
      <div class="row small">
        <label class="check">
          <input type="checkbox" checked={remember} onChange={() => setRemember(!remember)} />
          <span>Remember for this {isSearch ? 'search' : 'page'}</span>
        </label>
        {!isSearch && (
          <label class="check">
            <input type="checkbox" checked={domainRule} onChange={() => setDomainRule(!domainRule)} />
            <span>
              Apply to every page on <strong>{domain}</strong> (adds it to your allow/block list)
            </span>
          </label>
        )}
      </div>
    </div>
  );
}

function ReviewTab({ reviews, onChanged }: { reviews: ReviewEntry[]; onChanged: () => void }) {
  if (reviews.length === 0) {
    return (
      <p class="muted">
        Nothing to review. When the optional on-device AI filter is unsure whether a page was a language lookup, it lands
        here for you to decide.
      </p>
    );
  }
  return (
    <div class="stack">
      <p class="muted small">
        The on-device AI wasn't sure about these. Nothing is added to your quiz until you press <em>Keep</em>.
      </p>
      {reviews.map((r) => (
        <ReviewCard key={r.id} r={r} onChanged={onChanged} />
      ))}
    </div>
  );
}

// -------------------------------------------------------------------- page

function Lookups() {
  const initial = (location.hash.slice(1) as Tab) || 'lookups';
  const [tab, setTab] = useState<Tab>(['lookups', 'words', 'review'].includes(initial) ? initial : 'lookups');
  const [events, setEvents] = useState<LookupEvent[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [reviews, setReviews] = useState<ReviewEntry[]>([]);

  const refresh = async () => {
    const store = getStore();
    const [e, i, r] = await Promise.all([store.listEvents(), store.listItems(), store.listReviews()]);
    setEvents(e);
    setItems(i);
    setReviews(r);
  };
  const changed = () => {
    notifyDataChanged();
    void refresh();
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    history.replaceState(null, '', `#${tab}`);
  }, [tab]);

  const deleteAll = async () => {
    if (!confirm('Delete ALL recorded lookups, words, quiz progress and pending reviews? Settings are kept. This cannot be undone.')) return;
    await deleteAllLookups(getStore());
    changed();
  };

  return (
    <Layout page="lookups.html">
      <div class="row">
        <h1>My lookups</h1>
        <span class="spacer" />
        <button class="danger" onClick={deleteAll} disabled={!events?.length && !items.length}>
          Delete all
        </button>
      </div>
      <p class="muted">
        Everything this extension has stored, and nothing else. It lives only in this Chrome profile on this computer. Raw
        browsing history is never stored – only the lookups below.
      </p>
      <div class="tabs">
        <button class={tab === 'lookups' ? 'active' : ''} onClick={() => setTab('lookups')}>
          Lookups {events ? `(${events.length})` : ''}
        </button>
        <button class={tab === 'words' ? 'active' : ''} onClick={() => setTab('words')}>
          Words ({items.length})
        </button>
        <button class={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}>
          Needs review {reviews.length > 0 && <span class="count">{reviews.length}</span>}
        </button>
      </div>
      {events === null ? (
        <p class="muted">Loading…</p>
      ) : tab === 'lookups' ? (
        <LookupsTab events={events} onChanged={changed} />
      ) : tab === 'words' ? (
        <WordsTab items={items} onChanged={changed} />
      ) : (
        <ReviewTab reviews={reviews} onChanged={changed} />
      )}
    </Layout>
  );
}

mount(<Lookups />);
