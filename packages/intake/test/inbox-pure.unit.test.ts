import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { nextStep, NEXT_TARGETS, type NextFacts } from '../src/inbox/nextstep.ts';
import { summariseChanges, whoIsWho } from '../src/inbox/social.ts';
import { dismissKey, dismissPepper, intakeIdOf, portIdOf, strongOf } from '../src/inbox/marks.ts';

const F = (o: Partial<NextFacts> = {}): NextFacts => ({ rfqId: 'r1', needsCheck: false, replyToRead: false, priceToReview: false, draftToSend: false, ...o });

describe('what changed: kinds from stored event types', () => {
  it('a customer mail, a colleague mail and a partner reply are counted as what they are; a partner\'s mail is not a customer mail; our own sent mail is not news', () => {
    expect(summariseChanges([
      { kind: 'mail.arrived', data: { role: 'customer' } }, { kind: 'mail.arrived', data: { role: 'customer' } }, { kind: 'mail.arrived', data: { role: 'inside' } },
      { kind: 'mail.arrived', data: { role: 'partner' } }, { kind: 'mail.arrived', data: { role: 'sent' } }, { kind: 'partner.replied', data: {} },
    ])).toEqual([{ code: 'partner_reply', count: 1 }, { code: 'customer_mail', count: 2 }, { code: 'colleague_mail', count: 1 }]);
  });
});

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
  it('the two review steps go to their own screens (decision 23); every other step links into the existing RFQ page (a section and the id of its heading)', () => {
    expect(NEXT_TARGETS.check_request).toEqual({ section: 'check', anchor: '', path: '/check' });
    expect(NEXT_TARGETS.review_price).toEqual({ section: 'price', anchor: '', path: '/price' });
    expect(NEXT_TARGETS.send_draft.anchor).toBe('drafts-h');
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
    const pep = dismissPepper('tenant-1', { MAIL_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64') } as NodeJS.ProcessEnv);
    expect(dismissKey(pep, 'mb1', 'p1')).toMatch(/^[0-9a-f]{64}$/);
    expect(dismissKey(pep, 'mb1', 'p1')).not.toBe(dismissKey(pep, 'mb2', 'p1'));
  });
  it('the key is an HMAC under a per-company pepper derived (HKDF) from MAIL_TOKEN_KEY: another company, another key, or no key at all gives another value, and it is never the plain sha256 of the ids', () => {
    const env = (k: number) => ({ MAIL_TOKEN_KEY: Buffer.alloc(32, k).toString('base64') }) as NodeJS.ProcessEnv;
    const a = dismissKey(dismissPepper('t1', env(1)), 'mb', 'p'), b = dismissKey(dismissPepper('t2', env(1)), 'mb', 'p'), c = dismissKey(dismissPepper('t1', env(2)), 'mb', 'p'), d = dismissKey(dismissPepper('t1', {} as NodeJS.ProcessEnv), 'mb', 'p');
    expect(new Set([a, b, c, d]).size).toBe(4);
    expect(a).toBe(dismissKey(dismissPepper('t1', env(1)), 'mb', 'p'));   // stable
    expect(a).not.toBe(createHash('sha256').update('dismiss:mb:p').digest('hex'));
  });
  it('ids: Graph and Gmail pass through; IMAP lists <folder>.<validity>.<uid>; the intake knows <validity>:<uid> for INBOX and the folder id itself for every other folder (G5)', () => {
    expect(intakeIdOf('google', 'abc')).toBe('abc');
    const inbox = Buffer.from('INBOX').toString('base64url'), other = Buffer.from('Archive').toString('base64url');
    expect(intakeIdOf('imap', `${inbox}.77.5`)).toBe('77:5');
    expect(intakeIdOf('imap', `${other}.77.5`)).toBe(`${other}.77.5`);
    expect(portIdOf('imap', `${other}.77.5`)).toBe(`${other}.77.5`);
    expect(portIdOf('imap', '77:5')).toBe(`${inbox}.77.5`);
    expect(portIdOf('imap', 'garbage')).toBeNull();
  });
});
