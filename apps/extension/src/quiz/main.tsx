import {
  buildCard,
  checkReading,
  formatInterval,
  getStats,
  GRADE_LABELS,
  gradeItem,
  pickSession,
  previewIntervals,
  setSuppressed,
  type Dictionary,
  type Grade4,
  type Item,
  type QuizCard,
} from '@jlt/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as wanakana from 'wanakana';
import { getStore, loadSettings } from '../lib/db';
import { getDictionary } from '../lib/dictionary';
import { notifyDataChanged } from '../lib/messages';
import { Layout, mount } from '../ui/common';

interface SessionCard {
  item: Item;
  card: QuizCard;
}

async function loadSession(dict: Dictionary | null): Promise<{ cards: SessionCard[]; dueTotal: number }> {
  const store = getStore();
  const settings = await loadSettings();
  const stats = await getStats(store, settings, Date.now());
  const items = pickSession(stats, settings.sessionSize);
  const cards: SessionCard[] = [];
  for (const item of items) {
    const events = await store.eventsForItem(item.id);
    const latest = events.sort((a, b) => b.visitedAt - a.visitedAt)[0];
    cards.push({ item, card: buildCard(item, latest, dict) });
  }
  return { cards, dueTotal: stats.total };
}

const GRADE_CLASS: Record<Grade4, string> = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };

function Answer({ card }: { card: QuizCard }) {
  const a = card.answer;
  return (
    <div class="answer">
      {card.kind === 'cloze' && (
        <p>
          Answer: <strong class="jp">{a.term}</strong>
        </p>
      )}
      {a.readings.length > 0 && card.kind !== 'production' && <div class="reading jp">{a.readings.join('、')}</div>}
      {a.kanji && (
        <div>
          <div>
            <strong>{a.kanji.meanings.join(', ')}</strong>
          </div>
          <div class="small muted">
            On: <span class="jp">{a.kanji.on.join('、') || '–'}</span> · Kun:{' '}
            <span class="jp">{a.kanji.kun.join('、') || '–'}</span>
          </div>
        </div>
      )}
      {a.entries.slice(0, 3).map((e) => (
        <div class="stack">
          {card.kind === 'production' && (
            <div class="reading jp">
              {e.kanji[0] ?? e.kana[0]} {e.kanji.length > 0 && <span class="muted">({e.kana[0]})</span>}
            </div>
          )}
          {card.kind !== 'production' && (e.kanji.length > 1 || (e.kanji.length === 1 && e.kanji[0] !== a.term)) && (
            <div class="small muted jp">{[...e.kanji, ...e.kana].join('・')}</div>
          )}
          <ol class="senses">
            {e.senses.slice(0, 4).map((s) => (
              <li>{s.join('; ')}</li>
            ))}
          </ol>
        </div>
      ))}
      {a.entries.length === 0 && !a.kanji && (
        <p class="muted">{a.note ?? 'No entry in the bundled dictionary – open the page you looked it up on.'}</p>
      )}
      {a.note && a.entries.length > 0 && <p class="small muted">{a.note}</p>}
    </div>
  );
}

