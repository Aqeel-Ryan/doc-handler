import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_KINDS, alertKind, alertLine } from '../lib/alerts';

// The alert table says: "a reference and a short line; never a document or an address". A source scan of every place that writes an alert.
const root = path.resolve(__dirname, '../../..');
function sources(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out); else if (/\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = [...fs.readdirSync(path.join(root, 'packages')).flatMap((p) => sources(path.join(root, 'packages', p, 'src'))), ...sources(path.join(root, 'apps/api/src')), ...sources(path.join(root, 'apps/worker/src'))].filter((f) => fs.existsSync(f));
const WRITERS = /INTO alert\b|alertAssignee\(\s*tx|ownerAlert\(\s*tx/g;
const sites: Array<{ file: string; window: string }> = [];
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  if (/async function (alertAssignee|ownerAlert)/.test(s)) { /* the helpers themselves are checked through their callers */ }
  for (const m of s.matchAll(WRITERS)) {
    if (s.slice(Math.max(0, m.index! - 20), m.index!).includes('function ')) continue;
    sites.push({ file: path.relative(root, f), window: s.slice(m.index!, m.index! + 420).split('\n').slice(0, 3).join('\n') });
  }
}

describe('alert text', () => {
  it('finds the places that write alerts', () => { expect(sites.length).toBeGreaterThanOrEqual(10); });
  it('no alert text template holds an @ sign, a customer or a requester, or any address', () => {
    for (const s of sites) {
      const templates = [...s.window.matchAll(/`([^`]*)`/g)].map((m) => m[1]!).filter((t) => !/INSERT INTO|SELECT /.test(t));
      for (const t of templates) {
        expect(t, `${s.file}: ${t}`).not.toContain('@');
        for (const interp of t.matchAll(/\$\{([^}]*)\}/g)) expect(interp[1], `${s.file}: ${t}`).not.toMatch(/customer|requester|email|addr|contact|from_|forwarded/i);
      }
    }
  });
  it('every kind the code writes has a plain-words label and an icon in the web map', () => {
    const kinds = new Set<string>();
    for (const s of sites) {
      for (const m of s.window.matchAll(/INTO alert \([^)]*\) VALUES \(app_current_tenant\(\), \$\d+, '([a-z_]+)'/g)) kinds.add(m[1]!);
      const a = /alertAssignee\(tx,[^,]+,[^,]+,\s*(?:\w+ \? )?'([a-z_]+)'(?: : '([a-z_]+)')?/.exec(s.window);
      if (a) { kinds.add(a[1]!); if (a[2]) kinds.add(a[2]); }
    }
    expect([...kinds].sort()).toEqual(expect.arrayContaining(['chase_exhausted', 'draft_ready', 'mail_on_rfq', 'partner_replied', 'review_open', 'rfq_new', 'rfq_unclaimed']));
    for (const k of kinds) expect(ALERT_KINDS[k], k).toBeTruthy();
    expect(alertKind('sanctions').icon).toBe('shield');
    expect(alertKind('something_new').label).toBe('Alert');
  });
  it('the sentences the server always writes read in Arabic; an unknown line stays as written', () => {
    expect(alertLine('RFQ-2026-0007: a new RFQ for you.', 'en')).toBe('RFQ-2026-0007: a new RFQ for you.');
    expect(alertLine('RFQ-2026-0007: a new RFQ for you.', 'ar')).toMatch(/RFQ-2026-0007.*[؀-ۿ]/);
    expect(alertLine('RFQ-1: Han River has not answered after 2 reminders. Please call.', 'ar')).toContain('Han River');
    expect(alertLine('Something else entirely', 'ar')).toBe('Something else entirely');
    // the lock alert (to the Owner today, to the Admin once that role exists): counted nouns read right in Arabic, the name untouched
    expect(alertLine('Sara: someone made 10 attempts to sign in from 3 sources; none got in and nobody was locked out.', 'ar')).toBe('Sara: قام شخص بـ 10 محاولات لتسجيل الدخول من 3 مصادر؛ لم تنجح أي منها ولم يُقفل أحد.');
    expect(alertLine('Sara: someone made 10 attempts to sign in from 1 source; none got in and nobody was locked out.', 'ar')).toContain('مصدر واحد');
    expect(ALERT_KINDS.account_locked).toBeTruthy();
  });
});
