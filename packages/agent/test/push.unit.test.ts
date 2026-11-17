import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { wordingProblems } from '../src/cards.ts';
import { replyNotice } from '../src/build.ts';
import { allRead, darkPhotoLines, pushDecision, PUSH_EXPIRY_MS, windowOpen, type ReadDoc } from '../src/push.ts';

// CHAT5: the push loop. Its decisions are pure; its reach is checked by walking the imports, so it can never get to a
// path that sends to someone outside the company (D-35; eval's no-auto-send check runs on top of this).

const now = new Date('2026-11-16T10:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const doc = (over: Partial<ReadDoc> = {}): ReadDoc =>
  ({ documentId: 'd1', docType: 'packing_list', filename: 'PL-44482.pdf', mimeType: 'application/pdf', status: 'review', noText: false, ...over });

describe('when a batch’s snapshot goes', () => {
  it('only once every filed document has been read', () => {
    expect(allRead([doc(), doc({ status: 'applied' }), doc({ status: 'triage' })])).toBe(true);
    expect(allRead([doc(), doc({ status: 'extracting' })])).toBe(false);
    expect(allRead([doc({ status: 'received' })])).toBe(false);
    expect(allRead([])).toBe(false);
  });

  it('inside the window it is sent; outside it waits; after 24 hours it is dropped as expired; with its marker, never again', () => {
    const base = { done: false, ready: true, window: true, since: ago(60_000), now };
    expect(pushDecision(base)).toBe('send');
    expect(pushDecision({ ...base, window: false })).toBe('wait');
    expect(pushDecision({ ...base, ready: false })).toBe('wait');
    expect(pushDecision({ ...base, window: false, since: ago(PUSH_EXPIRY_MS) })).toBe('expire');
    expect(pushDecision({ ...base, ready: false, since: ago(PUSH_EXPIRY_MS + 1) })).toBe('expire');
    expect(pushDecision({ ...base, done: true })).toBe('done');
  });

  it('the 24-hour window: WhatsApp from the person’s last message; the simulator has none', () => {
    expect(windowOpen({ kind: 'whatsapp', last_inbound_at: ago(3_600_000) }, now)).toBe(true);
    expect(windowOpen({ kind: 'whatsapp', last_inbound_at: ago(25 * 3_600_000) }, now)).toBe(false);
    expect(windowOpen({ kind: 'whatsapp', last_inbound_at: null }, now)).toBe(false);
    expect(windowOpen({ kind: 'whatsapp_sim', last_inbound_at: null }, now)).toBe(true);
  });

  it('Telegram has no window: always open, even with no message from the person or an old one', () => {
    expect(windowOpen({ kind: 'telegram', last_inbound_at: null }, now)).toBe(true);
    expect(windowOpen({ kind: 'telegram', last_inbound_at: ago(30 * 24 * 3_600_000) }, now)).toBe(true);
  });
});

describe('a photo too dark to read', () => {
  it('gets one line before the snapshot, reference first', () => {
    const docs = [doc({ docType: 'delivery_order', mimeType: 'image/jpeg', noText: true, filename: 'IMG_0042.jpg' }), doc()];
    expect(darkPhotoLines('MRS-4448', docs)).toEqual(['MRS-4448 · Photo of the delivery order is too dark to read. Send a clearer photo or a PDF.']);
  });

  it('a photo with no type yet is named by its file', () => {
    expect(darkPhotoLines('MRS-4448', [doc({ docType: null, mimeType: 'image/png', noText: true, filename: 'photo-1a2b3c4d.png' })]))
      .toEqual(['MRS-4448 · Photo “photo-1a2b3c4d.png” is too dark to read. Send a clearer photo or a PDF.']);
  });

  it('a scanned PDF with no text, or a readable photo, gets none', () => {
    expect(darkPhotoLines('MRS-4448', [doc({ noText: true }), doc({ mimeType: 'image/jpeg' })])).toEqual([]);
  });

  it('passes the wording rules', () => {
    for (const t of darkPhotoLines('MRS-4448', [doc({ docType: 'delivery_order', mimeType: 'image/jpeg', noText: true }), doc({ docType: null, mimeType: 'image/png', noText: true })])) {
      expect(wordingProblems(t)).toEqual([]);
    }
  });
});

describe('a labelled reply becomes one notice to the case owner', () => {
  it('in corrections’ words (replyNoticeFor builds it from the audit entry)', () => {
    expect(replyNotice({ reference: 'MRS-4448', partyName: 'Ningbo Hardware', partyRole: 'shipper', docType: 'packing_list', label: 'will_send_later' }))
      .toBe('MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later.');
  });

  it('like every once-only message: inside the window, else waits, then expires', () => {
    expect(pushDecision({ done: false, ready: true, window: true, since: ago(1_000), now })).toBe('send');
    expect(pushDecision({ done: false, ready: true, window: false, since: ago(PUSH_EXPIRY_MS - 1), now })).toBe('wait');
    expect(pushDecision({ done: false, ready: true, window: false, since: ago(PUSH_EXPIRY_MS), now })).toBe('expire');
  });
});

// ───────────────────────── no path to an outside send ─────────────────────────

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Every file reachable from the entry points through relative and @marsa/* imports (package.json exports). */
function reachable(entries: string[]): string[] {
  const pkgs = new Map<string, { dir: string; exports: Record<string, unknown> | string }>();
  for (const base of ['packages', 'apps']) for (const d of fs.readdirSync(path.join(ROOT, base))) {
    const pj = path.join(ROOT, base, d, 'package.json');
    if (!fs.existsSync(pj)) continue;
    const j = JSON.parse(fs.readFileSync(pj, 'utf8')) as { name: string; exports?: Record<string, unknown> | string };
    pkgs.set(j.name, { dir: path.join(ROOT, base, d), exports: j.exports ?? {} });
  }
  const seen = new Set<string>();
  const stack = entries.map((f) => path.join(ROOT, f));
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|^import\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1] ?? m[2] ?? m[3]!;
      let target: string | null = null;
      if (spec.startsWith('.')) target = path.resolve(path.dirname(f), spec);
      else if (spec.startsWith('@marsa/')) {
        const [, name, ...rest] = spec.split('/');
        const p = pkgs.get(`@marsa/${name}`);
        if (!p) throw new Error(`unknown workspace package in ${f}: ${spec}`);
        const e = typeof p.exports === 'string' ? p.exports : p.exports[rest.length ? `./${rest.join('/')}` : '.'];
        const rel = typeof e === 'string' ? e : (e as { import?: string; default?: string } | undefined)?.import ?? (e as { default?: string } | undefined)?.default;
        if (!rel) throw new Error(`no export for ${spec} (from ${f})`);
        target = path.join(p.dir, rel);
      }
      if (target && fs.existsSync(target) && fs.statSync(target).isFile()) stack.push(target);
    }
  }
  return [...seen].map((f) => path.relative(ROOT, f).split(path.sep).join('/')).sort();
}

