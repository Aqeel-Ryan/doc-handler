import { describe, expect, it } from 'vitest';
import { publicOrigin } from '../lib/public-origin';

/**
 * publicOrigin decides where the middleware sends someone to sign in. The headers below are what Next dev hands the
 * middleware: it fills any missing x-forwarded-host/-port/-proto itself (next/dist/server/base-server.js), with its
 * own listening port as x-forwarded-port.
 */
const req = (headers: Record<string, string>, local = 'http://localhost:3000/decisions/confirm/abc') =>
  ({ headers: new Headers(headers), nextUrl: new URL(local) }) as Parameters<typeof publicOrigin>[0];

const TUNNEL = 'homeless-guys-ericsson-instruction.trycloudflare.com';

describe('publicOrigin', () => {
  it('a cloudflared quick tunnel: the tunnel address, never with Next\'s own port 3000', () => {
    // cloudflared sends Host and X-Forwarded-Proto but no X-Forwarded-Port; Next adds its own.
    const r = req({ host: TUNNEL, 'x-forwarded-host': TUNNEL, 'x-forwarded-proto': 'https', 'x-forwarded-port': '3000' });
    expect(publicOrigin(r)).toBe(`https://${TUNNEL}`);
  });

  it('a worktree on another web port behind the tunnel: still no port', () => {
    const r = req({ host: TUNNEL, 'x-forwarded-host': TUNNEL, 'x-forwarded-proto': 'https', 'x-forwarded-port': '3010' }, 'http://localhost:3010/');
    expect(publicOrigin(r)).toBe(`https://${TUNNEL}`);
  });

  it('an https proxy on an unusual port keeps the port it put in Host', () => {
    const r = req({ host: 'dev.example.com:8443', 'x-forwarded-proto': 'https', 'x-forwarded-port': '3000' });
    expect(publicOrigin(r)).toBe('https://dev.example.com:8443');
  });

  it('localhost: the host with its port, as the browser used it', () => {
    const r = req({ host: 'localhost:3000', 'x-forwarded-host': 'localhost:3000', 'x-forwarded-proto': 'http', 'x-forwarded-port': '3000' });
    expect(publicOrigin(r)).toBe('http://localhost:3000');
  });

  it('plain http with the port only in x-forwarded-port (LAN on the same Wi-Fi): the port is kept', () => {
    const r = req({ host: '10.0.0.12', 'x-forwarded-host': '10.0.0.12', 'x-forwarded-proto': 'http', 'x-forwarded-port': '3000' });
    expect(publicOrigin(r)).toBe('http://10.0.0.12:3000');
  });

  it('the first value of a forwarded list wins', () => {
    const r = req({ 'x-forwarded-host': `${TUNNEL}, localhost:3000`, 'x-forwarded-proto': 'https, http', 'x-forwarded-port': '3000' });
    expect(publicOrigin(r)).toBe(`https://${TUNNEL}`);
  });

  it('no forwarded headers: the local URL', () => {
    expect(publicOrigin(req({}))).toBe('http://localhost:3000');
  });
});
