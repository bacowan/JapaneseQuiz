# Japanese Lookup Tutor

A local-first Chrome extension (Manifest V3) that notices the Japanese words and grammar you look up, on this computer and on your phone via Chrome Sync, and quizzes you on them with spaced repetition (FSRS).

Each lookup suggests you don't know something yet, and looking the same thing up again is the strongest signal. The extension reads your browser history, keeps only Japanese lookups, and turns them into a review queue.

**Nothing leaves your device.** There is no server, no account and no analytics. The extension's content-security policy blocks network connections. See [PRIVACY.md](PRIVACY.md).

## Repository layout

```
packages/core       Pure, runtime-agnostic TypeScript (no Chrome APIs): filters, parsers,
                    normalisation, aggregation, scheduling, AI-classifier interface,
                    storage interface (+ Dexie implementation), quiz, backup. Vitest.
apps/extension      The MV3 extension: background service worker, popup, quiz,
                    My lookups, options, about pages (Preact), Vite build.
scripts/            build-dict.ts – builds the bundled JMdict subset.
docs/               ARCHITECTURE.md – pipeline, data model, design for future versions.
```

## Requirements

- Node 20+ (22 recommended) and pnpm 10 (`corepack enable` gives you the pinned version)
- Chrome 120+ (the optional AI filter needs Chrome 138+ and capable hardware)

## Build

```bash
pnpm install
```

```bash
pnpm build:dict
```

`build:dict` downloads the latest [jmdict-simplified](https://github.com/scriptin/jmdict-simplified) `jmdict-eng-common` and `kanjidic2-en` release files from GitHub (cached in `scripts/.cache/`). It then writes a trimmed `apps/extension/public/dict/jmdict.json` with JMdict's common words (roughly 20,000) plus about 3,000 kanji. Run it once; it is a build step on your machine, and the extension never downloads anything. With files you already have:

```bash
pnpm build:dict --jmdict path/to/jmdict-eng-common.json.tgz --kanjidic path/to/kanjidic2-en.json.tgz
```

Without it, the extension falls back to a tiny built-in sample dictionary (about 40 words), and the quiz page says so.

```bash
pnpm build
```

This runs `build:dict --if-missing`, then builds the extension into `apps/extension/dist`. During development, run `pnpm --filter @jlt/extension dev` to rebuild on change.

## Load it in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose `apps/extension/dist`.
4. Pin the extension. Its first scan looks back 30 days (configurable). Press **Scan now** in the popup at any time.

To include phone lookups, turn on Chrome Sync with **History** on both the phone and the computer. Synced visits show as "Phone / synced".

## Tests

```bash
pnpm test
```

```bash
pnpm typecheck
```

`packages/core` has about 230 unit tests: every source parser (with realistic and percent-encoded URLs), each keep / AI-candidate / discard outcome and checkbox combination, normalisation with real kuromoji, aggregation, FSRS transitions, Stage 2 with a mocked classifier, the scan pipeline with a fake history API, both storage implementations (in-memory, and Dexie on `fake-indexeddb`), quiz cards, and backup. The extension has guard tests for its permissions, CSP and lack of network calls.

## Optional: the on-device AI filter (Gemini Nano)

Stage 1 is rule-based and always on. A bare Japanese search such as 承る, or 渋谷 ラーメン, is ambiguous, because you live in Japan. These searches, and optionally pages with Japanese titles, are only kept if you turn on the AI filter. It uses Chrome's built-in [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) (`LanguageModel`, Gemini Nano). The model runs locally.

1. Use Chrome 138 or later on supported hardware. Google's current requirements are on the Prompt API page: roughly 22 GB of free disk space, plus either a GPU with more than 4 GB of VRAM or 16 GB of RAM.
2. Make sure **On-device AI** is on in `chrome://settings/ai` (where present).
3. If the model isn't offered, open `chrome://flags` and enable:
   - `#optimization-guide-on-device-model` → **Enabled BypassPerfRequirement**
   - `#prompt-api-for-gemini-nano` → **Enabled**

   Then restart Chrome.
4. Check `chrome://on-device-internals` → *Model status*.
5. In the extension's **Options → On-device AI filter**, check the status. If it says *Downloadable*, press **Download model**. The download needs a click, so it can't start on its own. Then tick **Use the on-device AI filter**.

Candidates are judged in small, rate-limited batches only while the computer is idle. Each verdict is cached per normalised URL, stored only as a SHA-256 hash. Low-confidence verdicts go to **My lookups → Needs review**. You can also press **run now** in Options.

## Licences & credits

The extension uses JMdict and KANJIDIC2, which are © the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/) and used under their [licence](https://www.edrdg.org/edrdg/licence.html) (CC BY-SA 4.0). The conversion is by jmdict-simplified. Other dependencies: kuromoji.js (Apache-2.0, IPADIC dictionary), WanaKana (MIT), ts-fsrs (MIT), Dexie (Apache-2.0) and Preact (MIT). Attribution is also shown on the extension's About page.
