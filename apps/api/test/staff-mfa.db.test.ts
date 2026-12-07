import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeAuthConfig, fromBase32, hotp, needsStaffMfa, staffMfaEnforced, totpStep } from '@spot/access';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, PW, server, type Who } from './access-walk.kit.ts';

// A second sign-in factor is REQUIRED for the Admin and the Owner: until it is set up, only the account routes work. A coordinator and a manager are not forced.
// The other tests run with SPOT_TEST_SKIP_STAFF_MFA=1 (tools/dev/vitest.setup.ts); this one takes it away after the company is made.
let http: Server;
let admin: Who, owner: Who, sara: Who, mina: Who;
let saved: string | undefined;

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Staff MFA Freight', 'staffmfa.test', ['sara'], { owner: 'plain', manager: 'mina' });
  [owner, sara] = a.who as [Who, Who]; admin = a.admin; mina = a.manager!;
  saved = process.env.SPOT_TEST_SKIP_STAFF_MFA;
  delete process.env.SPOT_TEST_SKIP_STAFF_MFA;
}, 120_000);
afterAll(async () => { if (saved !== undefined) process.env.SPOT_TEST_SKIP_STAFF_MFA = saved; http?.close(); await closeDbs(); });

const code = (secret: string) => hotp(fromBase32(secret), totpStep(new Date()));

describe('two-step sign-in is required for the Admin and the Owner', () => {
  it('without it the Admin and the Owner reach only their own account; a coordinator and a manager are not stopped', async () => {
    for (const who of [admin, owner]) {
      const r = await call('GET', '/team', who);
      expect([r.status, r.json.error.code]).toEqual([403, 'mfa_setup_required']);
      expect((await call('GET', '/settings', who)).json.error.code).toBe('mfa_setup_required');
      const me = await call('GET', '/me', who);
      expect(me.status).toBe(200);
      expect(me.json.user.mfaSetupRequired).toBe(true);
      expect(me.json.mfa).toMatchObject({ enabled: false, requiredForRole: true });
    }
    for (const who of [sara, mina]) {
      expect((await call('GET', '/me', who)).json.user.mfaSetupRequired).toBe(false);
      expect((await call('GET', '/alerts/count', who)).status).toBe(200);
    }
  });

  it('after the invite is accepted the person sets it up (the existing flow), and then the app works; it cannot be turned off again', async () => {
    const { signIn } = await import('./access-walk.kit.ts');
    const fresh = await signIn('admin@staffmfa.test');
    expect((await call('GET', '/team', fresh)).status).toBe(403);
    const start = await call('POST', '/me/mfa/start', fresh, { password: PW });
    expect(start.status).toBe(200);
    const done = await call('POST', '/me/mfa/confirm', fresh, { code: code(start.json.secret) });
    expect(done.status).toBe(200);
    expect(done.json.recoveryCodes).toHaveLength(10);
    expect((await call('GET', '/team', fresh)).status).toBe(200);
    expect((await call('GET', '/me', fresh)).json.user.mfaSetupRequired).toBe(false);
    const off = await call('POST', '/me/mfa/disable', fresh, { code: code(start.json.secret), password: PW });
    expect([off.status, off.json.error.code]).toEqual([403, 'mfa_required_for_role']);
    // the next sign-in asks for the code
    const si = await fetch(server.base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@staffmfa.test', password: PW }) });
    expect(((await si.json()) as { step: string }).step).toBe('mfa');
    // the Owner is stopped until they do the same
    expect((await call('GET', '/audit', owner)).json.error.code).toBe('mfa_setup_required');
  });

  it('the test switch is refused in production, and never lifts the requirement there', () => {
    expect(needsStaffMfa('admin', { NODE_ENV: 'production', SPOT_TEST_SKIP_STAFF_MFA: '1' } as never)).toBe(true);
    expect(staffMfaEnforced({ NODE_ENV: 'production', SPOT_TEST_SKIP_STAFF_MFA: '1' } as never)).toBe(true);
    expect(needsStaffMfa('coordinator', {} as never)).toBe(false);
    expect(needsStaffMfa('manager', {} as never)).toBe(false);
    expect(needsStaffMfa('owner', {} as never)).toBe(true);
    expect(needsStaffMfa('admin', { SPOT_TEST_SKIP_STAFF_MFA: '1' } as never)).toBe(false);   // outside production only
    const env = { NODE_ENV: 'production', WEB_ORIGIN: 'https://spot.example', DATABASE_URL: 'postgres://u:p@db/x', MFA_KEY: Buffer.alloc(32, 7).toString('base64'), INTERNAL_PROXY_SECRET: 'a-shared-secret-of-24-chars!', SPOT_TEST_SKIP_STAFF_MFA: '1' } as NodeJS.ProcessEnv;
    expect(() => assertSafeAuthConfig(env)).toThrow(/SPOT_TEST_SKIP_STAFF_MFA/);
    delete env.SPOT_TEST_SKIP_STAFF_MFA;
    expect(() => assertSafeAuthConfig(env)).not.toThrow();
  });
});
