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
  { name: 'a known customer writes', f: { from: 'kim@known-co.test', subject: 'Hello' }, body: 'x', want: 'known_party', settledBy: 'body', signs: ['known_customer'] },
  { name: 'a known partner writes', f: { from: 'rates@seaway.test', subject: 'Hello' }, body: 'x', want: 'known_party', settledBy: 'body', signs: ['known_partner'] },
  { name: 'shipping words in the subject', f: { subject: 'Container shipment to Doha' }, body: 'x', want: 'sign', settledBy: 'body', signs: ['shipping_words'] },
  { name: 'a route in the subject', f: { subject: 'Shanghai to Hamad' }, body: 'x', want: 'sign', settledBy: 'body', signs: ['route'] },
  { name: 'cargo figures in the subject', f: { subject: '2 x 40HC FOB' }, body: 'x', want: 'sign', settledBy: 'body', signs: ['cargo_figures'] },
  { name: 'an ask for a price in the subject', f: { subject: 'Please quote' }, body: 'x', want: 'sign', settledBy: 'body', signs: ['price_ask'] },
  { name: 'Arabic shipping words in the subject', f: { subject: 'طلب عرض سعر شحن حاوية' }, body: 'x', want: 'sign', settledBy: 'head' },
  { name: 'a file name that says packing list', f: { subject: 'Documents', attachmentNames: ['packing list.xlsx'] }, body: 'x', want: 'sign', settledBy: 'body', signs: ['shipping_words'] },
  { name: 'automatic: a no-reply sender (with shipping words)', f: { from: 'no-reply@carrier.test', subject: 'Your container booking quote' }, body: 'x', want: 'none', settledBy: 'head' },
  { name: 'automatic: a List-Unsubscribe header (with shipping words)', f: { subject: 'Container rates this week', listUnsubscribe: true }, body: 'x', want: 'sign', settledBy: 'head', signs: ['shipping_words'] },
  { name: 'bulk header List-Id with a subject sign: a quiet sign', f: { subject: 'Please quote 2 x 40HC Shanghai to Hamad', listId: true }, body: 'x', want: 'sign', settledBy: 'head' },
  { name: 'bulk header Auto-Submitted with a subject sign: a quiet sign', f: { subject: 'Freight shipment update', autoSubmitted: true }, body: 'x', want: 'sign', settledBy: 'head' },
  { name: 'bulk header List-Id with no sign in the subject: ordinary, the body is not opened', f: { subject: 'Lunch menu', listId: true }, body: 'Please quote 2 x 40HC from Shanghai to Hamad, FOB.', want: 'none', settledBy: 'head' },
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
    expect(CASES.length).toBe(28);
    expect(settledEarly).toBe(12);   // F2: a single sign (one shipping word, a route alone, cargo alone, a known sender alone) no longer settles it, so six more mails open the body; the head still settles thirteen of the 28
    expect(touched).toBe(16);         // the body was opened for the other sixteen, once each
  });

  it('every rule that opens the body is named as one in the rule table, and none of the others is', async () => {
    expect([...BODY_RULES].sort()).toEqual(['body_allot_line', 'body_automatic', 'not_a_request', 'body_inside_sender', 'body_invoice_words', 'body_only_attachment', 'body_words', 'ref_in_body', 'sign_unsettled'].sort());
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

  it('a bulk header (List-Unsubscribe, List-Id, Precedence bulk or list, Auto-Submitted) WITH a subject sign is a quiet mark: quiet, never strong, "probably not", rule bulk_header_sign, no body; a no-reply sender or a newsletter word stays ordinary', async () => {
    for (const h of [{ listUnsubscribe: true }, { listId: true }, { precedenceBulk: true }, { autoSubmitted: true }] as Array<Partial<SortFacts>>) {
      const r = await sort({ subject: 'Please quote 2 x 40HC Shanghai to Hamad', ...h }, 'x');
      expect(r).toMatchObject({ class: 'sign', quiet: true, rule: 'bulk_header_sign', billOrOffer: true, touched: 0, bodyOpened: false });
      expect((await sort({ subject: 'Lunch', ...h }, 'quote please')).class).toBe('none');   // no sign in the subject: ordinary, body untouched
    }
    expect((await sort({ subject: 'Container rates newsletter', listUnsubscribe: true }, 'x')).class).toBe('none');
    expect((await sort({ from: 'no-reply@carrier.test', subject: 'Container rates', listId: true }, 'x')).class).toBe('none');
    expect((await sort({ subject: 'Please quote 2 x 40HC Shanghai to Hamad' }, 'x')).quiet).toBe(false);   // without the header it is an ordinary (strong) sign
  });

  it('"strong" needs two of a route, cargo figures and an ask (or an ask with shipping words)', async () => {
    expect((await sort({ subject: 'Quote 2 x 40HC Shanghai to Hamad' }, '')).strong).toBe(true);
    expect((await sort({ subject: 'Container shipment' }, '')).strong).toBe(false);
    expect((await sort({ from: 'kim@known-co.test', subject: 'Thanks' }, '')).strong).toBe(false);
  });
});

