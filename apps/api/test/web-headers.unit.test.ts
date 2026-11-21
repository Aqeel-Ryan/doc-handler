import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs config without types
import config from '../../web/next.config.mjs';

describe('the web app sends the hardening headers on every path', () => {
  it('no framing, no sniffing, restricted referrer, browser features off, HTTPS pinned; no CSP that pretends to restrict scripts', async () => {
    const rules = await config.headers() as Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe('/:path*');
    const h = Object.fromEntries(rules[0]!.headers.map((x) => [x.key, x.value]));
    expect(h['X-Frame-Options']).toBe('DENY');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Permissions-Policy']).toMatch(/camera=\(\).*microphone=\(\)/);
    expect(h['Strict-Transport-Security']).toMatch(/max-age=31536000/);
    expect(h['Content-Security-Policy']).toMatch(/frame-ancestors 'none'/);
    expect(h['Content-Security-Policy']).not.toMatch(/script-src/);
    expect(config.poweredByHeader).toBe(false);
  });
});
