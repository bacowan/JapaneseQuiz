# Privacy policy – Japanese Lookup Tutor (v1)

**Summary: everything happens on your device. The developer operates no servers and never receives any of your data. In v1, no data leaves your computer at all.**

## What the extension reads

- **Your browser history** (`history` permission). This includes visits synced from your other devices, such as your phone, when Chrome Sync has history turned on. You can exclude synced history in Options.
  - The history is read in memory by the extension's background script, hourly by default and whenever you press *Scan now*. Only entries visited since the previous scan are read. The first scan reads the last 30 days, or the period you choose.
  - Each entry is checked against rules you control in Options: search engines, dictionary sites, grammar sites, pronunciation sites, translation sites and your own allow and block lists. **An entry that doesn't match is discarded immediately and never stored.**
- The extension does **not** read page contents, has no content scripts and has **no host permissions**. It cannot see what is on the pages you visit, only the URL and title that Chrome's history already holds.

## What the extension stores

All storage is in this Chrome profile on this computer: IndexedDB, plus `chrome.storage.session`, which is held in memory only. Nothing is synced to your Google account or backed up by Chrome. Uninstalling the extension deletes it.

| Stored | Why |
| --- | --- |
| **Lookups**: term, lookup type, source site, URL and title of the lookup page, device (this computer or synced), time, and how it was detected (rule, on-device AI or you) | So you can see where you looked something up, and for quiz provenance |
| **Words**: dictionary form, lookup counts, first/last seen, sources, example context, spaced-repetition (FSRS) state, "known" flag | The quiz |
| **Quiz history**: item, grade, time | Scheduling and streaks |
| **Needs review**: URL, title, time and suggested term of entries the on-device AI was unsure about | So you can decide Keep or Discard. Deleted once you decide |
| **AI verdict cache**: a SHA-256 hash of the normalised URL plus keep/discard | So nothing is judged twice. It holds no readable URL |
| **Settings**, last scan time, last export time | Configuration |
| **AI candidates** (in `chrome.storage.session`, in memory only): URL, title and time of entries waiting for the on-device AI | Cleared when the browser closes, when they are judged, or when the AI filter is off |

**My lookups** shows everything that is stored. You can edit or delete any row, or delete everything. Options also has **Export JSON**, **Import JSON** and **Wipe all data**.

## On-device AI (optional, off by default)

If you turn it on, the extension uses Chrome's built-in Prompt API (Gemini Nano). The model runs **on your computer**. The extension sends it only the URL host, search query and page title of entries the rules could not decide. The extension makes no AI calls to any server. Chrome downloads the model itself, after you click to start it. That download is a Chrome feature and contains none of your data.

## Network

The extension makes **no network requests**. It loads only its own bundled files: code, the kuromoji morphological dictionary and the JMdict subset. Its content-security policy (`connect-src 'self'`) blocks connections to any other host. There is no analytics or telemetry, there are no remote fonts, and nothing is sold or shared.

## Permissions

| Permission | Used for |
| --- | --- |
| `history` | Reading visits to detect lookups |
| `storage` | Holding AI candidates in memory (`chrome.storage.session`) |
| `unlimitedStorage` | Keeping the IndexedDB database from being evicted |
| `alarms` | The periodic scan |
| `idle` | Running the optional AI filter only while you're away |
| `offscreen` | Hosting the on-device model if Chrome doesn't expose the Prompt API to the background service worker |

## Chrome Web Store data disclosure

- Data collected: **Web history** (processed locally to detect Japanese lookups). No other categories.
- The data is not transferred to the developer or any third party.
- It is not used for purposes unrelated to the extension's single purpose, nor for creditworthiness or lending.

## Future versions

Planned features, such as sync through your own Google Drive app folder or a local helper app, will be **opt-in and off by default**. Any data they move will go only to storage you own, and this policy will be updated before they ship.
