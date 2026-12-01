import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@marsa/db';
import { setupDb, startApi, testDeps } from './helpers.ts';

/** ASVS L2: every API response carries the hardening headers and a request id; a caller's own request id is kept only when it is a plain token. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
beforeAll(async () => { db = await setupDb(); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

describe('API response headers', () => {
  it('nosniff, no framing, no referrer, no caching, and a request id, even on a refusal', async () => {
    const r = await fetch(`${api.base}/me`);   // not signed in: refused
    expect(r.status).toBe(401);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.headers.get('x-powered-by')).toBeNull();
  });
  it('keeps a caller\'s request id when it is a plain token, and replaces anything else (no header injection, no log forging)', async () => {
    expect((await fetch(`${api.base}/me`, { headers: { 'x-request-id': 'web-7f3a9c21-abc' } })).headers.get('x-request-id')).toBe('web-7f3a9c21-abc');
    for (const bad of ['short', 'has spaces in it here', 'x'.repeat(100), 'a;b\u0007cdefgh']) {
      const id = (await fetch(`${api.base}/me`, { headers: { 'x-request-id': bad.replace(/[^\x20-\x7e]/g, '') } })).headers.get('x-request-id')!;
      expect(id).not.toBe(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});
