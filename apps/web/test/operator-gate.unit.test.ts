import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from '../middleware';
import { needsCsrf } from '../lib/client';

// Round 7.1 (decision 73): the operator console has its own cookie and its own sign-in page. A company person's cookie opens none of it, and the operator's cookie opens none of the company's pages.
const at = (p: string, cookie?: string) => new NextRequest(`http://localhost:3110${p}`, { headers: cookie ? { cookie } : {} });

describe('the web gate for /operator', () => {
  it('the operator\'s sign-in page and its auth calls are open; every other operator page and call needs the operator\'s cookie', () => {
    expect(middleware(at('/operator/sign-in')).status).toBe(200);
    expect(middleware(at('/api/proxy/operator/auth/sign-in')).status).toBe(200);
    for (const p of ['/operator', '/operator/history', '/operator/companies/new']) {
      const r = middleware(at(p)); expect(r.status, p).toBe(307); expect(r.headers.get('location'), p).toContain('/operator/sign-in');
    }
    expect(middleware(at('/api/proxy/operator/companies')).status).toBe(401);
    expect(middleware(at('/operator', 'spot_operator=tok')).status).toBe(200);
    expect(middleware(at('/api/proxy/operator/companies', 'spot_operator=tok')).status).toBe(200);
  });
  it('a company person\'s session cookie opens nothing of the operator\'s, under either cookie name', () => {
    for (const c of ['spot_session=tok', '__Host-spot_session=tok']) {
      expect(middleware(at('/operator', c)).status).toBe(307);
      expect(middleware(at('/api/proxy/operator/companies', c)).status).toBe(401);
    }
  });
  it('the operator\'s cookie opens nothing of the company\'s pages (they go to the company sign-in)', () => {
    const r = middleware(at('/rfqs', 'spot_operator=tok'));
    expect(r.status).toBe(307); expect(r.headers.get('location')).toContain('/sign-in');
    expect(r.headers.get('location')).not.toContain('/operator');
    expect(middleware(at('/api/proxy/rfqs', 'spot_operator=tok')).status).toBe(401);
  });
  it('in production the prefixed operator cookie passes', () => {
    const r = middleware(at('/operator', '__Host-spot_operator=tok'));
    expect(r.status).toBe(200);
  });
  it('the operator\'s changing calls carry its own token; only its four sign-in steps go without', () => {
    for (const p of ['/operator/auth/sign-in', '/operator/auth/mfa', '/operator/auth/setup/start', '/operator/auth/setup/confirm']) expect(needsCsrf('POST', p), p).toBe(false);
    for (const p of ['/operator/auth/sign-out', '/operator/companies', '/operator/companies/abc/end']) expect(needsCsrf('POST', p), p).toBe(true);
  });
  it('the operator\'s screens ask the API for counts only: no page of the console reads a company route', () => {
    const files = ['app/operator/(console)/page.tsx', 'app/operator/(console)/history/page.tsx', 'app/operator/(console)/layout.tsx'];
    for (const f of files) {
      const src = readFileSync(join(__dirname, '..', f), 'utf8');
      for (const m of src.matchAll(/operatorApi<[^>]*>\('([^']+)'/g)) expect(m[1], f).toMatch(/^\/operator\//);
      expect(src, f).not.toMatch(/(^|[^\w])api<|apiMaybe<|\bme\(\)/);
    }
  });
});
