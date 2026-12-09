import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '../src/common/auth.guard.ts';

// S1 (round 5.4): the API names the session cookie by NODE_ENV; the web gate (apps/web/test/session-cookie-gate.unit.test.ts) must accept the name chosen here in production.
afterEach(() => { vi.unstubAllEnvs(); });
describe('the session cookie name', () => {
  it('production: __Host-spot_session; otherwise spot_session', () => {
    vi.stubEnv('NODE_ENV', 'production'); expect(SESSION_COOKIE()).toBe('__Host-spot_session');
    vi.stubEnv('NODE_ENV', 'development'); expect(SESSION_COOKIE()).toBe('spot_session');
    vi.stubEnv('NODE_ENV', 'test'); expect(SESSION_COOKIE()).toBe('spot_session');
  });
});
