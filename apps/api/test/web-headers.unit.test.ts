import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs config without types
import config from '../../web/next.config.mjs';

type Rule = { source: string; headers: Array<{ key: string; value: string }> };
const asMap = (r: Rule) => Object.fromEntries(r.headers.map((x) => [x.key, x.value]));

describe('the web app sends the hardening headers on every path', () => {
  it('no framing, no sniffing, restricted referrer, browser features off, HTTPS pinned; no CSP that pretends to restrict scripts', async () => {
    const rules = await config.headers() as Rule[];
    // Every path but one: the Inbox attachment viewer (below).
    const all = rules.find((r) => r.source !== '/api/proxy/inbox/mail/attachment')!;
    expect(all.source).toMatch(/^\/\(\(\?!api\/proxy\/inbox\/mail\/attachment\$\)\.\*\)$/);
    const h = asMap(all);
    expect(h['X-Frame-Options']).toBe('DENY');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Permissions-Policy']).toMatch(/camera=\(\).*microphone=\(\)/);
    expect(h['Strict-Transport-Security']).toMatch(/max-age=31536000/);
    expect(h['Content-Security-Policy']).toMatch(/frame-ancestors 'none'/);
    expect(h['Content-Security-Policy']).not.toMatch(/script-src/);
    expect(config.poweredByHeader).toBe(false);
  });

  it('only the attachment route of the Inbox may be framed, and by this site alone; it keeps every other header', async () => {
    const rules = await config.headers() as Rule[];
    expect(rules).toHaveLength(2);
    const framed = rules.find((r) => r.source === '/api/proxy/inbox/mail/attachment')!;
    const h = asMap(framed);
    expect(h['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(h['Content-Security-Policy']).toMatch(/frame-ancestors 'self'/);
    expect(h['Content-Security-Policy']).not.toMatch(/script-src|object-src/);
    for (const k of ['X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy', 'Strict-Transport-Security']) expect(h[k]).toBeTruthy();
    // No other path is frameable.
    expect(rules.filter((r) => asMap(r)['X-Frame-Options'] !== 'DENY')).toEqual([framed]);
  });
});
