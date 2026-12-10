import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/proxy/[...path]/route';

afterEach(() => { vi.unstubAllGlobals(); delete process.env.INTERNAL_PROXY_SECRET; delete process.env.API_URL; });
const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) });
function stub(res: Response) { const f = vi.fn(async (_u: string, _i?: RequestInit) => res); vi.stubGlobal('fetch', f); return f; }
const sent = (f: ReturnType<typeof stub>) => ({ url: f.mock.calls[0]![0] as string, headers: f.mock.calls[0]![1]!.headers as Record<string, string>, init: f.mock.calls[0]![1]! });

describe('the proxy', () => {
  it('goes to API_URL (default port 4110) with the cookie and the token, and keeps the query', async () => {
    const f = stub(Response.json({ ok: true }));
    await GET(new NextRequest('http://127.0.0.1:3110/api/proxy/rfqs?scope=all', { headers: { cookie: 'spot_session=t', 'x-csrf-token': 'c1', 'x-spot-client-ip': 'forged' } }), ctx(['rfqs']));
    const s = sent(f);
    expect(s.url).toBe('http://127.0.0.1:4110/rfqs?scope=all');
    expect(s.headers.cookie).toBe('spot_session=t'); expect(s.headers['x-csrf-token']).toBe('c1');
    expect(s.headers['x-spot-client-ip']).toBeUndefined();
  });
  it('relays status, body and every Set-Cookie', async () => {
    const h = new Headers({ 'content-type': 'application/json' }); h.append('set-cookie', 'spot_session=a; Path=/; HttpOnly'); h.append('set-cookie', 'x=b; Path=/');
    stub(new Response(JSON.stringify({ step: 'signed_in' }), { status: 201, headers: h }));
    const r = await POST(new NextRequest('http://127.0.0.1:3110/api/proxy/auth/sign-in', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }), ctx(['auth', 'sign-in']));
    expect(r.status).toBe(201); expect(await r.json()).toEqual({ step: 'signed_in' }); expect(r.headers.getSetCookie().length).toBe(2);
  });
  it('keeps the destination of a redirect from the API (the mail provider\'s sign-in ends in one), and adds none to other answers', async () => {
    stub(new Response('Found. Redirecting to http://localhost:3110/mailboxes?connect=ok', { status: 302, headers: { location: 'http://localhost:3110/mailboxes?connect=ok', 'content-type': 'text/plain' } }));
    const r = await GET(new NextRequest('http://localhost:3110/api/proxy/mailboxes/microsoft/callback?code=x&state=y'), ctx(['mailboxes', 'microsoft', 'callback']));
    expect(r.status).toBe(302); expect(r.headers.get('location')).toBe('http://localhost:3110/mailboxes?connect=ok');
    stub(Response.json({ ok: true }));
    expect((await GET(new NextRequest('http://localhost:3110/api/proxy/me'), ctx(['me']))).headers.get('location')).toBeNull();
  });
  it('relays an error status and body as they are', async () => {
    stub(Response.json({ error: { code: 'invalid', message: 'Email or password is incorrect.', params: {} } }, { status: 401 }));
    const r = await POST(new NextRequest('http://127.0.0.1:3110/api/proxy/auth/sign-in', { method: 'POST', body: '{}' }), ctx(['auth', 'sign-in']));
    expect(r.status).toBe(401); expect((await r.json()).error.message).toBe('Email or password is incorrect.');
  });
  it('hands the API the browser address, and the shared secret only when one is set', async () => {
    let f = stub(Response.json({}));
    await GET(new NextRequest('http://127.0.0.1:3110/api/proxy/me', { headers: { 'x-forwarded-for': '203.0.113.9' } }), ctx(['me']));
    expect(sent(f).headers['x-forwarded-for']).toBe('203.0.113.9'); expect(sent(f).headers['x-spot-proxy-secret']).toBeUndefined();
    process.env.INTERNAL_PROXY_SECRET = 's3cret';
    f = stub(Response.json({}));
    await GET(new NextRequest('http://127.0.0.1:3110/api/proxy/me', { headers: { 'x-forwarded-for': '203.0.113.9' } }), ctx(['me']));
    expect(sent(f).headers['x-spot-client-ip']).toBe('203.0.113.9'); expect(sent(f).headers['x-spot-proxy-secret']).toBe('s3cret');
  });
  it('refuses a changing request from another site, and says so plainly when the API is down', async () => {
    const f = stub(Response.json({}));
    const r = await POST(new NextRequest('http://127.0.0.1:3110/api/proxy/settings', { method: 'POST', body: '{}', headers: { origin: 'https://evil.example' } }), ctx(['settings']));
    expect(r.status).toBe(403); expect(f).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect((await GET(new NextRequest('http://127.0.0.1:3110/api/proxy/me'), ctx(['me']))).status).toBe(502);
  });
});
