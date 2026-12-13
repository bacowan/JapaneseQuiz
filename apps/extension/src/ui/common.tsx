import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import './styles.css';

export function mount(node: ComponentChildren): void {
  render(node, document.getElementById('app')!);
}

const PAGES = [
  ['quiz.html', 'Quiz'],
  ['lookups.html', 'My lookups'],
  ['options.html', 'Options'],
  ['about.html', 'About & privacy'],
] as const;

export function Layout({ page, children }: { page: string; children: ComponentChildren }) {
  return (
    <>
      <header class="topbar">
        <span class="brand">
          <img src="icons/icon32.png" width={22} height={22} alt="" /> Japanese Lookup Tutor
        </span>
        <nav>
          {PAGES.map(([href, label]) => (
            <a href={href} class={page === href ? 'active' : ''}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main class="page">{children}</main>
    </>
  );
}

export const fmtDateTime = (t: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(t));
export const fmtDate = (t: number) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(t));

export function relativeTime(t: number, now = Date.now()): string {
  const diff = Math.round((t - now) / 60000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(diff) < 60) return rtf.format(diff, 'minute');
  if (Math.abs(diff) < 60 * 24) return rtf.format(Math.round(diff / 60), 'hour');
  return rtf.format(Math.round(diff / 1440), 'day');
}

/** Open an extension page in a new tab (no "tabs" permission needed). */
export async function openPage(path: string): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL(path) });
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const LOOKUP_TYPE_LABELS: Record<string, string> = {
  meaning: 'Meaning',
  reading: 'Reading',
  pitch: 'Pitch accent',
  grammar: 'Grammar',
  usage: 'Usage',
  unknown: 'Unknown',
};

export const STAGE_LABELS: Record<string, string> = {
  rules: 'Rule',
  ai: 'On-device AI',
  user: 'You',
};
