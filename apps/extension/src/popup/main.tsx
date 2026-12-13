import { getStats, type Stats } from '@jlt/core';
import { useEffect, useState } from 'preact/hooks';
import { getStore, loadSettings } from '../lib/db';
import { send, type ScanSummary, type Status } from '../lib/messages';
import { mount, openPage, relativeTime } from '../ui/common';

function Popup() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    const settings = await loadSettings();
    setPaused(settings.pauseLogging);
    setStats(await getStats(getStore(), settings, Date.now()));
    setStatus(await send<Status>({ type: 'get-status' }).catch(() => null));
  };
  useEffect(() => {
    void refresh();
  }, []);

  const scanNow = async () => {
    setBusy('scan');
    setMessage(null);
    try {
      const r = await send<{ scan: ScanSummary; ai: { added: number; reviews: number; status: string } }>({ type: 'scan-now' });
      const s = r.scan;
      if (s.skipped === 'paused') setMessage('Logging is paused.');
      else if (s.error) setMessage(`Scan failed: ${s.error}`);
      else {
        const parts = [`${s.added} new lookup${s.added === 1 ? '' : 's'}`];
        if (r.ai?.added) parts.push(`${r.ai.added} via AI filter`);
        if (r.ai?.reviews) parts.push(`${r.ai.reviews} to review`);
        setMessage(`Scan complete: ${parts.join(', ')}.`);
      }
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const togglePause = async () => {
    setBusy('pause');
    await send({ type: 'set-paused', paused: !paused });
    setBusy(null);
    await refresh();
  };

  return (
    <div class="popup">
      <div class="row">
        <img src="icons/icon32.png" width={20} height={20} alt="" />
        <strong>Japanese Lookup Tutor</strong>
      </div>
      <div class="stats">
        <div class="stat">
          <div class="label">Due today</div>
          <div class="due">{stats?.total ?? '–'}</div>
        </div>
        <div class="stat">
          <div class="label">Streak</div>
          <div class="due">
            {stats?.streak ?? '–'}
            <span class="small muted"> day{stats?.streak === 1 ? '' : 's'}</span>
          </div>
        </div>
      </div>
      {stats && stats.needsReview > 0 && (
        <p class="notice small">
          {stats.needsReview} lookup{stats.needsReview === 1 ? '' : 's'} need your review.{' '}
          <button class="link" onClick={() => openPage('lookups.html#review')}>
            Review now
          </button>
        </p>
      )}
      {paused && <p class="notice small">Logging is paused – new lookups are not recorded.</p>}
      <div class="actions">
        <button class="primary" disabled={!stats?.total} onClick={() => openPage('quiz.html')}>
          {stats?.total ? `Start quiz (${Math.min(stats.total, 5)} cards)` : 'Nothing due – well done!'}
        </button>
        <button onClick={scanNow} disabled={busy !== null || paused}>
          {busy === 'scan' ? 'Scanning…' : 'Scan now'}
        </button>
        <label class="check">
          <input type="checkbox" checked={paused} disabled={busy !== null} onChange={togglePause} />
          <span>Pause logging</span>
        </label>
      </div>
      {message && <p class="small">{message}</p>}
      <p class="small muted">
        {status?.lastScan ? `Last scan ${relativeTime(status.lastScan)}` : 'Not scanned yet'}
        {stats ? ` · ${stats.itemCount} words tracked` : ''}
      </p>
      <footer>
        <button class="link" onClick={() => openPage('lookups.html')}>
          My lookups
        </button>
        <button class="link" onClick={() => chrome.runtime.openOptionsPage()}>
          Options
        </button>
        <button class="link" onClick={() => openPage('about.html')}>
          Privacy
        </button>
      </footer>
    </div>
  );
}

mount(<Popup />);
