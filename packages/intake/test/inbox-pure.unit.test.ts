import { describe, expect, it } from 'vitest';
import { nextStep, NEXT_TARGETS, type NextFacts } from '../src/inbox/nextstep.ts';
import { summariseChanges, whoIsWho } from '../src/inbox/social.ts';
import { dismissKey, intakeIdOf, portIdOf, strongOf } from '../src/inbox/marks.ts';

const F = (o: Partial<NextFacts> = {}): NextFacts => ({ rfqId: 'r1', needsCheck: false, replyToRead: false, priceToReview: false, draftToSend: false, ...o });

describe('nextStep(): one obvious step, as a table (never model-chosen)', () => {
  const table: Array<[string, Partial<NextFacts>, string]> = [
    ['nothing waits', {}, 'open'],
    ['the request needs a check', { needsCheck: true }, 'check_request'],
    ['prices are in and no quotation is drafted', { priceToReview: true }, 'review_price'],
    ['a draft waits', { draftToSend: true }, 'send_draft'],
    ['somebody replied', { replyToRead: true }, 'read_reply'],
    ['a reply beats everything: a person is waiting', { replyToRead: true, needsCheck: true, priceToReview: true, draftToSend: true }, 'read_reply'],
    ['a check beats the price and the draft', { needsCheck: true, priceToReview: true, draftToSend: true }, 'check_request'],
    ['the price beats the draft', { priceToReview: true, draftToSend: true }, 'review_price'],
  ];
  for (const [name, facts, key] of table) it(`${name}: ${key}`, () => {
    const n = nextStep(F(facts));
    expect(n).toEqual({ key, rfqId: 'r1', target: NEXT_TARGETS[key as keyof typeof NEXT_TARGETS] });
  });
  it('every step links into the existing RFQ page (a section and the id of its heading)', () => {
    expect(NEXT_TARGETS.check_request).toEqual({ section: 'facts', anchor: 'facts-h' });
    expect(NEXT_TARGETS.send_draft.anchor).toBe('drafts-h');
    expect(NEXT_TARGETS.review_price.anchor).toBe('cmp-h');
    expect(NEXT_TARGETS.read_reply.anchor).toBe('src-h');
  });
});

describe('who is who', () => {
  const known = { customers: ['mona@gulfbridge.test'], partners: ['rates@seaway.test'], colleagues: ['sara@marsa.test'], companyDomains: ['marsa.test'] };
  it('the customer, a partner, a colleague (a user or a company domain), and someone NEW; each address once, lower case', () => {
    const r = whoIsWho([
      { address: 'Mona@GulfBridge.test', name: 'Mona' }, { address: 'rates@seaway.test', name: null }, { address: 'new.person@marsa.test', name: null },
      { address: 'sara@marsa.test', name: 'Sara' }, { address: 'cc@elsewhere.test', name: 'Cc' }, { address: 'mona@gulfbridge.test', name: 'again' },
    ], known);
    expect(r.map((x) => [x.address, x.role])).toEqual([['mona@gulfbridge.test', 'customer'], ['rates@seaway.test', 'partner'], ['new.person@marsa.test', 'colleague'], ['sara@marsa.test', 'colleague'], ['cc@elsewhere.test', 'new']]);
  });
});

describe('what changed, deterministically', () => {
  it('counts the events by kind in a fixed order; own acts and other kinds are not news; no text, no figure', () => {
    const r = summariseChanges([
      { kind: 'partner.replied', data: {} }, { kind: 'customer.answered', data: {} }, { kind: 'partner.replied', data: {} }, { kind: 'mail.arrived', data: { role: 'inside' } },
      { kind: 'mail.arrived', data: { role: 'customer' } }, { kind: 'quote.entered', data: { price: 900 } }, { kind: 'rfq.won', data: {} },
    ]);
    expect(r).toEqual([{ code: 'partner_reply', count: 2 }, { code: 'customer_answer', count: 1 }, { code: 'customer_mail', count: 1 }, { code: 'colleague_mail', count: 1 }, { code: 'closed', count: 1 }]);
    expect(JSON.stringify(r)).not.toMatch(/900|price/);
    expect(summariseChanges([])).toEqual([]);
  });
});

describe('the marks\' small rules', () => {
  it('strong signs need two of route, cargo figures and an ask (or an ask with shipping words)', () => {
    expect(strongOf(['route', 'cargo_figures'])).toBe(true);
    expect(strongOf(['price_ask', 'shipping_words'])).toBe(true);
    expect(strongOf(['shipping_words'])).toBe(false);
    expect(strongOf(['known_customer'])).toBe(false);
  });
  it('the dismissal key is a hash of the mailbox and the id, nothing else', () => {
    expect(dismissKey('mb1', 'p1')).toMatch(/^[0-9a-f]{64}$/);
    expect(dismissKey('mb1', 'p1')).not.toBe(dismissKey('mb2', 'p1'));
  });
  it('ids: Graph and Gmail pass through; IMAP lists <folder>.<validity>.<uid> and the intake knows <validity>:<uid> for INBOX only', () => {
    expect(intakeIdOf('google', 'abc')).toBe('abc');
    const inbox = Buffer.from('INBOX').toString('base64url'), other = Buffer.from('Archive').toString('base64url');
    expect(intakeIdOf('imap', `${inbox}.77.5`)).toBe('77:5');
    expect(intakeIdOf('imap', `${other}.77.5`)).toBeNull();
    expect(portIdOf('imap', '77:5')).toBe(`${inbox}.77.5`);
    expect(portIdOf('imap', 'garbage')).toBeNull();
  });
});
