import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  closedProbe, quickTunnelUrl, summary, verdictLine, WEBHOOK_PATH, webhookAllowed, webhookProbe, webProbe,
} from '../../../tools/scripts/wa-tunnel-lib';

// pnpm wa:tunnel (tools/scripts/wa-tunnel.ts): the pure parts, without cloudflared or a network.
const controller = path.resolve(__dirname, '../../api/src/modules/whatsapp/whatsapp.controller.ts');

describe('wa:tunnel webhook allowlist', () => {
  it('is the API route itself: @Controller in apps/api/src/modules/whatsapp, with its GET and POST', () => {
    const src = fs.readFileSync(controller, 'utf8');
    const route = /@Controller\('([^']+)'\)/.exec(src)?.[1];
    expect(`/${route}`).toBe(WEBHOOK_PATH);
    // Both handlers sit on the controller path itself (no sub-path), so the proxy passes exactly that path.
    expect(src).toMatch(/@Get\(\)/);
    expect(src).toMatch(/@Post\(\)/);
    expect(src).not.toMatch(/@(Get|Post|Put|Patch|Delete)\('/);
  });

  it("passes Meta's verification GET and its POSTs on the webhook path, with a query string", () => {
    expect(webhookAllowed('GET', `${WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`)).toBe(true);
    expect(webhookAllowed('POST', WEBHOOK_PATH)).toBe(true);
  });

  it('refuses every other path, method and spelling', () => {
    for (const url of ['/', '/me', '/auth/sign-in', '/agent/sim/inbound', '/webhooks', '/webhooks/whatsapp/', '/webhooks/whatsapp/x',
      '/webhooks/whatsappx', '/webhooks/whatsapp/../../me', '/webhooks/./whatsapp', '/webhooks/whats%61pp', '//webhooks/whatsapp',
      'http://127.0.0.1:4000/webhooks/whatsapp', 'webhooks/whatsapp', '']) {
      expect(webhookAllowed('GET', url), url).toBe(false);
      expect(webhookAllowed('POST', url), url).toBe(false);
    }
    for (const m of ['PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD', undefined]) expect(webhookAllowed(m, WEBHOOK_PATH), String(m)).toBe(false);
    expect(webhookAllowed('GET', undefined)).toBe(false);
  });
});

describe('wa:tunnel reads the quick tunnel address', () => {
  it("finds it in cloudflared's box, lower-cased", () => {
    const out = [
      '2026-11-16T12:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...',
      '2026-11-16T12:00:01Z INF +--------------------------------------------------------------------------------------------+',
      '2026-11-16T12:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |',
      '2026-11-16T12:00:01Z INF |  https://Gentle-River-Paper-Lamp.trycloudflare.com                                         |',
    ].join('\n');
    expect(quickTunnelUrl(out)).toBe('https://gentle-river-paper-lamp.trycloudflare.com');
  });

  it("nothing before the tunnel is up, and never cloudflared's own service named in an error", () => {
    expect(quickTunnelUrl('INF Requesting new quick Tunnel on trycloudflare.com...')).toBeNull();
    expect(quickTunnelUrl('ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": dial tcp: lookup failed')).toBeNull();
    expect(quickTunnelUrl('see https://abc.trycloudflare.com/path')).toBeNull();
  });
});

describe('wa:tunnel checks from the outside', () => {
  it('webhook: 403 to a wrong token is ready, 404 means WhatsApp is not configured, 200 is a fault', () => {
    expect(webhookProbe(403).level).toBe('pass');
    expect(webhookProbe(404)).toMatchObject({ level: 'warn', text: expect.stringContaining('WHATSAPP_*') });
    expect(webhookProbe(200).level).toBe('FAIL');
    expect(webhookProbe(502).level).toBe('FAIL');
    expect(webhookProbe(null).level).toBe('FAIL');
  });

  it('other API paths must answer 404 through the webhook tunnel', () => {
    expect(closedProbe(404).level).toBe('pass');
    expect(closedProbe(200)).toMatchObject({ level: 'FAIL', text: expect.stringContaining('Ctrl+C') });
    expect(closedProbe(null).level).toBe('FAIL');
  });

  it('web: the sign-in page answers 200', () => {
    expect(webProbe(200).level).toBe('pass');
    expect(webProbe(500).level).toBe('FAIL');
    expect(webProbe(null).level).toBe('FAIL');
    expect(verdictLine(webProbe(200))).toBe('  pass  the web app opens through its tunnel (sign-in page)');
  });
});

describe('wa:tunnel printout', () => {
  it('gives the callback URL for Meta and the two .env.local lines, and nothing secret', () => {
    const out = summary('https://a-b.trycloudflare.com', 'https://c-d.trycloudflare.com').join('\n');
    expect(out).toContain('Meta callback URL   https://a-b.trycloudflare.com/webhooks/whatsapp');
    expect(out).toContain('  WEB_ORIGIN=https://c-d.trycloudflare.com');
    expect(out).toContain('  TRUSTED_ORIGINS=https://c-d.trycloudflare.com');
    expect(out).not.toMatch(/WHATSAPP_|token|secret/i);
  });
});
