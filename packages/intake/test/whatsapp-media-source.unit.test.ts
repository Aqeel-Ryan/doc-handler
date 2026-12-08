// GraphMediaSource, hardened in round 4.5 (REVIEW-LATER 4.3 W3, 3rd pass): the line's token goes only to Meta's file hosts (the stand-in's host only outside production, by WA_MEDIA_HOSTS), no redirect is
// followed, a declared size over the cap is refused before a byte is read, and the body is read as a stream and cut off at the cap. Runs against the Meta stand-in and a small hostile server; no Meta.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GraphMediaSource, graphBase, mediaHostAllowed, MediaTooLarge, MEDIA_CAP_BYTES } from '../src/whatsapp/index.ts';
import { startMetaStandin, type MetaStandin } from '../../../tools/dev/meta-standin/server.ts';
import { standin } from '../../../tools/dev/meta-standin/client.ts';

const LINE = { phoneNumberId: '5550101', wabaId: '6660101', token: 'standin-token-media-0123456789', appSecret: 'standinsecretmedia01' };
let s: MetaStandin;
let evil: http.Server, evilUrl = '';
const asked: string[] = [];
beforeAll(async () => {
  s = await startMetaStandin();
  await standin(s.url).line({ ...LINE, webhookUrl: null });
  // a server that plays Meta's lookup but answers with addresses it should not: another host, a redirect, a lying or missing Content-Length
  evil = http.createServer((req, res) => {
    asked.push(`${req.url} ${req.headers.authorization ?? ''}`);
    const u = new URL(req.url ?? '/', 'http://x');
    const self = `http://${req.headers.host}`;
    if (u.pathname.endsWith('/to-other')) return res.end(JSON.stringify({ url: `http://127.0.0.2:1/file`, mime_type: 'image/jpeg' }));
    if (u.pathname.endsWith('/to-redirect')) return res.end(JSON.stringify({ url: `${self}/redirect`, mime_type: 'image/jpeg' }));
    if (u.pathname.endsWith('/declared-big')) return res.end(JSON.stringify({ url: `${self}/small`, mime_type: 'image/jpeg', file_size: String(MEDIA_CAP_BYTES('image') + 1) }));
    if (u.pathname.endsWith('/length-big')) return res.end(JSON.stringify({ url: `${self}/length-big-file`, mime_type: 'image/jpeg' }));
    if (u.pathname.endsWith('/stream-big')) return res.end(JSON.stringify({ url: `${self}/stream-big-file`, mime_type: 'image/jpeg' }));
    if (u.pathname === '/redirect') { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.2:1/stolen'); return res.end(); }
    if (u.pathname === '/small') return res.end(Buffer.alloc(10));
    if (u.pathname === '/length-big-file') { res.setHeader('content-length', String(5000)); return res.end(Buffer.alloc(5000)); }
    if (u.pathname === '/stream-big-file') { res.setHeader('transfer-encoding', 'chunked'); let i = 0; const t = setInterval(() => { if (res.destroyed || ++i > 100) { clearInterval(t); if (!res.destroyed) res.end(); return; } res.write(Buffer.alloc(1000)); }, 3); return; }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => evil.listen(0, '127.0.0.1', r));
  evilUrl = `http://127.0.0.1:${(evil.address() as AddressInfo).port}`;
});
afterAll(async () => { await s.close(); evil.close(); });

const env = (o: Record<string, string>) => ({ NODE_ENV: 'test', ...o }) as NodeJS.ProcessEnv;

describe('the Graph address and the file hosts', () => {
  it('production always talks to graph.facebook.com: WA_GRAPH_BASE is ignored there', () => {
    expect(graphBase(env({}))).toBe('https://graph.facebook.com/v27.0');
    expect(graphBase(env({ WA_GRAPH_VERSION: 'v28.0' }))).toBe('https://graph.facebook.com/v28.0');
    expect(graphBase(env({ WA_GRAPH_BASE: 'http://127.0.0.1:9/v27.0' }))).toBe('http://127.0.0.1:9/v27.0');
    expect(graphBase({ NODE_ENV: 'production', WA_GRAPH_BASE: 'http://127.0.0.1:9/v27.0' } as NodeJS.ProcessEnv)).toBe('https://graph.facebook.com/v27.0');
  });
  it('only Meta\'s lookaside host by default (https only); the stand-in\'s host only when named and never in production; no other Meta-looking trick passes', () => {
    expect(mediaHostAllowed('https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', env({}))).toBe(true);
    expect(mediaHostAllowed('http://lookaside.fbsbx.com/x', env({}))).toBe(false);
    expect(mediaHostAllowed('https://lookaside.fbsbx.com.evil.example/x', env({}))).toBe(false);
    expect(mediaHostAllowed('https://user:pw@lookaside.fbsbx.com/x', env({}))).toBe(false);
    expect(mediaHostAllowed(`${s.url}/whatsapp_business/attachments/`, env({}))).toBe(false);
    expect(mediaHostAllowed(`${s.url}/whatsapp_business/attachments/`, env({ WA_MEDIA_HOSTS: s.host }))).toBe(true);
    expect(mediaHostAllowed(`${s.url}/whatsapp_business/attachments/`, { NODE_ENV: 'production', WA_MEDIA_HOSTS: s.host } as NodeJS.ProcessEnv)).toBe(false);
    expect(mediaHostAllowed('https://media.fbcdn.net/x', { NODE_ENV: 'production', WA_MEDIA_HOSTS: 'media.fbcdn.net' } as NodeJS.ProcessEnv)).toBe(true);
    expect(mediaHostAllowed('https://files.example.com/x', { NODE_ENV: 'production', WA_MEDIA_HOSTS: 'files.example.com' } as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('downloading a file from the stand-in', () => {
  it('a photo: the lookup with the token, then the short-lived address on the stand-in\'s host, the bytes as sent', async () => {
    const st = standin(s.url);
    const { mediaId } = await st.inbound({ phoneNumberId: LINE.phoneNumberId, from: '97455501001', type: 'image', file: 'photo' });
    const src = new GraphMediaSource(env({ WA_GRAPH_BASE: s.graph, WA_MEDIA_HOSTS: s.host }));
    const got = await src.fetch({ phoneNumberId: LINE.phoneNumberId, token: LINE.token }, mediaId!, MEDIA_CAP_BYTES('image'));
    expect(got.mime).toBe('image/jpeg');
    expect(got.bytes[0]).toBe(0xff);
    // the same file without the stand-in's host on the list: the token is not sent to it
    await expect(new GraphMediaSource(env({ WA_GRAPH_BASE: s.graph })).fetch({ phoneNumberId: LINE.phoneNumberId, token: LINE.token }, mediaId!, 1 << 20)).rejects.toThrow(/file hosts/);
    // a wrong token: Meta's 401
    await expect(src.fetch({ phoneNumberId: LINE.phoneNumberId, token: 'wrong-token-0123456789' }, mediaId!, 1 << 20)).rejects.toThrow(/401/);
    // over the cap by Meta's declared size: refused before the download
    await expect(src.fetch({ phoneNumberId: LINE.phoneNumberId, token: LINE.token }, mediaId!, 10)).rejects.toBeInstanceOf(MediaTooLarge);
  });
  it('an expired address is refused by the stand-in (Meta\'s 5 minutes)', async () => {
    const short = await startMetaStandin({ mediaTtlSeconds: 0 });
    try {
      await standin(short.url).line({ ...LINE, webhookUrl: null });
      const { mediaId } = await standin(short.url).inbound({ phoneNumberId: LINE.phoneNumberId, from: '97455501002', type: 'document', file: 'pdf' });
      await new Promise((r) => setTimeout(r, 5));
      await expect(new GraphMediaSource(env({ WA_GRAPH_BASE: short.graph, WA_MEDIA_HOSTS: short.host })).fetch({ phoneNumberId: LINE.phoneNumberId, token: LINE.token }, mediaId!, 1 << 20)).rejects.toThrow(/404/);
    } finally { await short.close(); }
  });
});

describe('a lookup that answers what it should not', () => {
  const src = () => new GraphMediaSource(env({ WA_GRAPH_BASE: evilUrl, WA_MEDIA_HOSTS: evilUrl.replace('http://', '') }));
  const line = { phoneNumberId: '5550101', token: 'secret-token-never-elsewhere' };
  it('an address on another host: the token is not sent there', async () => {
    asked.length = 0;
    await expect(src().fetch(line, 'to-other', 1000)).rejects.toThrow(/file hosts/);
    expect(asked).toHaveLength(1);   // only the lookup
  });
  it('a redirect is not followed', async () => {
    await expect(src().fetch(line, 'to-redirect', 1000)).rejects.toThrow();
  });
  it('Meta\'s declared size over the cap: refused before the download', async () => {
    asked.length = 0;
    await expect(src().fetch(line, 'declared-big', MEDIA_CAP_BYTES('image'))).rejects.toBeInstanceOf(MediaTooLarge);
    expect(asked).toHaveLength(1);
  });
  it('a Content-Length over the cap: refused before the body is read', async () => {
    await expect(src().fetch(line, 'length-big', 1000)).rejects.toBeInstanceOf(MediaTooLarge);
  });
  it('no Content-Length (chunked): cut off while streaming the moment it passes the cap', async () => {
    const e = await src().fetch(line, 'stream-big', 2500).catch((x) => x);
    expect(e).toBeInstanceOf(MediaTooLarge);
    expect((e as MediaTooLarge).size).toBeLessThanOrEqual(3500);
  });
  it('an id that is not one of Meta\'s is refused before any call', async () => {
    asked.length = 0;
    await expect(src().fetch(line, '../../me', 1000)).rejects.toThrow(/not a media id/);
    expect(asked).toHaveLength(0);
  });
});
