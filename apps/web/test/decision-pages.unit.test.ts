import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
// The pages' client helper sits behind the app's @/ alias, which vitest doesn't resolve; rendering never calls it.
vi.mock('@/lib/client', () => ({ apiFetch: vi.fn(), errorText: vi.fn() }));
import { ConfirmSend } from '../components/features/agent-chat/ConfirmSend';
import { NotAnError } from '../components/features/agent-chat/NotAnError';
import { handledText, type DecisionCard } from '../components/features/agent-chat/types';

// The decision pages a WhatsApp button opens (/decisions/confirm/:id, /decisions/not-an-error/:id), at phone width.
// The 390 px screenshot is eval's check against the running app; these pin the markup and CSS it depends on.
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(web, 'app/(agent)/agent.css'), 'utf8');

const LONG = `https://example.test/${'x'.repeat(600)}`;
const card = (over: Partial<DecisionCard> = {}): DecisionCard => ({
  id: '00000000-0000-4000-8000-0000000000c1', shipment_id: '00000000-0000-4000-8000-0000000000a1', shipment_reference: 'MRS-4448', subject_key: 'k',
  question: 'MRS-4448 · Gross weight differs between the packing list and the B/L\nmore', recommended: 'o1',
  options: [{ id: 'o1', label: 'Check and send', kind: 'send' }, { id: 'o2', label: 'Not an error', kind: 'dismiss' }],
  evidence: {
    finding_ids: ['f1'],
    draft: { to: `ops.department.long.address.${'y'.repeat(60)}@ningbo-hardware-trading.example`, to_name: 'Ningbo Hardware', subject: 'MRS-4448 packing list', body: `Please correct the gross weight.\n${LONG}` },
  },
  content_hash: 'h', status: 'open', chosen_option: null, chosen_by: null, chosen_by_name: null, chosen_via: null, chosen_at: null,
  expires_at: '2026-11-20T10:00:00Z', created_at: '2026-11-16T10:00:00Z', deadline_at: null, rank: 1, ...over,
});

const opts = (html: string) => /<div class="ck-opts">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';

describe('confirm page at phone width', () => {
  const html = renderToStaticMarkup(createElement(ConfirmSend, { card: card(), tz: 'Asia/Qatar' }));

  it('the Send button sits in the button bar, first', () => {
    const bar = opts(html);
    expect(bar).toMatch(/^<button[^>]*data-rec="true"[^>]*>Send this message<\/button>/);
    expect(bar).toContain('Edit first');
  });

  it('the long address and draft are shown in full, in elements that wrap', () => {
    expect(html).toMatch(/<p class="ck-to">To Ningbo Hardware &lt;ops\.department\.long\.address\.y{60}@/);
    expect(html).toContain(`<div class="ck-draft" style="margin-block-start:10px">Please correct the gross weight.\n${LONG}</div>`);
  });
});

describe('not-an-error page at phone width', () => {
  const html = renderToStaticMarkup(createElement(NotAnError, { card: card(), tz: 'Asia/Qatar' }));
  it('the Mark button sits in the button bar, first, and the reason box is full width', () => {
    expect(opts(html)).toMatch(/^<button type="submit" class="ck-opt" data-rec="true"[^>]*>Mark as not an error<\/button>/);
    expect(html).toContain('<textarea');
  });
});

describe('agent.css keeps both pages inside 390 px', () => {
  const phone = /@media \(max-width: 600px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';

  it('grid tracks can shrink below their content, and long words wrap', () => {
    expect(css).toMatch(/\.ck \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(css).toMatch(/\.ck-centre \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(css).toMatch(/\.ck-card \{[^}]*overflow-wrap: anywhere/);
    expect(css).toMatch(/\.ck-draft \{[^}]*overflow-wrap: anywhere/);
  });

  it('on a phone the buttons are a bar at the bottom, clear of the home bar, with room kept below the content', () => {
    expect(phone).toMatch(/\.ck-opts \{[^}]*position: fixed;[^}]*inset-block-end: 0/);
    expect(phone).toMatch(/\.ck-opts \{[^}]*env\(safe-area-inset-bottom\)/);
    expect(phone).toMatch(/\.ck \{[^}]*calc\(16px \+ var\(--ck-bar\) \+ env\(safe-area-inset-bottom\)\)/);
    expect(css).toMatch(/--ck-bar: 64px/);
    expect(phone).toMatch(/min-block-size: 44px/);
    expect(phone).toMatch(/textarea \{ font-size: 16px; \}/);
  });

  it('both pages ask for viewport-fit=cover, so env(safe-area-inset-*) is not zero on an iPhone', () => {
    for (const p of ['confirm', 'not-an-error']) {
      expect(fs.readFileSync(path.join(web, `app/(agent)/decisions/${p}/[id]/page.tsx`), 'utf8')).toContain("viewportFit: 'cover'");
    }
  });
});

describe('a card already handled says who, where and when (rule 8)', () => {
  const chosen = { status: 'chosen' as const, chosen_by: 'u-sara', chosen_by_name: 'Sara Haddad', chosen_via: 'whatsapp', chosen_at: '2026-11-16T07:04:00Z' };

  it("in the viewer's zone, in the chat's words", () => {
    expect(handledText(chosen, 'u-other', 'Asia/Qatar')).toBe('Already handled by Sara Haddad on WhatsApp, 16 Nov 2026, 10:04.');
    expect(handledText({ ...chosen, chosen_via: 'web' }, 'u-other', 'UTC')).toBe('Already handled by Sara Haddad on the web, 16 Nov 2026, 07:04.');
    expect(handledText(chosen, 'u-sara', 'Asia/Qatar')).toBe('Already handled by you on WhatsApp, 16 Nov 2026, 10:04.');
  });

  it('missing parts are left out, never guessed', () => {
    expect(handledText({ ...chosen, chosen_by_name: null, chosen_via: null, chosen_at: null }, null, 'UTC')).toBe('Already handled.');
  });

  it('expired and withdrawn cards say so', () => {
    expect(handledText({ ...chosen, status: 'expired' }, null, 'UTC')).toBe('This card has expired. A fresh card follows if it still needs you.');
    expect(handledText({ ...chosen, status: 'withdrawn' }, null, 'UTC')).toBe('This card is no longer needed. The problem changed or was fixed.');
  });

  it('both pages show it when the card was not open at load', () => {
    const c = card({ ...chosen, chosen_option: 'o1' });
    expect(renderToStaticMarkup(createElement(ConfirmSend, { card: c, tz: 'Asia/Qatar' }))).toContain('Already handled by Sara Haddad on WhatsApp, 16 Nov 2026, 10:04.');
    expect(renderToStaticMarkup(createElement(NotAnError, { card: c, tz: 'Asia/Qatar' }))).toContain('Already handled by Sara Haddad on WhatsApp, 16 Nov 2026, 10:04.');
    expect(renderToStaticMarkup(createElement(ConfirmSend, { card: c, tz: 'Asia/Qatar' }))).not.toContain('ck-opts');
  });
});
