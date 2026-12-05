import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkState, encryptTokens, decryptTokens, MailboxError, signState, startOAuth, STATE_MINUTES, type Tokens } from '../src/index.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';

/** The OAuth start: who may begin it, what it asks for, and the signed state. Against local fakes; no provider is contacted. */
let google: FakeGoogle, graph: FakeGraph;
const owner = { userId: '11111111-1111-4111-8111-111111111111', role: 'admin' as const };
const coordinator = { userId: '22222222-2222-4222-8222-222222222222', role: 'coordinator' as const };
const configs = () => ({
  google: { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base },
  microsoft: { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base },
});
beforeAll(async () => { google = await new FakeGoogle().start(); graph = await new FakeGraph().start(); });
afterAll(async () => { await google.stop(); await graph.stop(); });

const scopeOf = (url: string) => new URL(url).searchParams.get('scope')!.split(' ');

describe('startOAuth', () => {
  it('asks to READ only, for both providers', () => {
    const g = scopeOf(startOAuth('google', { viewer: coordinator, sessionId: 's1', kind: 'personal' }, { configs: configs() }).url);
    expect(g).toContain('https://www.googleapis.com/auth/gmail.readonly');
    expect(g.join(' ')).not.toMatch(/send|modify|compose|full/i);
    const m = scopeOf(startOAuth('microsoft', { viewer: coordinator, sessionId: 's1', kind: 'personal' }, { configs: configs() }).url);
    expect(m).toContain('https://graph.microsoft.com/Mail.Read');
    expect(m.join(' ')).not.toMatch(/Send|ReadWrite|Shared/);
  });

  it('sending is a separate consent, and a common mailbox can never ask for it', () => {
    expect(scopeOf(startOAuth('google', { viewer: coordinator, sessionId: 's1', kind: 'personal', purpose: 'send' }, { configs: configs() }).url)).toContain('https://www.googleapis.com/auth/gmail.send');
    expect(scopeOf(startOAuth('microsoft', { viewer: coordinator, sessionId: 's1', kind: 'personal', purpose: 'send' }, { configs: configs() }).url)).toContain('https://graph.microsoft.com/Mail.Send');
    expect(() => startOAuth('google', { viewer: owner, sessionId: 's1', kind: 'common', purpose: 'send' }, { configs: configs() })).toThrowError(expect.objectContaining({ code: 'common_never_sends' }));
  });

  it('only an Owner starts a common mailbox', () => {
    expect(() => startOAuth('microsoft', { viewer: coordinator, sessionId: 's1', kind: 'common' }, { configs: configs() })).toThrowError(expect.objectContaining({ code: 'admin_only' }));
    expect(startOAuth('microsoft', { viewer: owner, sessionId: 's1', kind: 'common' }, { configs: configs() }).url).toContain(graph.base);
  });

  it('a provider that is not set up says so', () => {
    expect(() => startOAuth('google', { viewer: owner, sessionId: 's1', kind: 'personal' }, { configs: { google: null, microsoft: null } })).toThrow(MailboxError);
  });
});

describe('the signed state', () => {
  const env = process.env;
  it('checks for the session it was made for, once expired it fails', () => {
    const t0 = Date.now();
    const s = signState('ctx-a', 'read', env, t0);
    expect(checkState(s, 'ctx-a', env, t0 + 1000)).toBe('read');
    expect(checkState(s, 'ctx-b', env, t0 + 1000)).toBeNull();
    expect(checkState(s, 'ctx-a', env, t0 + (STATE_MINUTES * 60 + 5) * 1000)).toBeNull();
    expect(checkState(s.replace(/\.[^.]+$/, '.AAAA'), 'ctx-a', env, t0)).toBeNull();
    expect(checkState(s.replace(/^read/, 'send'), 'ctx-a', env, t0)).toBeNull();
  });

  it('sealed tokens open only for their own mailbox row', () => {
    const tokens: Tokens = { access_token: 'a-secret', refresh_token: 'r-secret', expires_at: 1, scope: 'x' };
    const sealed = encryptTokens(tokens, 'mailbox-1');
    expect(sealed).not.toContain('a-secret');
    expect(decryptTokens(sealed, 'mailbox-1')).toEqual(tokens);
    expect(() => decryptTokens(sealed, 'mailbox-2')).toThrow();
  });
});
