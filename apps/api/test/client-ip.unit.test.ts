import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientIp, DEVICE_COOKIE_NAME, readCookie, setDeviceCookie, trustedClientIp } from '../src/common/auth.guard.ts';

afterEach(() => { delete process.env.INTERNAL_PROXY_SECRET; vi.unstubAllEnvs(); });
const req = (h: Record<string, string>) => ({ ip: '10.0.0.7', headers: h });

describe('the client address used for throttling', () => {
  it('is never taken from a header when no shared secret is configured', () => {
    expect(clientIp(req({ 'x-spot-client-ip': '1.2.3.4', 'x-spot-proxy-secret': 'whatever' }))).toBe('10.0.0.7');
  });
  it('is taken from the header only with the right secret', () => {
    process.env.INTERNAL_PROXY_SECRET = 'a-shared-secret-of-24-chars!';
    expect(clientIp(req({ 'x-spot-client-ip': '203.0.113.9', 'x-spot-proxy-secret': 'a-shared-secret-of-24-chars!' }))).toBe('203.0.113.9');
    expect(clientIp(req({ 'x-spot-client-ip': '203.0.113.9', 'x-spot-proxy-secret': 'a-wrong-secret-of-24-chars' }))).toBe('10.0.0.7');
    expect(clientIp(req({ 'x-spot-client-ip': '203.0.113.9' }))).toBe('10.0.0.7');
  });
});

describe('the trusted source (fail closed) and the cookies of sign-in', () => {
  it('trustedClientIp is the header only when the proxy vouched for it; otherwise null (production sign-in then refuses instead of merging every visitor into one source)', () => {
    expect(trustedClientIp(req({ 'x-spot-client-ip': '1.2.3.4', 'x-spot-proxy-secret': 'whatever' }))).toBeNull();   // no secret configured
    process.env.INTERNAL_PROXY_SECRET = 'a-shared-secret-of-24-chars!';
    expect(trustedClientIp(req({}))).toBeNull();
    expect(trustedClientIp(req({ 'x-spot-client-ip': '203.0.113.9', 'x-spot-proxy-secret': 'a-wrong-secret-of-24-chars' }))).toBeNull();
    expect(trustedClientIp(req({ 'x-spot-client-ip': '203.0.113.9', 'x-spot-proxy-secret': 'a-shared-secret-of-24-chars!' }))).toBe('203.0.113.9');
  });
  it('a malformed cookie value is ignored, never an error', () => {
    expect(readCookie({ headers: { cookie: 'spot_device=%; other=1' } }, 'spot_device')).toBeNull();
    expect(readCookie({ headers: { cookie: 'spot_device=%E0%A4%A' } }, 'spot_device')).toBeNull();
    expect(readCookie({ headers: { cookie: 'spot_device=abc%20d' } }, 'spot_device')).toBe('abc d');
  });
  it('in production the device cookie is __Host-spot_device, Secure, HttpOnly, path /, sixty days, no domain', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const seen: Array<{ name: string; value: string; o: Record<string, unknown> }> = [];
    setDeviceCookie({ cookie: (name: string, value: string, o: Record<string, unknown>) => seen.push({ name, value, o }) } as never, 'tok');
    expect(DEVICE_COOKIE_NAME()).toBe('__Host-spot_device');
    expect(seen[0]).toMatchObject({ name: '__Host-spot_device', value: 'tok', o: { secure: true, httpOnly: true, path: '/', maxAge: 60 * 86_400_000 } });
    expect(seen[0]!.o).not.toHaveProperty('domain');   // a __Host- cookie may carry none
    vi.stubEnv('NODE_ENV', 'test');
    expect(DEVICE_COOKIE_NAME()).toBe('spot_device');
  });
});