describe('the push loop cannot reach an outside send (no-auto-send)', () => {
  const files = reachable(['apps/worker/src/chat-push.ts', 'packages/agent/src/push.ts']);

  it('the walk sees the loop and what it really uses (so it cannot pass empty)', () => {
    for (const f of ['apps/worker/src/chat-push.ts', 'packages/agent/src/push.ts', 'packages/agent/src/chat.ts', 'packages/channels/src/whatsapp-cloud.ts', 'packages/module-consistency/src/ingest/upload.ts']) {
      expect(files).toContain(f);
    }
  });

  it('no path reaches the API, the outbound send or any mail code', () => {
    expect(files.filter((f) => f.startsWith('apps/api/') || f.includes('/send/') || /outbound\.ts$/.test(f))).toEqual([]);
    expect(files.filter((f) => f.startsWith('packages/mail/'))).toEqual([]);
  });

  it('nothing reached sends mail or writes an outbound message', () => {
    const sends = files.filter((f) => /nodemailer|sendMail\(|INSERT INTO outbound_message/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    expect(sends).toEqual([]);
  });

  it('chat-push.ts imports no mail at all', () => {
    const src = fs.readFileSync(path.join(ROOT, 'apps/worker/src/chat-push.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]@marsa\/mail/);
    expect(src).not.toMatch(/from\s+['"][^'"]*(apps\/api|outbound)[^'"]*['"]/);
  });
});
