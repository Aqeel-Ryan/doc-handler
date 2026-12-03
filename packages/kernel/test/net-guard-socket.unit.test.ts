import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlockedHost, makeGuardedFetch, type GuardDns } from '../src/net-guard.ts';

/**
 * MARSA-SEC-003: the REAL socket code of the guarded fetch, against a local TLS server with its own certificate (made with openssl for the name tms.test). The guard must connect to the
 * address it checked, say the NAME in SNI and in Host, verify the certificate for that NAME (not for the address), and stop reading at the size cap.
 */
let dir = '', cert = '', key = '', server: https.Server, port = 0;
const seen: Array<{ host: string | undefined; sni: string | false | undefined; url: string | undefined }> = [];
let bigBody = 'x'.repeat(5000);
const dns: GuardDns = { lookup: async () => [{ address: '127.0.0.1', family: 4 }] };      // every name in this test "lives" on loopback
const sandbox = { TMS_ALLOW_PRIVATE: '1' } as NodeJS.ProcessEnv;                          // development switch: loopback is allowed so there is a server to talk to

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marsa-guard-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=tms.test', '-addext', 'subjectAltName=DNS:tms.test'], { stdio: 'ignore' });
  cert = fs.readFileSync(path.join(dir, 'c.pem'), 'utf8'); key = fs.readFileSync(path.join(dir, 'k.pem'), 'utf8');
  server = https.createServer({ key, cert }, (req, res) => {
    seen.push({ host: req.headers.host, sni: (req.socket as tls.TLSSocket & { servername?: string }).servername, url: req.url });
    if (req.url?.startsWith('/big')) { res.setHeader('content-type', 'text/plain'); res.end(bigBody); return; }
    if (req.url?.startsWith('/redirect-away')) { res.statusCode = 302; res.setHeader('location', 'https://tms.test:' + port + '/after'); res.end(); return; }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, auth: req.headers.authorization ?? null }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });

describe('the real transport', () => {
  it('connects to the checked address, sends the name in SNI and Host, verifies the certificate for the name, and returns the body', async () => {
    seen.length = 0;
    const f = makeGuardedFetch({ env: sandbox, dns, ca: cert });
    const res = await f(`https://tms.test:${port}/hello?x=1`, { headers: { authorization: 'Bearer k' } });
    expect(await res.json()).toEqual({ ok: true, auth: 'Bearer k' });
    expect(seen).toEqual([{ host: `tms.test:${port}`, sni: 'tms.test', url: '/hello?x=1' }]);
  });
  it('the certificate is checked for the NAME the company typed: the same server under another name is refused, whatever address it is on', async () => {
    const f = makeGuardedFetch({ env: sandbox, dns, ca: cert });
    await expect(f(`https://other.test:${port}/`)).rejects.toThrow(/altname|certificate|hostname/i);
    // and without the test authority it is not trusted at all
    await expect(makeGuardedFetch({ env: sandbox, dns })(`https://tms.test:${port}/`)).rejects.toThrow(/self[- ]signed|certificate/i);
  });
  it('the answer is cut off at the size cap', async () => {
    bigBody = 'y'.repeat(50_000);
    await expect(makeGuardedFetch({ env: sandbox, dns, ca: cert, maxBytes: 1000 })(`https://tms.test:${port}/big`)).rejects.toBeInstanceOf(BlockedHost);
    expect((await makeGuardedFetch({ env: sandbox, dns, ca: cert, maxBytes: 100_000 })(`https://tms.test:${port}/big`)).status).toBe(200);
  });
  it('a redirect is followed by the real transport to the same origin, with the key; a redirect that leaves the origin would lose it', async () => {
    const f = makeGuardedFetch({ env: sandbox, dns, ca: cert });
    const res = await f(`https://tms.test:${port}/redirect-away`, { headers: { authorization: 'Bearer k' } });
    expect(await res.json()).toEqual({ ok: true, auth: 'Bearer k' });
  });
  it('production does not talk to a loopback server even with the sandbox switch, and never connects', async () => {
    seen.length = 0;
    await expect(makeGuardedFetch({ env: { ...sandbox, NODE_ENV: 'production' } as NodeJS.ProcessEnv, dns, ca: cert })(`https://tms.test:${port}/hello`)).rejects.toBeInstanceOf(BlockedHost);
    await expect(makeGuardedFetch({ env: { ...sandbox, NODE_ENV: 'Production ' } as NodeJS.ProcessEnv, dns, ca: cert })(`https://tms.test:${port}/hello`)).rejects.toBeInstanceOf(BlockedHost);
    expect(seen).toHaveLength(0);
  });
});
