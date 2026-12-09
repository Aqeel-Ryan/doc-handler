import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { middleware } from '../middleware';

// S1 (round 5.4): in production the API names the session cookie `__Host-spot_session`; the web gate must let that cookie through (it only knew `spot_session`, so every page bounced to sign-in).
const at = (p: string, cookie?: string) => new NextRequest(`http://localhost:3110${p}`, { headers: cookie ? { cookie } : {} });
afterEach(() => { vi.unstubAllEnvs(); });

describe('the gate and the session cookie name, with production settings', () => {
  it('production: a request carrying only the __Host- cookie passes the gate', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const res = middleware(at('/rfqs', '__Host-spot_session=tok'));
    expect(res.status).toBe(200); expect(res.headers.get('location')).toBeNull();
  });
  it('production: the prefixed cookie passes on an API path too, and no cookie still goes to sign-in', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(middleware(at('/api/proxy/rfqs', '__Host-spot_session=tok')).status).toBe(200);
    const none = middleware(at('/rfqs'));
    expect(none.status).toBe(307); expect(none.headers.get('location')).toContain('/sign-in');
    expect(middleware(at('/api/proxy/rfqs')).status).toBe(401);
    expect(middleware(at('/rfqs', '__Host-spot_session=')).status).toBe(307);   // an empty value is no session
  });
  it('outside production: the plain cookie still passes', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(middleware(at('/rfqs', 'spot_session=tok')).status).toBe(200);
  });
});
