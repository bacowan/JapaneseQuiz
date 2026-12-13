import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Guards for the v1 privacy promises (see PRIVACY.md). */
const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'public/manifest.json'), 'utf8'));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('manifest', () => {
  it('requests only the minimal permissions and no host permissions', () => {
    expect([...manifest.permissions].sort()).toEqual(['alarms', 'history', 'idle', 'offscreen', 'storage', 'unlimitedStorage']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
  });

  it('blocks all network connections from extension pages via CSP', () => {
    const csp: string = manifest.content_security_policy.extension_pages;
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("script-src 'self'");
  });
});

describe('source code', () => {
  const src = [...files(path.join(root, 'src')), ...files(path.resolve(root, '../../packages/core/src'))].filter((f) =>
    /\.(ts|tsx)$/.test(f),
  );

  it('never fetches remote URLs or uses network APIs', () => {
    for (const f of src) {
      const code = readFileSync(f, 'utf8');
      expect(code, f).not.toMatch(/fetch\(\s*['"`]https?:/);
      expect(code, f).not.toMatch(/new\s+(WebSocket|EventSource)\(/);
      expect(code, f).not.toMatch(/navigator\.sendBeacon|XMLHttpRequest/);
    }
  });

  it('only fetches bundled extension resources', () => {
    const fetches = src.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/fetch\(([^)]*)\)/g)].map((m) => `${path.basename(f)}: ${m[1]}`),
    );
    for (const call of fetches) expect(call).toMatch(/chrome\.runtime\.getURL/);
  });
});
