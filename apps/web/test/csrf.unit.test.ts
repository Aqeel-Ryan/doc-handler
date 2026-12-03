import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, forgetCsrf, needsCsrf } from '../lib/client';

/** Every request the browser makes goes through apiFetch (lib/client.ts), which adds the CSRF token to anything that changes data. These checks fail if new code talks to the API any other way. */
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p: string) => path.relative(web, p).split(path.sep).join('/');
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
const sources = walk(web).map((p) => ({ file: rel(p), text: fs.readFileSync(p, 'utf8') }));
const FETCH_ALLOWED = new Set(['lib/client.ts', 'lib/api.ts', 'app/api/proxy/[...path]/route.ts']);

describe('CSRF: every changing request carries the token', () => {
  it('no code calls fetch directly outside the shared helper', () => {
    expect(sources.filter((s) => !FETCH_ALLOWED.has(s.file) && /(^|[^\w.])fetch\s*\(/m.test(s.text)).map((s) => s.file)).toEqual([]);
  });
  it('no other way of sending requests from the browser', () => {
    expect(sources.filter((s) => /XMLHttpRequest|sendBeacon|from ['"]axios['"]|<form[^>]*action=\{?["'`]\/api/i.test(s.text)).map((s) => s.file)).toEqual([]);
  });
  it('the server-side reader only ever reads (no method, so GET)', () => { expect(sources.find((s) => s.file === 'lib/api.ts')!.text).not.toMatch(/method\s*:/); });
  it('the proxy passes the token on and handles every changing method used', () => {
    const proxy = sources.find((s) => s.file === 'app/api/proxy/[...path]/route.ts')!.text;
    expect(proxy).toContain(`'x-csrf-token'`);
    const used = new Set(sources.flatMap((s) => [...s.text.matchAll(/(?:method:\s*|json\(\s*)'([A-Z]+)'/g)].map((m) => m[1]!)));
    const exported = proxy.match(/export \{([^}]*)\}/)![1]!;
    for (const m of used) expect(exported, `the proxy does not handle ${m}`).toContain(`as ${m}`);
  });
  it('only sign-in, the second step and accepting an invite go without a token', () => {
    expect(needsCsrf('POST', '/auth/sign-in')).toBe(false); expect(needsCsrf('POST', '/auth/mfa')).toBe(false); expect(needsCsrf('POST', '/invites/abc/accept')).toBe(false);
    expect(needsCsrf('POST', '/auth/sign-out')).toBe(true); expect(needsCsrf('PATCH', '/me')).toBe(true); expect(needsCsrf('DELETE', '/team/invites/1')).toBe(true); expect(needsCsrf('GET', '/me')).toBe(false);
  });
});

describe('apiFetch', () => {
  afterEach(() => { vi.unstubAllGlobals(); forgetCsrf(); });
  it('reads the token from /me once and sends it on a change; GET sends none', async () => {
    const calls: Array<{ url: string; token: string | null }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, token: new Headers(init?.headers).get('x-csrf-token') }); return url === '/api/proxy/me' ? Response.json({ csrf: 'tok1' }) : Response.json({}); }));
    await apiFetch('/team', { method: 'GET' });
    await apiFetch('/team/invites', { method: 'POST' });
    await apiFetch('/settings', { method: 'PATCH' });
    expect(calls.filter((c) => c.url === '/api/proxy/me').length).toBe(1);
    expect(calls.find((c) => c.url === '/api/proxy/team')!.token).toBeNull();
    expect(calls.filter((c) => c.url === '/api/proxy/settings' || c.url === '/api/proxy/team/invites').map((c) => c.token)).toEqual(['tok1', 'tok1']);
  });
});
