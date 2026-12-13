import { useEffect, useState } from 'preact/hooks';
import { getDictionary } from '../lib/dictionary';
import { Layout, mount } from '../ui/common';

function About() {
  const [dict, setDict] = useState<{ label: string; size: number } | null>(null);
  useEffect(() => {
    void getDictionary().then((d) => d && setDict({ label: d.label, size: d.size }));
  }, []);
  const version = chrome.runtime.getManifest().version;

  return (
    <Layout page="about.html">
      <h1>About & privacy</h1>
      <p>Japanese Lookup Tutor {version}. Every lookup is a sign you don't know something yet; this turns them into reviews.</p>

      <h2>Your data stays on this device</h2>
      <ul>
        <li>The extension reads your browser history (including history synced from your phone, if enabled) and keeps only entries that look like Japanese lookups. Everything else is discarded in memory and never stored.</li>
        <li>Lookups, words and quiz progress are stored in IndexedDB in this Chrome profile on this computer. They are not synced to your Google account.</li>
        <li>The extension makes no network requests – its content-security policy blocks them. There is no server, no account, no analytics.</li>
        <li>The optional AI filter uses Chrome's built-in Gemini Nano, which runs on this computer.</li>
        <li>
          You can see, edit and delete everything on <a href="lookups.html">My lookups</a>, and export or wipe it in{' '}
          <a href="options.html">Options</a>.
        </li>
      </ul>

      <h2>Dictionary data & credits</h2>
      <p>
        This extension uses the <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project" target="_blank" rel="noreferrer">JMdict</a> and{' '}
        <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project" target="_blank" rel="noreferrer">KANJIDIC2</a> dictionary files. These files are the property of the{' '}
        <a href="https://www.edrdg.org/" target="_blank" rel="noreferrer">Electronic Dictionary Research and Development Group</a>, and are used in conformance
        with the Group's <a href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noreferrer">licence</a> (Creative Commons Attribution-ShareAlike 4.0).
        The JSON conversion is by <a href="https://github.com/scriptin/jmdict-simplified" target="_blank" rel="noreferrer">jmdict-simplified</a>.
      </p>
      <p class="small muted">
        Bundled dictionary: {dict ? `${dict.label} (${dict.size.toLocaleString()} entries)` : 'loading…'}
        {dict?.label === 'sample' && ' – a tiny built-in sample; run “pnpm build:dict” to bundle JMdict common words.'}
      </p>
      <ul class="small">
        <li>Morphological analysis: <a href="https://github.com/takuyaa/kuromoji.js" target="_blank" rel="noreferrer">kuromoji.js</a> (Apache-2.0) with the IPADIC dictionary.</li>
        <li>Kana input: <a href="https://github.com/WaniKani/WanaKana" target="_blank" rel="noreferrer">WanaKana</a> (MIT).</li>
        <li>Scheduling: <a href="https://github.com/open-spaced-repetition/ts-fsrs" target="_blank" rel="noreferrer">ts-fsrs</a> (MIT), the FSRS algorithm.</li>
        <li>Storage: <a href="https://dexie.org" target="_blank" rel="noreferrer">Dexie.js</a> (Apache-2.0). UI: <a href="https://preactjs.com" target="_blank" rel="noreferrer">Preact</a> (MIT).</li>
      </ul>
    </Layout>
  );
}

mount(<About />);
