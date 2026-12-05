import { describe, expect, it } from 'vitest';
import { BODY_RULES, SORT_RULES, sortMail, type SortFacts, type SortLookups, type SortResult } from '../src/sort/index.ts';
import { resolver } from './fixtures/ports.ts';

// Rules-first sorting (decision 32): subject, sender and conversation first; the body only when those do not settle it. English and Arabic. Pure: the lookups are a map.

const KNOWN = new Map<string, 'customer' | 'partner'>([['kim@known-co.test', 'customer'], ['rates@seaway.test', 'partner']]);
const lookups = (o: { keys?: string | null; refs?: Record<string, string> } = {}): SortLookups => ({
  linkedByKeys: async () => o.keys ?? null,
  linkedByRef: async (text) => { for (const [ref, id] of Object.entries(o.refs ?? {})) if (text.includes(ref)) return id; return null; },
  knownSender: async (a) => KNOWN.get(a) ?? null,
});
const facts = (o: Partial<SortFacts> = {}): SortFacts => ({ mailboxKind: 'personal', mailboxAddress: 'sara@marsa.test', from: 'stranger@elsewhere.test', subject: 'Hello', attachmentNames: [], ...o });

/** Runs one mail and counts how often the body was asked for. */
async function sort(f: Partial<SortFacts>, body: string, l: SortLookups = lookups()): Promise<SortResult & { touched: number }> {
  let touched = 0;
  const r = await sortMail({ facts: facts(f), lookups: l, body: () => { touched++; return body; }, resolver });
  return { ...r, touched };
}

interface Case { name: string; f: Partial<SortFacts>; body: string; want: SortResult['class']; settledBy?: 'head' | 'body'; l?: SortLookups; signs?: string[] }
const CASES: Case[] = [
  // settled by the subject, sender or conversation: the body is never touched
  { name: 'linked by the conversation', f: { subject: 'Re: anything' }, body: 'x', want: 'rfq_linked', settledBy: 'head', l: lookups({ keys: 'rfq-1' }) },
  { name: 'our reference in the subject', f: { subject: 'Re: RFQ-2026-0042 details' }, body: 'x', want: 'rfq_linked', settledBy: 'head', l: lookups({ refs: { 'RFQ-2026-0042': 'rfq-42' } }) },
  { name: 'a known customer writes', f: { from: 'kim@known-co.test', subject: 'Hello' }, body: 'x', want: 'known_party', settledBy: 'head', signs: ['known_customer'] },
  { name: 'a known partner writes', f: { from: 'rates@seaway.test', subject: 'Hello' }, body: 'x', want: 'known_party', settledBy: 'head', signs: ['known_partner'] },
  { name: 'shipping words in the subject', f: { subject: 'Container shipment to Doha' }, body: 'x', want: 'sign', settledBy: 'head', signs: ['shipping_words'] },
  { name: 'a route in the subject', f: { subject: 'Shanghai to Hamad' }, body: 'x', want: 'sign', settledBy: 'head', signs: ['route'] },
  { name: 'cargo figures in the subject', f: { subject: '2 x 40HC FOB' }, body: 'x', want: 'sign', settledBy: 'head', signs: ['cargo_figures'] },
  { name: 'an ask for a price in the subject', f: { subject: 'Please quote' }, body: 'x', want: 'sign', settledBy: 'head', signs: ['price_ask'] },
  { name: 'Arabic shipping words in the subject', f: { subject: 'طلب عرض سعر شحن حاوية' }, body: 'x', want: 'sign', settledBy: 'head' },
  { name: 'a file name that says packing list', f: { subject: 'Documents', attachmentNames: ['packing list.xlsx'] }, body: 'x', want: 'sign', settledBy: 'head', signs: ['shipping_words'] },
  { name: 'automatic: a no-reply sender (with shipping words)', f: { from: 'no-reply@carrier.test', subject: 'Your container booking quote' }, body: 'x', want: 'none', settledBy: 'head' },
  { name: 'automatic: a List-Unsubscribe header (with shipping words)', f: { subject: 'Container rates this week', listUnsubscribe: true }, body: 'x', want: 'none', settledBy: 'head' },
  { name: 'automatic: Precedence bulk', f: { subject: 'Offers', precedenceBulk: true }, body: 'x', want: 'none', settledBy: 'head' },
  { name: 'automatic: newsletter in the subject', f: { subject: 'Weekly newsletter on freight' }, body: 'x', want: 'none', settledBy: 'head' },
  { name: 'our own mail', f: { from: 'sara@marsa.test', subject: 'Quote 2 x 40HC' }, body: 'x', want: 'none', settledBy: 'head' },
  { name: 'an invoice in the common mailbox', f: { mailboxKind: 'common', subject: 'Invoice 7781' }, body: 'x', want: 'sign', settledBy: 'head', signs: ['invoice_words'] },
  // the subject settles nothing: the body is opened
  { name: 'ordinary chat', f: { subject: 'Lunch?' }, body: 'Are we still on for Thursday?', want: 'none', settledBy: 'body' },
  { name: 'shipping words only in the body', f: { subject: 'Hi' }, body: 'Please quote 2 x 40HC from Shanghai to Hamad, FOB.', want: 'sign', settledBy: 'body' },
  { name: 'Arabic body', f: { subject: 'مرحبا' }, body: 'نرجو عرض سعر لشحن حاوية من شنغهاي إلى الدوحة', want: 'sign', settledBy: 'body' },
  { name: 'our reference only in the body', f: { subject: 'Hi' }, body: 'About RFQ-2026-0042, thanks', want: 'rfq_linked', settledBy: 'body', l: lookups({ refs: { 'RFQ-2026-0042': 'rfq-42' } }) },
  { name: 'an unsubscribe line in the body', f: { subject: 'Hi' }, body: 'News. Unsubscribe here.', want: 'none', settledBy: 'body' },
  { name: 'an invoice in a personal mailbox, no other sign', f: { subject: 'Invoice 7781' }, body: 'Payment due.', want: 'none', settledBy: 'body' },
  { name: 'only an attachment, personal mailbox', f: { subject: 'Scan', attachmentNames: ['scan.pdf'] }, body: 'See attached.', want: 'none', settledBy: 'body' },
  { name: 'only an attachment, common mailbox', f: { mailboxKind: 'common', subject: 'Scan', attachmentNames: ['scan.pdf'] }, body: 'See attached.', want: 'sign', settledBy: 'body', signs: ['attachment_only'] },
  { name: 'an invoice with a price ask is a sign even in a personal mailbox', f: { subject: 'Invoice 7781' }, body: 'Also please quote 2 x 40HC from Shanghai to Hamad.', want: 'sign', settledBy: 'body' },
];

