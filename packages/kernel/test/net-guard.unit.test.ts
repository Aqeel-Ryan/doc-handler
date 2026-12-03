import { describe, expect, it } from 'vitest';
import { BlockedHost, isBlockedAddress, makeGuardedFetch, resolveGuarded, type GuardCall, type GuardDns, type GuardReply } from '../src/net-guard.ts';

/**
 * MARSA-SEC-003: a company's own endpoint (TMS, data hub) is only ever reached at an address that was resolved and checked at connect time, and again on every redirect. No network here:
 * DNS and the socket are replaced; the transport is handed the checked address and nothing else.
 */
const PUBLIC = '93.184.216.34', OTHER_PUBLIC = '151.101.1.69';
const dnsOf = (table: Record<string, string[]>, log: string[] = []): GuardDns => ({ lookup: async (h) => { log.push(h); const a = table[h]; if (!a) throw new Error('NXDOMAIN'); return a.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })); } });
const reply = (status: number, headers: Record<string, string> = {}, body = '[]'): GuardReply => ({ status, statusText: '', headers, body: Buffer.from(body) });
const prod = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;

describe('which addresses are refused', () => {
  const refused = [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '192.0.0.1', '0.0.0.0', '224.0.0.1', '240.0.0.1',
    '::', '::1', 'fd00::1', 'fc00::1', 'fe80::1', 'ff02::1',
    // IPv4 hidden in IPv6, in every spelling (the audit's bypasses)
    '::ffff:7f00:1', '::ffff:127.0.0.1', '0:0:0:0:0:ffff:7f00:1', '::ffff:0:127.0.0.1', '::ffff:0:7f00:1', '3fff::1', '5f00::1', '::ffff:a9fe:a9fe', '::ffff:10.0.0.5', '::7f00:1', '::127.0.0.1', '64:ff9b::a9fe:a9fe', '64:ff9b::7f00:1', '2002:7f00:1::', '2002:a9fe:a9fe::',
    'not-an-ip', '',
  ];
  it.each(refused)('%s', (a) => expect(isBlockedAddress(a)).toBe(true));
  it.each([PUBLIC, OTHER_PUBLIC, '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946', '2a00:1450:4001:81b::200e'])('%s is a public address and is allowed', (a) => expect(isBlockedAddress(a)).toBe(false));
  it('a bracketed or zoned literal is judged by its address', () => { expect(isBlockedAddress('[::1]')).toBe(true); expect(isBlockedAddress('fe80::1%eth0')).toBe(true); });
});

describe('resolving a host', () => {
  it('a public name that resolves to a private or metadata address is refused (the guard looks at the answer, not the name)', async () => {
    for (const ip of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '::ffff:7f00:1', 'fd00::1', '100.64.0.1']) {
      await expect(resolveGuarded('tms.customer.example', prod, { always: true, dns: dnsOf({ 'tms.customer.example': [ip] }) }), ip).rejects.toBeInstanceOf(BlockedHost);
    }
  });
  it('one private answer among public ones refuses the whole name', async () => {
    await expect(resolveGuarded('mixed.example', prod, { always: true, dns: dnsOf({ 'mixed.example': [PUBLIC, '10.0.0.9'] }) })).rejects.toBeInstanceOf(BlockedHost);
  });
  it('the metadata names are refused by name, with or without a trailing dot', async () => {
    for (const n of ['metadata.google.internal', 'metadata.google.internal.', 'METADATA.GOOGLE.INTERNAL', 'metadata']) await expect(resolveGuarded(n, prod, { always: true, dns: dnsOf({ [n.toLowerCase().replace(/\.$/, '')]: [PUBLIC] }) }), n).rejects.toBeInstanceOf(BlockedHost);
  });
  it('a company endpoint gets one message for every refusal, so the answer does not say whether a name exists or where it points', async () => {
    const msgs = new Set<string>();
    for (const dns of [dnsOf({ 'a.example': ['10.0.0.1'] }), dnsOf({}), dnsOf({ 'a.example': ['169.254.169.254'] })]) { try { await resolveGuarded('a.example', prod, { always: true, dns }); } catch (e) { msgs.add((e as Error).message); } }
    try { await resolveGuarded('metadata.google.internal', prod, { always: true, dns: dnsOf({}) }); } catch (e) { msgs.add((e as Error).message); }
    expect([...msgs]).toHaveLength(1);
  });
  it('a company endpoint is refused outside production too, unless the sandbox switch is on; production ignores the switch', async () => {
    const dns = dnsOf({ 'sandbox.example': ['127.0.0.1'] });
    await expect(resolveGuarded('sandbox.example', {} as NodeJS.ProcessEnv, { always: true, dns })).rejects.toBeInstanceOf(BlockedHost);
    await expect(resolveGuarded('sandbox.example', {} as NodeJS.ProcessEnv, { always: true, allowPrivate: true, dns })).resolves.toBe('127.0.0.1');
    await expect(resolveGuarded('sandbox.example', prod, { always: true, allowPrivate: true, dns })).rejects.toBeInstanceOf(BlockedHost);
  });
  it('mail hosts keep their old rule: only production refuses private ones', async () => {
    const dns = dnsOf({ 'imap.local.example': ['10.0.0.9'] });
    await expect(resolveGuarded('imap.local.example', {} as NodeJS.ProcessEnv, { dns })).resolves.toBe('10.0.0.9');
    await expect(resolveGuarded('imap.local.example', prod, { dns })).rejects.toBeInstanceOf(BlockedHost);
  });
});

