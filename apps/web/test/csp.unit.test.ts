import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { cspHeaders } from '../lib/csp';
import { middleware } from '../middleware';

const signedIn = (p: string) => new NextRequest(`http://localhost:3110${p}`, { headers: { cookie: 'spot_session=t' } });
afterEach(() => { delete process.env.CSP_SCRIPT_ENFORCE; });

describe('cspHeaders', () => {
  it('enforces every directive except scripts: same origin only, no plug-ins, nobody may frame the page', () => {
    const { enforced } = cspHeaders('N0NC3', { dev: false, enforceScripts: false });
    for (const d of ["default-src 'self'", "connect-src 'self'", "img-src 'self' data: blob:", "frame-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(enforced, d).toContain(d);
    expect(enforced).not.toMatch(/unsafe-eval|\*|http:/);
  });
  it('the strict script rule is reported now and enforced on request', () => {
    const soft = cspHeaders('N0NC3', { dev: false, enforceScripts: false });
    expect(soft.reportOnly).toContain("script-src 'self' 'nonce-N0NC3' 'strict-dynamic'");
    expect(/script-src [^;]*/.exec(soft.reportOnly!)![0]).not.toContain('unsafe-inline');
    const hard = cspHeaders('N0NC3', { dev: false, enforceScripts: true });
    expect(hard.reportOnly).toBeNull(); expect(hard.enforced).not.toMatch(/script-src[^;]*unsafe-inline/);
  });
  it('unsafe-eval exists only in development', () => { expect(cspHeaders('n', { dev: true, enforceScripts: false }).enforced).toContain("'unsafe-eval'"); expect(cspHeaders('n', { dev: false, enforceScripts: true }).enforced).not.toContain('unsafe-eval'); });
});

describe('the middleware', () => {
  it('puts the policy on a page, a public page, a redirect and an API refusal, with a different nonce each time', () => {
    const a = middleware(signedIn('/rfqs')), b = middleware(signedIn('/rfqs'));
    for (const r of [a, middleware(signedIn('/sign-in')), middleware(new NextRequest('http://localhost:3110/rfqs')), middleware(new NextRequest('http://localhost:3110/api/proxy/rfqs'))])
      expect(r.headers.get('content-security-policy'), String(r.status)).toContain("object-src 'none'");
    const na = /nonce-([^']+)'/.exec(a.headers.get('content-security-policy-report-only') ?? '')?.[1], nb = /nonce-([^']+)'/.exec(b.headers.get('content-security-policy-report-only') ?? '')?.[1];
    expect(na).toBeTruthy(); expect(na).not.toBe(nb);
  });
  it('with CSP_SCRIPT_ENFORCE=1 the nonce rule is the enforced one', () => {
    process.env.CSP_SCRIPT_ENFORCE = '1';
    const r = middleware(signedIn('/rfqs'));
    expect(r.headers.get('content-security-policy')).toMatch(/script-src 'self' 'nonce-/); expect(r.headers.get('content-security-policy-report-only')).toBeNull();
  });
  it('no session cookie: a page goes to sign-in (keeping where it was going), an API call gets 401', () => {
    const page = middleware(new NextRequest('http://localhost:3110/team'));
    expect(page.status).toBe(307); expect(page.headers.get('location')).toContain('/sign-in?next=%2Fteam');
    expect(middleware(new NextRequest('http://localhost:3110/api/proxy/team')).status).toBe(401);
  });
  it('sign-in, the invite page and its accept call, and the CSP report address are public', () => {
    for (const p of ['/sign-in', '/invite/abc', '/api/proxy/auth/sign-in', '/api/proxy/invites/abc/accept', '/api/csp-report']) expect(middleware(new NextRequest(`http://localhost:3110${p}`)).status, p).toBe(200);
  });
});