describe('rules-first sorting', () => {
  for (const c of CASES) {
    it(`${c.name}: ${c.want}${c.settledBy === 'head' ? ' (no body)' : c.settledBy === 'body' ? ' (body opened)' : ''}`, async () => {
      const r = await sort(c.f, c.body, c.l);
      expect(r.class).toBe(c.want);
      if (c.signs) for (const s of c.signs) expect(r.signs).toContain(s);
      if (c.settledBy === 'head') { expect(r.touched, 'the body must not be touched').toBe(0); expect(r.bodyOpened).toBe(false); }
      if (c.settledBy === 'body') { expect(r.touched).toBe(1); expect(r.bodyOpened).toBe(true); }
    });
  }

  it('counts, on the fixture set, how often the body is touched: only when subject, sender and conversation settle nothing', async () => {
    let touched = 0, settledEarly = 0;
    for (const c of CASES) { const r = await sort(c.f, c.body, c.l); touched += r.touched; if (!r.bodyOpened) settledEarly++; }
    expect(CASES.length).toBe(25);
    expect(settledEarly).toBe(16);   // the head rules settled sixteen of the 25
    expect(touched).toBe(9);          // the body was opened for the other nine, once each
  });

  it('every rule that opens the body is named as one in the rule table, and none of the others is', async () => {
    expect([...BODY_RULES].sort()).toEqual(['body_automatic', 'body_invoice_words', 'body_only_attachment', 'body_words', 'ref_in_body'].sort());
    for (const c of CASES) {
      const r = await sort(c.f, c.body, c.l);
      const rule = SORT_RULES.find((x) => x.id === r.rule)!;
      expect(rule.body, `${c.name}: rule ${r.rule}`).toBe(r.bodyOpened);
    }
  });

  it('automatic-mail markers alone are never a sign: a bulk mail with no sign is none, and the signs list stays empty', async () => {
    const r = await sort({ subject: 'Special offer', listUnsubscribe: true, precedenceBulk: true }, 'Buy now.');
    expect(r).toMatchObject({ class: 'none', signs: [] });
  });

  it('"strong" needs two of a route, cargo figures and an ask (or an ask with shipping words)', async () => {
    expect((await sort({ subject: 'Quote 2 x 40HC Shanghai to Hamad' }, '')).strong).toBe(true);
    expect((await sort({ subject: 'Container shipment' }, '')).strong).toBe(false);
    expect((await sort({ from: 'kim@known-co.test', subject: 'Thanks' }, '')).strong).toBe(false);
  });
});
