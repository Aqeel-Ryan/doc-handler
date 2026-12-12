import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSafeAuthConfig, fromBase32, hotp, needsStaffMfa, staffMfaEnforced, totpStep } from '@spot/access';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, PW, server, type Who } from './access-walk.kit.ts';

// Two-step sign-in is each person's own choice and is off until they switch it on (owner ruling 13 Dec 2026, decision 76): nobody is forced, the Admin and the Owner included.
// Before that ruling this file proved the opposite (required of the Admin and the Owner).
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

describe('two-step sign-in is not required of anyone, and anyone may switch it on and off', () => {
  it('the Admin and the Owner reach the whole app without it, like a coordinator and a manager', async () => {
    for (const who of [admin, owner]) {
      expect((await call('GET', '/team', who)).status).toBe(200);
      expect((await call('GET', '/settings', who)).status).toBe(200);
      const me = await call('GET', '/me', who);
      expect(me.json.user.mfaSetupRequired).toBe(false);
      expect(me.json.mfa).toMatchObject({ enabled: false, requiredForRole: false });
    }
    for (const who of [sara, mina]) {
      expect((await call('GET', '/me', who)).json.user.mfaSetupRequired).toBe(false);
      expect((await call('GET', '/alerts/count', who)).status).toBe(200);
    }
  });

  it('a person who switches it on is asked for the code at every sign-in, and can switch it off again with a code', async () => {
    const { signIn } = await import('./access-walk.kit.ts');
    const fresh = await signIn('admin@staffmfa.test');
    const start = await call('POST', '/me/mfa/start', fresh, { password: PW });
    expect(start.status).toBe(200);
    const done = await call('POST', '/me/mfa/confirm', fresh, { code: code(start.json.secret) });
    expect(done.status).toBe(200);
    expect(done.json.recoveryCodes).toHaveLength(10);
    const si = await fetch(server.base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@staffmfa.test', password: PW }) });
    expect(((await si.json()) as { step: string }).step).toBe('mfa');
    // a code is used once: the next time step's code is the one that turns it off
    const off = await call('POST', '/me/mfa/disable', fresh, { code: hotp(fromBase32(start.json.secret), totpStep(new Date(Date.now() + 30_000))), password: PW });
    expect(off.status).toBe(200);
    const again = await fetch(server.base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@staffmfa.test', password: PW }) });
    expect(((await again.json()) as { step?: string }).step).not.toBe('mfa');
  });

  it('no role is forced, in production too; the old test switch is still refused there', () => {
    for (const role of ['owner', 'admin', 'manager', 'coordinator']) {
      expect(needsStaffMfa(role, { NODE_ENV: 'production' } as never)).toBe(false);
      expect(needsStaffMfa(role, {} as never)).toBe(false);
    }
    expect(staffMfaEnforced({ NODE_ENV: 'production' } as never)).toBe(false);
    const env = { NODE_ENV: 'production', WEB_ORIGIN: 'https://spot.example', DATABASE_URL: 'postgres://u:p@db/x', MFA_KEY: Buffer.alloc(32, 7).toString('base64'), INTERNAL_PROXY_SECRET: 'a-shared-secret-of-24-chars!', SPOT_TEST_SKIP_STAFF_MFA: '1' } as NodeJS.ProcessEnv;
    expect(() => assertSafeAuthConfig(env)).toThrow(/SPOT_TEST_SKIP_STAFF_MFA/);
    delete env.SPOT_TEST_SKIP_STAFF_MFA;
    expect(() => assertSafeAuthConfig(env)).not.toThrow();
  });
});
