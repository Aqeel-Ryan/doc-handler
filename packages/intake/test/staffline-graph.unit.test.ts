// The staff line's Graph transport (W3 4.5): its POST follows no redirect, so the line's token can never be carried to another address. Local servers only; no Meta.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GraphStaffTransport } from '../src/staffline/index.ts';

let meta: http.Server, other: http.Server, base = '', otherHits = 0;
beforeAll(async () => {
  other = http.createServer((_req, res) => { otherHits++; res.end('{"messages":[{"id":"wamid.stolen"}]}'); });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  const to = `http://127.0.0.1:${(other.address() as AddressInfo).port}/stolen`;
  meta = http.createServer((req, res) => {
    if (req.url?.includes('redirect')) { res.statusCode = 307; res.setHeader('location', to); return res.end(); }
    res.end('{"messages":[{"id":"wamid.ok"}]}');
  });
  await new Promise<void>((r) => meta.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(meta.address() as AddressInfo).port}`;
});
afterAll(() => { meta.close(); other.close(); });

describe('GraphStaffTransport', () => {
  const msg = { kind: 'text' as const, to: '97455500001', text: 'Linked.' };
  it('sends to Meta and returns its message id', async () => {
    expect(await new GraphStaffTransport(`${base}/v27.0`).send({ phoneNumberId: '5550002', token: 't' }, msg)).toEqual({ wamid: 'wamid.ok' });
  });
  it('a redirect is refused: the token never reaches the other address', async () => {
    await expect(new GraphStaffTransport(`${base}/redirect`).send({ phoneNumberId: '5550002', token: 'secret-token' }, msg)).rejects.toThrow();
    expect(otherHits).toBe(0);
  });
});
