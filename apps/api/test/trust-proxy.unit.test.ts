import { createRequire } from 'node:module';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { trustProxySetting } from '../src/trust-proxy.ts';

// express is a dependency of @nestjs/platform-express, so it is found from there (as in app.module.ts).
const express = createRequire(createRequire(import.meta.url).resolve('@nestjs/platform-express'))('express') as () => { set(k: string, v: unknown): void; get(p: string, h: (req: { ip: string }, res: { send(s: string): void }) => void): void; listen(p: number, cb: () => void): http.Server };

function clientSeenBy(setting: string | undefined, xff: string): Promise<string> {
  const app = express();
  app.set('trust proxy', trustProxySetting(setting));
  app.get('/', (req, res) => res.send(req.ip));
  return new Promise((resolve, reject) => {
    const server = app.listen(0, () => {
      const port = (server.address() as AddressInfo).port;
      http.get({ port, host: '127.0.0.1', headers: { 'x-forwarded-for': xff } }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { server.close(); resolve(b); }); }).on('error', reject);
    });
  });
}

describe('trustProxySetting', () => {
  it('defaults to loopback; a number is a hop count; other text goes to Express as is', () => {
    expect(trustProxySetting(undefined)).toBe('loopback');
    expect(trustProxySetting('  ')).toBe('loopback');
    expect(trustProxySetting('2')).toBe(2);
    expect(trustProxySetting('0')).toBe(0);
    expect(trustProxySetting('10.0.0.0/8')).toBe('10.0.0.0/8');
  });
  it('default: behind a loopback proxy the client is the last address it forwarded', async () => {
    expect(await clientSeenBy(undefined, '6.6.6.6, 203.0.113.9')).toBe('203.0.113.9');
  });
  it('two hops: the front end and the web service are skipped, the client is kept, what the browser forged stays to the left', async () => {
    // socket (loopback here, Google's front end on Cloud Run) + the last address (the web service) are trusted; the one before them is the client
    expect(await clientSeenBy('2', '6.6.6.6, 203.0.113.9, 34.1.1.1')).toBe('203.0.113.9');
  });
});