describe('the verdict (F2): rfq (the rules settle it), possible (a sign, not settled), ordinary', () => {
  const INSIDE = new Set(['sup@marsa.test', 'ops@marsa.test']);
  const L = (o: { keys?: string | null } = {}): SortLookups => ({ ...lookups(o), insideSender: async (a) => INSIDE.has(a) });
  const verdict = async (f: Partial<SortFacts>, body: string, l = L()) => { const r = await sort(f, body, l); return { v: r.verdict, path: r.path, rule: r.rule, settled: r.settled, touched: r.touched }; };
  const FWD = 'Please see below.\n\n---------- Forwarded message ---------\nFrom: Omar <omar@customer.test>\nDate: Mon, 1 Dec 2026\nSubject: Shipment\nTo: sup@marsa.test\n\nHello, need to ship 2 x 40HC from Shanghai to Hamad.';

  it('an RFQ-linked mail is an RFQ by the path "linked"', async () => { expect(await verdict({ subject: 'Re: x' }, 'x', L({ keys: 'rfq-1' }))).toMatchObject({ v: 'rfq', path: 'linked', touched: 0 }); });
  it('strong signs settle it in the subject (two of a route, cargo figures, an ask), or in the body when the subject does not', async () => {
    expect(await verdict({ subject: 'Quote 2 x 40HC Shanghai to Hamad' }, 'x')).toMatchObject({ v: 'rfq', path: 'strong_signs', touched: 0 });
    expect(await verdict({ subject: 'Hi' }, 'Please quote 2 x 40HC from Shanghai to Hamad, FOB.')).toMatchObject({ v: 'rfq', path: 'strong_signs', rule: 'body_words', touched: 1 });
    expect(await verdict({ subject: 'طلب عرض سعر' }, 'نرجو عرض سعر لشحن حاوية من شنغهاي إلى الدوحة')).toMatchObject({ v: 'rfq' });
  });
  it('a sign that does not settle it is POSSIBLE, after the body was opened and showed nothing more', async () => {
    for (const f of [{ subject: 'Container' }, { subject: 'Shanghai to Hamad' }, { from: 'kim@known-co.test', subject: 'Hello' }, { from: 'rates@seaway.test', subject: 'Hello' }] as Array<Partial<SortFacts>>)
      expect(await verdict(f, 'Thanks, talk soon.')).toMatchObject({ v: 'possible', settled: false, path: null, rule: 'sign_unsettled', touched: 1 });
    expect(await verdict({ mailboxKind: 'common', subject: 'Invoice 7781' }, 'x')).toMatchObject({ v: 'possible', settled: false });
  });
  it('a known customer needs two request signs (shipping words, a route, cargo figures, an ask); a known partner never settles; a bare ask settles nothing', async () => {
    expect(await verdict({ from: 'kim@known-co.test', subject: 'Hello' }, 'The container goes from Shanghai to Hamad next week.')).toMatchObject({ v: 'rfq', path: 'known_customer_request' });
    expect(await verdict({ from: 'rates@seaway.test', subject: 'Hello' }, 'The container goes from Shanghai to Hamad next week.')).toMatchObject({ v: 'possible', path: null });
    expect(await verdict({ from: 'rates@seaway.test', subject: 'Rate for 2 x 40HC Shanghai to Hamad' }, 'USD 2,350 all-in, valid until 15 Dec.')).toMatchObject({ v: 'possible', path: null });   // a partner's offer is never a new enquiry, even with every sign
    expect(await verdict({ from: 'kim@known-co.test', subject: 'Hello' }, 'How much would it cost?')).toMatchObject({ v: 'possible' });   // an ask and nothing to read
  });
  it('a known customer with a file named as a request settles it (known_customer_file); the same file from a stranger does not', async () => {
    expect(await verdict({ from: 'kim@known-co.test', mailboxKind: 'common', subject: 'Request', attachmentNames: ['شحن طلب.pdf'] }, 'See attached.')).toMatchObject({ v: 'rfq', path: 'known_customer_file' });
    expect(await verdict({ from: 'kim@known-co.test', subject: 'Hello', attachmentNames: ['packing list.xlsx'] }, 'See attached.')).toMatchObject({ v: 'possible' });   // a packing list is not a request
    expect((await verdict({ from: 'stranger@elsewhere.test', mailboxKind: 'common', subject: 'Request', attachmentNames: ['RFQ.pdf'] }, 'See attached.')).v).toBe('possible');
  });
  it('"the same as before" with no route and no cargo is not settled: a person says which shipment', async () => {
    expect(await verdict({ from: 'kim@known-co.test', subject: 'Next shipment' }, 'Please quote same as before for the next one.')).toMatchObject({ v: 'possible', path: null });
    expect((await verdict({ from: 'kim@known-co.test', subject: 'Next shipment' }, 'Please quote same as before: 2 x 40HC Shanghai to Hamad.')).v).toBe('rfq');
  });
  it('mail ABOUT cargo that is not a request is ordinary: a status notice, a job application, a supplier offer; an ask anywhere in it overrides', async () => {
    for (const [subject, body] of [['Your shipment has arrived - AWB 176-55102233', 'Shipment AWB 176 has arrived at Dubai (DXB).'], ['Application - freight forwarding coordinator', 'I have 4 years in sea freight at Jebel Ali. CV attached.'], ['تحديث حالة الشحنة رقم 9', 'تم تحميل شحنتكم وهي في الطريق من الدمام إلى الدوحة.'], ['عرض خاص لخدمات الشحن', 'نقدم خدمات الشحن البري بأسعار تنافسية.'], ['Invoice 77412 Jebel Ali', 'Ocean freight 1x40HC, Jebel Ali to Mombasa. Amount due USD 2,350.']] as const)
      expect(await verdict({ subject }, body), subject).toMatchObject({ v: 'ordinary', rule: 'not_a_request' });
    expect((await verdict({ subject: 'Your shipment: what would it cost to send another 2 x 40HC Shanghai to Hamad?' }, 'x')).v).toBe('rfq');
    expect((await verdict({ subject: 'Your shipment has arrived' }, 'Thanks! Please quote our next one: 2 x 40HC Shanghai to Hamad.')).v).toBe('rfq');
  });
  it('an unsubscribe line in the body makes a mail with only a weak sign ordinary (a newsletter)', async () => {
    expect((await verdict({ subject: 'Shipping market and ports' }, 'Our monthly outlook. To unsubscribe click here.')).v).toBe('ordinary');
  });
  it('Arabic-Indic digits count as cargo figures; the Arabic asks "ما هو سعركم", "كم تكلفة" and "نبغى نشحن" are asks', async () => {
    expect(await verdict({ subject: 'شحن' }, 'نحتاج ٢٤ طن من الرياض إلى الكويت.')).toMatchObject({ v: 'rfq' });   // route + cargo figures (a number in Arabic-Indic digits)
    for (const ask of ['ما هو سعركم للرحلة؟', 'كم تكلفة الرحلة؟', 'نبغى نشحن حاويتين']) expect((await verdict({ subject: 'شحن' }, ask)).v, ask).toBe('rfq');   // an ask + the Arabic shipping noun in the subject
  });
  it('a colleague with an ask is settled (inside_request); the same words from an outsider are not', async () => {
    expect(await verdict({ from: 'ops@marsa.test', subject: 'Please quote ABC Trading' }, 'x')).toMatchObject({ v: 'rfq', path: 'inside_request', touched: 0 });
    expect((await verdict({ from: 'stranger@elsewhere.test', subject: 'Please quote ABC Trading' }, 'x')).v).toBe('possible');   // an ask with nothing to read in it ("quote" is an ask, not a shipping word)
    expect(await verdict({ from: 'ops@marsa.test', subject: 'Customer asked a question' }, 'Can you give a price for his goods?')).toMatchObject({ v: 'rfq', path: 'inside_request' });
  });
  it('a colleague forwards a mail that carries a request: settled (inside_forward); a forward from an outsider, or one with no sign, is not', async () => {
    expect(await verdict({ from: 'sup@marsa.test', subject: 'Fwd: Hello' }, FWD)).toMatchObject({ v: 'rfq', path: 'inside_forward' });
    expect(await verdict({ from: 'sup@marsa.test', subject: 'Fwd: Shipment' }, 'x')).toMatchObject({ v: 'rfq', path: 'inside_forward', touched: 0 });
    expect((await verdict({ from: 'friend@elsewhere.test', subject: 'Hello' }, FWD)).v).toBe('ordinary');   // an outsider's forwarded block is quoted history: the rules do not read it
    expect((await verdict({ from: 'sup@marsa.test', subject: 'Fwd: Lunch' }, 'Please see below.\n\n---------- Forwarded message ---------\nFrom: A <a@x.test>\nSubject: Lunch\nTo: b@x.test\n\nShall we?')).v).toBe('ordinary');
  });
  it('an allot line from a colleague in the COMMON mailbox settles it (allot_line); in a personal mailbox, or from an outsider, it does not', async () => {
    expect(await verdict({ mailboxKind: 'common', from: 'sup@marsa.test', subject: 'Hello' }, 'allot: sara\n\nThanks')).toMatchObject({ v: 'rfq', path: 'allot_line', rule: 'body_allot_line' });
    expect((await verdict({ mailboxKind: 'personal', from: 'sup@marsa.test', subject: 'Hello' }, 'allot: sara\n\nThanks')).v).toBe('ordinary');
    expect((await verdict({ mailboxKind: 'common', from: 'stranger@elsewhere.test', subject: 'Hello' }, 'allot: sara\n\nThanks')).v).toBe('ordinary');
    expect(await verdict({ mailboxKind: 'common', from: 'sup@marsa.test', subject: 'مرحبا' }, 'تخصيص: سارة\n\nشكرا')).toMatchObject({ v: 'rfq', path: 'allot_line' });
  });
  it('ordinary mail is ordinary', async () => { expect(await verdict({ subject: 'Lunch?' }, 'Are we on for Thursday?')).toMatchObject({ v: 'ordinary', settled: false }); });
});
