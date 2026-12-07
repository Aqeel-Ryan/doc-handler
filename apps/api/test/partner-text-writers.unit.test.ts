// No-customer-to-partner, at the source: every write of a mail's text (INSERT INTO rfq_message, or an UPDATE that sets its subject, body or addresses) is found by scanning the code,
// and each must be a listed writer (partner-text-writers.ts). A partner writer is guarded or generated; a customer writer never writes a partner kind. The db test proves the behaviour.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_TEXT_WRITERS, PARTNER_TEXT_DELEGATES, PARTNER_TEXT_WRITERS } from './partner-text-writers.ts';

const root = path.resolve(import.meta.dirname, '../../..');
const files: string[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'reference', '.git', '.results', '.report', '.logs', 'test'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/\.test\.ts$/.test(p)) files.push(p);
  }
})(root);
const rel = (f: string) => path.relative(root, f);
const src = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

/** The function a position sits in: the last top-level function / const, or class method, that starts before it. */
function enclosing(t: string, at: number): string {
  let name = '?';
  for (const m of t.slice(0, at).matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\b|^ {2}(?:async\s+)?(?!(?:if|for|while|switch|return|await|catch|try)\b)(\w+)\s*\([^\n;]*\{\s*$/gm)) name = (m[1] ?? m[2] ?? m[3])!;
  return name;
}
const WRITE = /INSERT INTO rfq_message\b|UPDATE rfq_message\s+SET\s+\$\{|UPDATE rfq_message\s+SET\s+(?:(?!\bWHERE\b)[^;`])*?\b(subject|body|to_addrs|cc_addrs)\s*=/g;
const sites = files.flatMap((f) => { const t = fs.readFileSync(f, 'utf8'); return [...t.matchAll(WRITE)].map((m) => ({ file: rel(f), fn: enclosing(t, m.index!), stmt: t.slice(m.index!, t.indexOf('`', m.index!) > 0 ? t.indexOf('`', m.index!) : m.index! + 400) })); });
const key = (w: { file: string; fn: string }) => `${w.file}#${w.fn}`;

describe('every writer of a mail\'s text is known, and only the guarded ones write to partners', () => {
  it('the scan finds the writers (it is not looking at nothing)', () => {
    expect(sites.length).toBeGreaterThanOrEqual(10);
    expect(sites.map(key)).toContain('packages/sourcing/src/service/chase.ts#chaseTick');
    expect(sites.map(key)).toContain('packages/aqeel/src/service/tools.ts#prepare_reminder');
  });
  it('every place that writes a mail\'s text is in the registry (a new writer must be listed as partner or customer)', () => {
    const known = new Set([...PARTNER_TEXT_WRITERS, ...CUSTOMER_TEXT_WRITERS].map(key));
    expect([...new Set(sites.map(key))].filter((k) => !known.has(k))).toEqual([]);
  });
  it('every listed writer still exists and still writes (the registry does not go stale)', () => {
    const found = new Set(sites.map(key));
    expect([...PARTNER_TEXT_WRITERS, ...CUSTOMER_TEXT_WRITERS].map(key).filter((k) => !found.has(k))).toEqual([]);
  });
  it('a write that names a partner kind is a partner writer; customer writers never write one', () => {
    const partner = new Set(PARTNER_TEXT_WRITERS.map(key));
    expect(sites.filter((s) => /'partner_/.test(s.stmt) && !partner.has(key(s))).map((s) => key(s))).toEqual([]);
  });
  it('a guarded partner writer calls assertNoCustomer before its write; a generated one builds its words with request-text.ts (which reads no row)', () => {
    for (const w of PARTNER_TEXT_WRITERS) {
      const t = src(w.file);
      const start = t.search(new RegExp(`(?:function\\s+${w.fn}\\b|const\\s+${w.fn}\\b)`));
      expect(start, key(w)).toBeGreaterThanOrEqual(0);
      const body = t.slice(start, start + 6000);
      const firstWrite = body.search(w.guard === 'generated' ? /INSERT INTO rfq_message[^`]*'partner_/ : /INSERT INTO rfq_message|UPDATE rfq_message SET\s+(?:(?!\bWHERE\b)[^;`])*?\b(subject|body|to_addrs)\s*=/);
      expect(firstWrite, key(w)).toBeGreaterThan(0);
      if (w.guard === 'guarded') expect((w.fn === 'draftBooking' ? /assertNoCustomerBooking\(/ : /assertNoCustomer\(/).test(body.slice(0, firstWrite)), key(w)).toBe(true);   // only draftBooking may use the booking guard
      if (w.guard === 'generated') expect(/partner(Request|Reminder|Followup|Protection)Message\(/.test(body.slice(0, firstWrite)), key(w)).toBe(true);
    }
    expect(/from\s+['"]@spot\/db['"]|tx\.query|SELECT /.test(src('packages/sourcing/src/service/request-text.ts').replace(/^\s*\/\/.*$/gm, ''))).toBe(false);
  });
  it('the footer (decision 36): every writer that MAKES a draft stores the sender\'s own footer with it (stampFooter), every other one is marked as keeping it or writing no draft', () => {
    for (const w of [...PARTNER_TEXT_WRITERS, ...CUSTOMER_TEXT_WRITERS]) {
      const t = src(w.file);
      const start = t.search(new RegExp(`(?:function\\s+${w.fn}\\b|const\\s+${w.fn}\\b)`));
      if (start < 0 && w.footer !== 'stamps') continue;   // a controller method: it edits words, it makes no draft
      expect(start, key(w)).toBeGreaterThanOrEqual(0);
      const next = t.slice(start + 1).search(/^(?:export\s+)?(?:async\s+)?function\s|^(?:export\s+)?const\s/m);
      const body = t.slice(start, next > 0 ? start + 1 + next : undefined);
      if (w.footer === 'stamps') expect(body.includes('stampFooter('), `${key(w)} makes a draft and must call stampFooter`).toBe(true);
      else expect(body.includes('stampFooter('), `${key(w)} is marked ${w.footer}`).toBe(false);
      expect(['stamps', 'keeps', 'none']).toContain(w.footer);
    }
  });
  it('the delegates write only through the listed writers', () => {
    for (const d of PARTNER_TEXT_DELEGATES) {
      const t = src(d.file);
      const start = t.search(new RegExp(`(?:function\\s+${d.fn}\\b|const\\s+${d.fn}\\b)`));
      expect(start, key(d)).toBeGreaterThanOrEqual(0);
      const next = t.slice(start + 1).search(/^(?:export\s+)?(?:async\s+)?function\s|^(?:export\s+)?const\s/m);
      const body = t.slice(start, next > 0 ? start + 1 + next : undefined);
      for (const v of d.via) expect(body.includes(`${v}(`), `${key(d)} -> ${v}`).toBe(true);
      expect(/INSERT INTO rfq_message|UPDATE rfq_message SET[^`]*\b(subject|body|to_addrs)\s*=/.test(body), key(d)).toBe(false);
    }
  });
  it('the Send route checks every partner kind once more (422 customer_in_partner_message)', () => {
    const t = src('packages/quoting/src/send/prepare.ts');
    // the FOOTER is part of the partner text: the check covers the subject, the body AND the footer's text and HTML (decision 36: the footer block is the user's own words and the no-customer rule still applies to the whole text)
    expect(t).toMatch(/if \(partner\) \{[\s\S]{0,900}assertNoCustomer\(tx, a\.rfqId, \[m\.subject, m\.body, \.\.\.footerText\], \[\.\.\.to, \.\.\.cc\]\)/);
    expect(t).toContain("'customer_in_partner_message'");
    // the booking confirmation is the one kind checked by assertNoCustomerBooking (the Spot-rendered parties block taken out first); every other partner kind by assertNoCustomer itself
    expect(t).toMatch(/assertNoCustomerBooking\(tx, a\.rfqId, \{ subject: m\.subject, body: m\.body, footer: footerText \}/);   // subject and footer plain, only the party names of its own block excepted
  });
});
