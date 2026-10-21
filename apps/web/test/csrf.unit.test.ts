import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { csrfToken } from '../lib/client';

/**
 * Every request the browser makes goes through apiFetch (lib/client.ts), which adds the CSRF token to
 * anything that changes data. The "Try reading again" button once used plain fetch and was always refused.
 * These checks fail if new code talks to the API any other way.
 */
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p: string) => path.relative(web, p).split(path.sep).join('/');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
const sources = walk(web).map((p) => ({ file: rel(p), text: fs.readFileSync(p, 'utf8') }));

/** The only places allowed to call fetch: the shared helper, the server-side reader (GET only) and the proxy. */
const FETCH_ALLOWED = new Set(['lib/client.ts', 'lib/api.ts', 'app/api/proxy/[...path]/route.ts']);

describe('CSRF: every changing request carries the token', () => {
  it('no code calls fetch directly outside the shared helper', () => {
    const offenders = sources.filter((s) => !FETCH_ALLOWED.has(s.file) && /(^|[^\w.])fetch\s*\(/m.test(s.text)).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it('no other way of sending requests from the browser (XMLHttpRequest, sendBeacon, axios, form posts to the API)', () => {
    const offenders = sources.filter((s) =>
      /XMLHttpRequest|sendBeacon|from ['"]axios['"]|<form[^>]*action=\{?["'`]\/api/i.test(s.text)).map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it('the server-side reader only ever reads (no method, so GET)', () => {
    const api = sources.find((s) => s.file === 'lib/api.ts')!.text;
    expect(api).not.toMatch(/method\s*:/);
  });

  it('the proxy passes the token on and handles every changing method', () => {
    const proxy = sources.find((s) => s.file === 'app/api/proxy/[...path]/route.ts')!.text;
    expect(proxy).toContain(`'x-csrf-token'`);
    const used = new Set(sources.flatMap((s) => [...s.text.matchAll(/method:\s*'([A-Z]+)'/g)].map((m) => m[1]!)));
    const exported = proxy.match(/export \{([^}]*)\}/)![1]!;
    for (const m of used) expect(exported, `the proxy does not handle ${m}`).toContain(`as ${m}`);
  });

  it('reads the token under its development and production cookie names', () => {
    expect(csrfToken('a=1; marsa_csrf=dev%2Btoken; b=2')).toBe('dev+token');
    expect(csrfToken('__Host-marsa_session=s; __Host-marsa_csrf=prod-token')).toBe('prod-token');
    expect(csrfToken('marsa_session=s')).toBeNull();
  });
});
