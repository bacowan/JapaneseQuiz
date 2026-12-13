# Architecture

## Folder structure

```
packages/core/src
  types.ts            Data model (below)
  settings.ts         Settings + defaults, domain-list helpers
  japanese.ts         Kana/kanji detection, cleaning, katakana→hiragana
  sources/registry.ts Source definitions: search engines, dictionary / grammar /
                      pronunciation / translation sites, each with a URL parser
  query.ts            Search-query analysis (lookup pattern / bare Japanese / none)
  filter.ts           Stage 1: classifyStage1(entry, settings) → keep | ai-candidate | discard
  extract.ts          LookupEvent construction, AiCandidate, visit keys
  normalise.ts        Tokenizer interface, lemma (dictionary form), item families
  kuromoji.ts         Loads kuromoji from caller-supplied bytes (no XHR/fs needed)
  classifier.ts       Stage 2: LookupClassifier interface, prompt, schema, runStage2
  aggregate.ts        Fold events into items, recompute after edits
  scheduling.ts       ts-fsrs wrapper, re-lookup lapses, due queue, streak
  service.ts          High-level operations (ingest, edit, delete, grade, resolve review, stats)
  pipeline.ts         scanHistory over an abstract HistorySource
  dictionary.ts       Compact dictionary lookup (kanji/kana/gloss)
  dictionaryBuild.ts  jmdict-simplified → compact format
  quiz.ts             Card selection, reading check, cloze, provenance text
  backup.ts           JSON export / validated import (last-write-wins merge)
  storage/store.ts    LookupStore interface + MemoryStore
  storage/dexie.ts    DexieStore (IndexedDB), separate entry "@jlt/core/dexie"

apps/extension/src
  background/         Service worker: alarms, scan, AI queue, idle, badge, messages
  offscreen/          Hosts Gemini Nano if the Prompt API isn't exposed to the worker
  lib/                db, settings, messages, tokenizer + dictionary loaders, history adapter, ai
  popup/ quiz/ lookups/ options/ about/   Preact pages
  ui/                 Layout, helpers, styles
```

## Pipeline

```
chrome.history.search(since lastScan − 5 min)
  └─ for each page: Stage 1 classifyStage1(url, title)
       ├─ discard ─────────────► dropped in memory (never stored)
       ├─ keep ────────────────► getVisits(url) → one LookupEvent per visit & term
       │                          (device = isLocal ? desktop : synced)
       └─ ai-candidate ────────► getVisits(url) → AiCandidate → chrome.storage.session queue
                                   (only if the AI filter is on; otherwise dropped)
LookupEvents → normalise (kuromoji lemma) → ingestEvents → Items (+ lapse if re-lookup)

idle / "run now" → runStage2(queue)
  cached decision (by URL hash)? → apply
  else LookupClassifier.classify(batch of 5, ≤30 per run, paused between batches)
     ≥ threshold & yes → LookupEvent (filterStage "ai"), cache "keep"
     ≥ threshold & no  → dropped, cache "discard"
     < threshold       → ReviewEntry → "Needs review" (Keep / Discard, optionally remembered)
```

De-duplication: every event has a `dedupeKey` derived from the history `visitId`, so overlapping scans and re-imports are idempotent.

## Data model

All records have a UUID `id` and `updatedAt` (epoch ms), so they're ready for sync. Dates are epoch ms, so records are plain JSON.

- **LookupEvent**: `id, dedupeKey, term, termLang, lemma, lookupType, source, url, title, device, visitedAt, contextSentence?, filterStage (rules|ai|user), confidence?, itemId, createdAt, updatedAt`
- **Item**: one per `(lemma, family)`, where family is `vocab` (meaning, usage, unknown), `reading` (reading, pitch), `grammar` or `kanji` (single kanji). Fields: `id, key, lemma, family, termLang, surfaces[], lookupTypes[], lookupCount, firstSeen, lastSeen, sources[], contexts[], card (FSRS state), suppressed, lastLapseAt?, createdAt, updatedAt`
- **ReviewEntry**: low-confidence AI verdicts awaiting the user.
- **Decision**: `urlHash (SHA-256 of normalised URL), verdict, term?, lookupType?, stage (ai|user)`. This is the verdict cache.
- **ReviewLogEntry**: `itemId, rating, origin (quiz|relookup), reviewedAt, wasNew`
- **meta**: settings, lastScan, lastExport, last run summaries.

**Weakness signal.** When an item that has already been reviewed is looked up again after its last review, FSRS gets an *Again* rating at the lookup time. A burst of lookups (Google → Jisho → Weblio) counts as a single lapse within 6 hours.

**Daily queue.** The queue is the due review cards plus up to *N* new cards a day (default 10), most-looked-up first.

## Designed for, not built (v1)

| Future feature | Hook in v1 |
| --- | --- |
| Opt-in sync via the user's own Google Drive appDataFolder | UUIDs and `updatedAt` everywhere; `importBackup` already merges last-write-wins, and the same merge can apply to a Drive file, encrypted client-side if desired. |
| Local MCP helper (SQLite + stdio MCP server + native messaging) | `LookupStore` interface (add a SQLite implementation); `service.ts` provides log_lookup (`ingestEvents`), get_due_quiz (`getStats`/`pickSession`), submit_answer (`gradeItem`). |
| Static mobile PWA | `@jlt/core` and `@jlt/core/dexie` have no Chrome dependencies; `Dictionary` and quiz logic are reusable as they are. |
| "Practice with AI" button | Weak items are available from `listItems()` (lapses, lookupCount); build the prompt on-device and copy it. |
| Source adapters (AnkiConnect, WaniKani, Kindle vocab.db, Takeout…) | Each adapter emits `LookupEvent`s through `buildEvents` → `ingestEvents`; Takeout can implement `HistorySource` and reuse `scanHistory`. |
| Other on-device models | Implement `LookupClassifier`. |

## Known limitations / TODO

- The bundled dictionary is JMdict's common-words subset. The full JMdict (TODO) would need lazy loading into IndexedDB.
- The optional "AI refines the term/type of rule-kept entries" step isn't implemented; the interface supports it.
- `chrome.history` keeps about 90 days of history, so lookups older than that can't be imported.