function CardView({ sc, onGrade, onSuppress }: { sc: SessionCard; onGrade: (g: Grade4) => void; onSuppress: () => void }) {
  const { card, item } = sc;
  const [revealed, setRevealed] = useState(false);
  const [input, setInput] = useState('');
  const [correct, setCorrect] = useState<boolean | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const intervals = previewIntervals(item.card, Date.now());
  const suggested: Grade4 | null = correct === null ? null : correct ? 3 : 1;

  useEffect(() => {
    if (card.kind === 'reading' && inputRef.current) {
      wanakana.bind(inputRef.current, { IMEMode: 'toHiragana' });
      inputRef.current.focus();
      const el = inputRef.current;
      return () => wanakana.unbind(el);
    }
    return undefined;
  }, [card]);

  const reveal = () => {
    if (card.kind === 'reading') setCorrect(checkReading(inputRef.current?.value ?? input, card.acceptedReadings ?? []));
    setRevealed(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && !revealed) {
        if (e.key === 'Enter') reveal();
        return;
      }
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        reveal();
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
        onGrade(Number(e.key) as Grade4);
      } else if (revealed && e.key === 'Enter' && suggested) {
        onGrade(suggested);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const sentence = card.kind === 'cloze';
  return (
    <div class="card">
      <div class="front">
        <div class="small muted">
          {
            {
              meaning: 'What does this mean?',
              reading: 'How is this read?',
              cloze: 'Fill in the blank',
              production: 'Say it in Japanese',
              kanji: 'Kanji',
              grammar: 'Grammar point',
            }[card.kind]
          }
        </div>
        <div class={`prompt ${card.kind === 'production' ? '' : 'jp'} ${sentence ? 'sentence' : ''}`} lang={card.kind === 'production' ? 'en' : 'ja'}>
          {card.prompt}
        </div>
        {card.hint && <div class="hint">{card.hint}</div>}
        {card.kind === 'reading' && (
          <p>
            <input
              ref={inputRef}
              class="reading-input jp"
              type="text"
              lang="ja"
              autocomplete="off"
              placeholder="よみかた"
              disabled={revealed}
              onInput={(e) => setInput((e.target as HTMLInputElement).value)}
            />
          </p>
        )}
        {revealed && correct !== null && (
          <p class={`result ${correct ? 'ok' : 'bad'}`}>{correct ? '✓ Correct' : `✗ Not quite – you typed “${input || '…'}”`}</p>
        )}
        {revealed && <Answer card={card} />}
        {!revealed && (
          <button class="primary" onClick={reveal}>
            {card.kind === 'reading' ? 'Check' : 'Show answer'} <kbd>Space</kbd>
          </button>
        )}
      </div>
      {revealed && (
        <div class="grades">
          {([1, 2, 3, 4] as const).map((g) => (
            <button class={GRADE_CLASS[g] + (suggested === g ? ' primary' : '')} onClick={() => onGrade(g)}>
              <span>
                {GRADE_LABELS[g]} <kbd>{g}</kbd>
              </span>
              <span class="ivl">{formatInterval(intervals[g])}</span>
            </button>
          ))}
        </div>
      )}
      <div class="provenance">
        {card.provenance}
        {card.sourceUrl && (
          <>
            {' · '}
            <a href={card.sourceUrl} target="_blank" rel="noreferrer">
              open
            </a>
          </>
        )}
      </div>
      <div class="row" style={{ justifyContent: 'center', marginTop: '0.75rem' }}>
        <button class="link small" onClick={onSuppress}>
          I know this — stop quizzing me
        </button>
      </div>
    </div>
  );
}

function Quiz() {
  const [dict, setDict] = useState<Dictionary | null | undefined>(undefined);
  const [cards, setCards] = useState<SessionCard[] | null>(null);
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState({ graded: 0, again: 0, suppressed: 0 });
  const [remaining, setRemaining] = useState(0);

  const start = async (d: Dictionary | null) => {
    const s = await loadSession(d);
    setCards(s.cards);
    setIndex(0);
    setDone({ graded: 0, again: 0, suppressed: 0 });
  };

  useEffect(() => {
    void getDictionary().then((d) => {
      setDict(d);
      void start(d);
    });
  }, []);

  const advance = async () => {
    if (cards && index + 1 >= cards.length) {
      const stats = await getStats(getStore(), await loadSettings(), Date.now());
      setRemaining(stats.total);
      notifyDataChanged();
    }
    setIndex((i) => i + 1);
  };

  const grade = async (g: Grade4) => {
    const sc = cards![index]!;
    await gradeItem(getStore(), sc.item.id, g, Date.now(), sc.card.kind);
    setDone((d) => ({ ...d, graded: d.graded + 1, again: d.again + (g === 1 ? 1 : 0) }));
    await advance();
  };

  const suppress = async () => {
    const sc = cards![index]!;
    await setSuppressed(getStore(), sc.item.id, true, Date.now());
    setDone((d) => ({ ...d, suppressed: d.suppressed + 1 }));
    await advance();
  };

  if (cards === null || dict === undefined) {
    return (
      <Layout page="quiz.html">
        <p class="muted">Loading…</p>
      </Layout>
    );
  }

  const current = cards[index];
  return (
    <Layout page="quiz.html">
      <div class="quiz">
        {dict && dict.label === 'sample' && (
          <p class="notice small">
            Using the small built-in sample dictionary. Run <code>pnpm build:dict</code> and rebuild to bundle JMdict.
          </p>
        )}
        {cards.length === 0 ? (
          <div class="card">
            <h1>Nothing due right now 🎉</h1>
            <p class="muted">
              New words appear here as you look things up. Check <a href="lookups.html">My lookups</a> to see what has been
              recorded.
            </p>
          </div>
        ) : current ? (
          <>
            <div class="progress">
              <div style={{ width: `${(index / cards.length) * 100}%` }} />
            </div>
            <CardView key={current.item.id} sc={current} onGrade={grade} onSuppress={suppress} />
            <p class="small muted" style={{ textAlign: 'center' }}>
              Card {index + 1} of {cards.length}
            </p>
          </>
        ) : (
          <div class="card">
            <h1>Session complete</h1>
            <p>
              {done.graded} reviewed{done.again ? `, ${done.again} to see again soon` : ''}
              {done.suppressed ? `, ${done.suppressed} marked as known` : ''}.
            </p>
            {remaining > 0 ? (
              <button class="primary" onClick={() => start(dict)}>
                Another round ({remaining} due)
              </button>
            ) : (
              <p class="muted">That's everything due today.</p>
            )}
          </div>
        )}
      </div>
    </Layout>
  );
}

mount(<Quiz />);
