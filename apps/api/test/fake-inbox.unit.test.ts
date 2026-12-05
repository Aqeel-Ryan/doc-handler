import { describe, expect, it } from 'vitest';
import { CONTROLLERS } from '../src/app.module.ts';
import { E2eInboxController, E2eMicrosoftController, fakeComposeDeps, fakeInboxDeps, fakeInboxEnabled } from '../src/modules/inbox/fake-inbox.ts';

// The browser tests' fake mail provider: test only, refused in production, like the other E2E_FAKE_* switches.
describe('the fake mail provider (E2E_FAKE_MAIL)', () => {
  const T = { E2E_FAKE_MAIL: '1', NODE_ENV: 'test' } as NodeJS.ProcessEnv;
  it('is off unless its switch is set, and never on in production', () => {
    expect(fakeInboxEnabled({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(false);
    expect(fakeInboxEnabled(T)).toBe(true);
    expect(fakeInboxEnabled({ ...T, NODE_ENV: 'production' })).toBe(false);
  });
  it('its state routes are not registered here (this process has no switch), and every route of it answers 404 when the switch is off', () => {
    expect(CONTROLLERS).not.toContain(E2eInboxController);
    expect(CONTROLLERS).not.toContain(E2eMicrosoftController);
    const c = new E2eInboxController();
    expect(() => c.get()).toThrow();
    expect(() => c.reset()).toThrow();
    expect(() => c.down({ on: true })).toThrow();
    expect(() => c.add({ subject: 'x' })).toThrow();
    expect(() => c.outbox()).toThrow();
    expect(() => c.composeDown({ send: true })).toThrow();
    const ms = new E2eMicrosoftController();
    expect(() => ms.token({ code: 'x' })).toThrow();
    expect(() => ms.me('Bearer e2e-token-x')).toThrow();
  });
  it('main.ts hands it to the app only behind the guard', async () => {
    const fs = await import('node:fs');
    const main = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/fakeInboxEnabled\(\) \? \{ inbox: fakeInboxDeps\(\), compose: fakeComposeDeps\(\), fetchOriginal: fakeInboxFetch \} : \{\}/);
    expect(typeof fakeInboxDeps().withPort).toBe('function');
    expect(typeof fakeComposeDeps().withPort).toBe('function');
  });
});
