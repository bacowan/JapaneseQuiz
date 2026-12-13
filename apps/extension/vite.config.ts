import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, 'src');
const outDir = path.resolve(import.meta.dirname, 'dist');

/** Bundle kuromoji's IPADIC dictionary files (loaded on-device by the tokenizer). */
function copyKuromojiDict(): Plugin {
  return {
    name: 'copy-kuromoji-dict',
    apply: 'build',
    writeBundle() {
      const src = path.join(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
      const dest = path.join(outDir, 'kuromoji');
      mkdirSync(dest, { recursive: true });
      for (const f of readdirSync(src)) if (f.endsWith('.dat.gz')) cpSync(path.join(src, f), path.join(dest, f));
    },
  };
}

export default defineConfig(({ mode }) => ({
  root,
  publicDir: path.resolve(import.meta.dirname, 'public'),
  base: '',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    outDir,
    emptyOutDir: true,
    target: 'chrome120',
    minify: mode !== 'development',
    sourcemap: mode === 'development',
    modulePreload: false,
    rollupOptions: {
      input: {
        background: path.join(root, 'background/index.ts'),
        popup: path.join(root, 'popup.html'),
        options: path.join(root, 'options.html'),
        lookups: path.join(root, 'lookups.html'),
        quiz: path.join(root, 'quiz.html'),
        about: path.join(root, 'about.html'),
        offscreen: path.join(root, 'offscreen.html'),
      },
      output: {
        // The service worker must live at a fixed path referenced by manifest.json.
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [copyKuromojiDict()],
}));