describe('the guarded fetch', () => {
  const run = (o: { dns: GuardDns; calls: GuardCall[]; replies: GuardReply[]; env?: NodeJS.ProcessEnv }) =>
    makeGuardedFetch({ env: o.env ?? prod, dns: o.dns, transport: async (c) => { o.calls.push(c); return o.replies.shift() ?? reply(200); } });

  it('connects to the address it checked, never to the name (DNS cannot change between the check and the connection)', async () => {
    const calls: GuardCall[] = []; const log: string[] = [];
    const res = await run({ dns: dnsOf({ 'tms.example': [PUBLIC] }, log), calls, replies: [reply(200, {}, '[1]')] })('https://tms.example/api?x=1', { headers: { Authorization: 'Bearer k' } });
    expect(await res.json()).toEqual([1]);
    expect(calls).toHaveLength(1); expect(calls[0]!.address).toBe(PUBLIC); expect(calls[0]!.url.hostname).toBe('tms.example');
    expect(log).toEqual(['tms.example']);          // resolved once for the one connection
  });
  it('DNS rebinding: a name that answers public first and private afterwards is stopped at the second look (the redirect to the same name)', async () => {
    const calls: GuardCall[] = []; let n = 0;
    const dns: GuardDns = { lookup: async () => [{ address: n++ === 0 ? PUBLIC : '10.0.0.5', family: 4 }] };
    await expect(run({ dns, calls, replies: [reply(302, { location: 'https://rebind.example/second' })] })('https://rebind.example/first')).rejects.toBeInstanceOf(BlockedHost);
    expect(calls).toHaveLength(1);                  // the second connection was never made
  });
  it('every redirect is checked: one to a private address, to the metadata name, to a literal, to http, or to a name with a user name is refused before any connection', async () => {
    for (const target of ['https://internal.example/x', 'https://metadata.google.internal/computeMetadata/v1/', 'https://169.254.169.254/latest/meta-data', 'https://[::ffff:7f00:1]/', 'http://tms.example/x', 'https://user:pw@tms.example/x']) {
      const calls: GuardCall[] = [];
      await expect(run({ dns: dnsOf({ 'tms.example': [PUBLIC], 'internal.example': ['10.0.0.8'], 'metadata.google.internal': ['169.254.169.254'] }), calls, replies: [reply(302, { location: target })] })('https://tms.example/start'), target).rejects.toBeInstanceOf(BlockedHost);
      expect(calls, target).toHaveLength(1);
    }
  });
  it('a redirect to another public origin is followed, without the API key; to the same origin it keeps it', async () => {
    const calls: GuardCall[] = [];
    const f = run({ dns: dnsOf({ 'tms.example': [PUBLIC], 'cdn.example': [OTHER_PUBLIC] }), calls, replies: [reply(302, { location: 'https://cdn.example/data' }), reply(200)] });
    await f('https://tms.example/start', { headers: { authorization: 'Bearer k', 'x-api-key': 'k', 'x-whatever-the-company-called-it': 'k', accept: 'application/json' } });
    expect(calls.map((c) => c.address)).toEqual([PUBLIC, OTHER_PUBLIC]);
    expect(calls[0]!.headers.authorization).toBe('Bearer k');
    expect(calls[1]!.headers.authorization).toBeUndefined(); expect(calls[1]!.headers['x-api-key']).toBeUndefined(); expect(calls[1]!.headers['x-whatever-the-company-called-it']).toBeUndefined(); expect(calls[1]!.headers.accept).toBe('application/json');
    const same: GuardCall[] = [];
    await run({ dns: dnsOf({ 'tms.example': [PUBLIC] }), calls: same, replies: [reply(301, { location: '/v2/data' }), reply(200)] })('https://tms.example/start', { headers: { authorization: 'Bearer k', 'x-custom-key': 'k' } });
    expect(same[1]!.headers.authorization).toBe('Bearer k'); expect(same[1]!.headers['x-custom-key']).toBe('k');
  });
  it('a POST is only re-sent on a 307 or 308; any other redirect of a POST is an error; the number of redirects is capped', async () => {
    const dns = dnsOf({ 'tms.example': [PUBLIC] });
    await expect(run({ dns, calls: [], replies: [reply(302, { location: '/x' })] })('https://tms.example/p', { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(BlockedHost);
    const calls: GuardCall[] = [];
    await run({ dns, calls, replies: [reply(307, { location: '/y' }), reply(200)] })('https://tms.example/p', { method: 'POST', body: '{"a":1}' });
    expect(calls[1]!.method).toBe('POST'); expect(calls[1]!.body).toBe('{"a":1}');
    const loop = Array.from({ length: 10 }, () => reply(302, { location: '/again' }));
    await expect(run({ dns, calls: [], replies: loop })('https://tms.example/loop')).rejects.toThrow(/redirected too many times/);
  });
  it('plain http, and an address with a user name, are refused before anything is resolved; the sandbox switch lets http through outside production only', async () => {
    const log: string[] = []; const dns = dnsOf({ 'tms.example': [PUBLIC], 'sandbox.example': ['127.0.0.1'] }, log);
    await expect(run({ dns, calls: [], replies: [] })('http://tms.example/x')).rejects.toBeInstanceOf(BlockedHost);
    await expect(run({ dns, calls: [], replies: [] })('https://a:b@tms.example/x')).rejects.toBeInstanceOf(BlockedHost);
    expect(log).toEqual([]);
    const sb = { TMS_ALLOW_PRIVATE: '1' } as NodeJS.ProcessEnv;
    const calls: GuardCall[] = [];
    await run({ dns, calls, replies: [reply(200)], env: sb })('http://sandbox.example/x');
    expect(calls[0]!.address).toBe('127.0.0.1');
    await expect(run({ dns, calls: [], replies: [], env: { ...sb, NODE_ENV: 'production' } })('http://sandbox.example/x')).rejects.toBeInstanceOf(BlockedHost);
  });
  it('the production check cannot be hidden by a trimmed environment (the real process environment counts too)', async () => {
    const was = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
    try { await expect(run({ dns: dnsOf({ 'sandbox.example': ['127.0.0.1'] }), calls: [], replies: [], env: { TMS_ALLOW_PRIVATE: '1' } as NodeJS.ProcessEnv })('https://sandbox.example/x')).rejects.toBeInstanceOf(BlockedHost); }
    finally { process.env.NODE_ENV = was; }
  });
  it('the answer body is a real Response; no body for 204/304', async () => {
    const calls: GuardCall[] = [];
    const r = await run({ dns: dnsOf({ 'tms.example': [PUBLIC] }), calls, replies: [reply(204)] })('https://tms.example/x');
    expect(r.status).toBe(204); expect(await r.text()).toBe('');
  });
});
