import { afterEach, describe, expect, it } from 'vitest';
import { clientIp } from '../src/common/auth.guard.ts';

afterEach(() => { delete process.env.INTERNAL_PROXY_SECRET; });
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
