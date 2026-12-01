import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Brief rule 1: no outbound adapter runs without an approval record. Proven structurally, so a new adapter that skips
 * the ApprovalGate fails CI:
 *   - every outbound method listed in ADAPTERS takes a grant and calls requireGrant() before anything else;
 *   - every call to one of them passes a variable named `grant` as its first argument;
 *   - requireGrant is the only way to get past, and ApprovalGrant has no public constructor (kernel unit test).
 * To add an adapter (TMS push, customs filing, chat to a customer...): add it here in the same change.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

const ADAPTERS: Array<{ file: string; method: string }> = [
  { file: 'packages/mail/src/google.ts', method: 'sendRaw' },
  { file: 'packages/mail/src/send-door.ts', method: 'sendRaw' },
  // TMS push (Bookings): every adapter class takes the grant first.
  { file: 'packages/module-workflow/src/bookings/tms.ts', method: 'pushBooking' },
  // Port pre-notification (Phase 5): every port adapter takes the grant first.
  { file: 'packages/module-tracking/src/port.ts', method: 'prenotify' },
];

function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('every outbound adapter requires an approval grant', () => {
  for (const a of ADAPTERS) {
    it(`${a.file}: ${a.method}(grant, ...) calls requireGrant first`, () => {
      const text = read(a.file);
      const starts = [...text.matchAll(new RegExp(`async ${a.method}\\(`, 'g'))].map((m) => m.index!);
      expect(starts.length).toBeGreaterThan(0);
      for (const i of starts) {
        const body = text.slice(i, i + 700);
        expect(body).toMatch(new RegExp(`^async ${a.method}\\(grant: ApprovalGrant`));
        const guard = body.indexOf('requireGrant(grant');
        expect(guard).toBeGreaterThan(0);
        // nothing that does work (await / new / fetch) may come before the guard
        expect(body.slice(0, guard)).not.toMatch(/\bawait\b|\bfetch\(|\bnew [A-Z]/);
      }
    });
  }

  it('every call site passes a grant first', () => {
    const calls: string[] = [];
    for (const f of ['packages', 'apps', 'tools'].flatMap((d) => sources(path.join(root, d)))) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/\.(sendRaw|pushBooking|prenotify)\(([^,)]*)/g)) {
        if (m[2]!.trim() !== 'grant') calls.push(`${path.relative(root, f)}: ${m[1]}(${m[2]})`);
      }
    }
    expect(calls).toEqual([]);
  });
});

/**
 * Chat channels. Replies to a person who just wrote, and alerts to a person's own linked chat, are 'person' sends from the Channels layer. A send to
 * anyone else is 'external': the WhatsApp adapter demands an ApprovalGate grant for it, and the Telegram adapter refuses it outright (internal only).
 * Nothing in production code builds an external chat send yet; to add one, change this test in the same commit so the gate is looked at.
 */
describe('chat channels and the approval gate', () => {
  it('the WhatsApp adapter demands a grant for an outside party before it touches the network', () => {
    const t = read('packages/channels/src/whatsapp.ts');
    const send = t.slice(t.indexOf('async send('));
    expect(send.indexOf("requireGrant(authority.grant, ['whatsapp_external'")).toBeGreaterThan(0);
    expect(send.indexOf("requireGrant(authority.grant")).toBeLessThan(send.indexOf('this.http.request'));
  });
  it('the Telegram adapter refuses anyone but the person, whatever the grant', () => {
    const t = read('packages/channels/src/telegram.ts');
    const send = t.slice(t.indexOf('async send('));
    expect(send.indexOf("authority.audience !== 'person'")).toBeGreaterThan(0);
    expect(send.indexOf("authority.audience !== 'person'")).toBeLessThan(send.indexOf('this.http.request'));
  });
  it('the only external chat send is the customer one, which takes a grant; only the Channels layer calls an adapter\'s send', () => {
    const external: string[] = [];
    const senders: string[] = [];
    let customer = '';
    for (const f of ['packages', 'apps'].flatMap((d) => sources(path.join(root, d)))) {
      const rel = path.relative(root, f);
      const text = fs.readFileSync(f, 'utf8');
      if (/audience:\s*'external'/.test(text) && rel !== 'packages/channels/src/types.ts') external.push(rel);
      if (/\badapter\.send\(/.test(text) && rel === 'packages/channels/src/customer.ts') customer = text;
      if (/\badapter\.send\(/.test(text)) senders.push(rel);
    }
    // The one place a customer is messaged: it must take an ApprovalGrant, and the route that calls it must mint one (customer_notification) before it sends.
    expect(external).toEqual(['packages/channels/src/customer.ts']);
    expect(customer).toMatch(/sendToCustomer\([^)]*grant: ApprovalGrant\)/);
    expect(customer).toMatch(/audience: 'external', grant/);
    const route = fs.readFileSync(path.join(root, 'apps/api/src/modules/send/send.controller.ts'), 'utf8');
    expect(route.indexOf("this.grant(req, 'customer_notification'")).toBeGreaterThan(0);
    expect(route.indexOf("this.grant(req, 'customer_notification'")).toBeLessThan(route.indexOf('sendToCustomer(adapter'));
    expect(route.indexOf('customerSendingOn()')).toBeLessThan(route.indexOf("this.grant(req, 'customer_notification'"));
    expect(senders).toEqual(['packages/channels/src/customer.ts', 'packages/channels/src/deliver.ts']);
  });
  it('every ApprovalGate built for production use passes the sanctions guard, so an open sanctions hit blocks that path', () => {
    const missing: string[] = [];
    for (const f of sources(path.join(root, 'apps/api/src'))) {
      const text = fs.readFileSync(f, 'utf8');
      for (const m of text.matchAll(/new ApprovalGate\(([^;]*?)\)\.(?:approveAndConsume|request|approve|consume)/g)) if (!/sanctionsGuard\(/.test(m[1]!)) missing.push(path.relative(root, f));
    }
    expect(missing).toEqual([]);
  });
});
