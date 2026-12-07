import { describe, expect, it } from 'vitest';
import { inSmartFolder, QUOTATION_LAPSE_DAYS, STEP_KEYS, TAG_CODES, TAG_TEXT_EN, TAG_WHOSE, tagTextEn, workOf, type WorkFacts } from '../src/inbox/work.ts';
import { nextOfWork } from '../src/inbox/panel.ts';

/**
 * THE ONE SOURCE, as a table (decisions 60 to 63): the facts of the work in, the pane's step, the row's tag, "Needs me" and the smart folder out. Pure: no clock, no "last looked", no read state.
 */
const ME = 'u-me', OTHER = 'u-other';
const F = (o: Partial<WorkFacts> = {}): WorkFacts => ({
  status: 'open', stage: 'new', assigneeId: ME, viewerId: ME, viewerWorks: true, passedOn: false, needsCheck: false, quoteStands: false, quoteEverSent: false,
  partnerDrafts: 0, partnerReminderDrafts: 0, customerReminderDrafts: 0, asked: 0, replied: 0, quotesIn: 0, repliesNeedPerson: 0, imagesToConfirm: 0, deadlinePassed: false, chosen: false,
  quotationDraft: false, approval: 'none', lapsesOn: null, customerAnswerOpen: false, colleague: { waiting: 0, replied: 0 }, legs: [], handoverDone: false, ...o,
});
const sourcing = (o: Partial<WorkFacts> = {}) => F({ stage: 'sourcing', ...o });
const chosen = (o: Partial<WorkFacts> = {}) => F({ stage: 'quote', chosen: true, quotesIn: 2, asked: 2, replied: 2, ...o });
const sent = (o: Partial<WorkFacts> = {}) => F({ stage: 'awaiting', chosen: true, quoteStands: true, quoteEverSent: true, ...o });
const won = (o: Partial<WorkFacts> = {}) => F({ status: 'won', stage: 'closed', chosen: true, quoteEverSent: true, ...o });

//                 name                                                                 facts                                                                step               code                         whose        folder
const TABLE: Array<[string, WorkFacts, string, string, string, string]> = [
  ['a new RFQ that misses something',                                                F({ needsCheck: true }),                                            'check_request',   'needs_check',               'you',       'needs_me'],
  ['the name is still owed after the partners were asked: the work goes on (shown on compare)',   sourcing({ needsCheck: true, asked: 1, replied: 1, quotesIn: 1 }),  'compare',         'needs_compare',             'you',       'needs_me'],
  ['the address is still owed on an RFQ already priced and chosen: set the price (the notice is there)', F({ stage: 'quote', chosen: true, needsCheck: true }), 'price_quotation', 'needs_quotation',      'you',       'needs_me'],
  ['a new RFQ that is complete still waits on "Looks right, ask the partners"',       F(),                                                                'check_request',   'needs_check',               'you',       'needs_me'],
  ['partner request drafts to send',                                                 F({ partnerDrafts: 3 }),                                            'ask_partners',    'needs_send_requests',       'you',       'needs_me'],
  ['sourcing with nobody asked and no price',                                        sourcing(),                                                         'ask_partners',    'needs_send_requests',       'you',       'needs_me'],
  ['asked 3, 1 replied, inside the wait time',                                       sourcing({ asked: 3, replied: 1, quotesIn: 1 }),                   'ask_partners',    'waiting_partners',          'partners',  'waiting_partners'],
  ['asked 2, none replied, the wait time passed',                                    sourcing({ asked: 2, deadlinePassed: true }),                      'ask_partners',    'no_partner_reply',          'you',       'needs_me'],
  ['asked 2, both replied, no price (declined)',                                     sourcing({ asked: 2, replied: 2 }),                                'ask_partners',    'no_prices',                 'you',       'needs_me'],
  ['asked 3, 1 replied with a price, the wait time passed',                          sourcing({ asked: 3, replied: 1, quotesIn: 1, deadlinePassed: true }), 'compare',       'needs_compare',             'you',       'needs_me'],
  ['asked 2, both replied with prices',                                              sourcing({ asked: 2, replied: 2, quotesIn: 2 }),                   'compare',         'needs_compare',             'you',       'needs_me'],
  ['a rate sheet price and nobody asked',                                            sourcing({ quotesIn: 1 }),                                         'compare',         'needs_compare',             'you',       'needs_me'],
  ['a reply with options to choose from',                                            sourcing({ asked: 2, replied: 1, repliesNeedPerson: 1 }),          'ask_partners',    'needs_partner_reply_read',  'you',       'needs_me'],
  ['the one partner asked answered; the other drafts were left unsent: compare',    sourcing({ partnerDrafts: 2, asked: 1, replied: 1, quotesIn: 1 }), 'compare',         'needs_compare',             'you',       'needs_me'],
  ['a price typed in by hand, the drafts unsent: nobody is awaited, compare',       sourcing({ partnerDrafts: 2, quotesIn: 1 }),                        'compare',         'needs_compare',             'you',       'needs_me'],
  ['a price read from an image: its figures are ticked beside the option, on compare', sourcing({ asked: 2, replied: 1, imagesToConfirm: 1 }),          'compare',         'needs_partner_reply_read',  'you',       'needs_me'],
  ['a reminder to a partner drafted by the chase',                                   sourcing({ asked: 1, partnerReminderDrafts: 1 }),                  'ask_partners',    'needs_send_reminder',       'you',       'needs_me'],
  ['compared, nothing chosen',                                                       F({ stage: 'compare', quotesIn: 2 }),                              'compare',         'needs_compare',             'you',       'needs_me'],
  ['chosen, no quotation yet',                                                       chosen(),                                                          'price_quotation', 'needs_quotation',           'you',       'needs_me'],
  ['the quotation drafted',                                                          chosen({ quotationDraft: true }),                                  'send_quotation',  'needs_send_quotation',      'you',       'needs_me'],
  ['the quotation waits for the manager',                                            chosen({ quotationDraft: true, approval: 'pending' }),             'send_quotation',  'waiting_manager',           'manager',   'other'],
  ['the manager approved',                                                           chosen({ quotationDraft: true, approval: 'approved' }),            'send_quotation',  'approval_back',             'you',       'needs_me'],
  ['the manager declined',                                                           chosen({ quotationDraft: true, approval: 'declined' }),            'price_quotation', 'approval_back',             'you',       'needs_me'],
  ['the quotation is sent',                                                          sent(),                                                            'after_send',      'waiting_customer',          'customer',  'waiting_customer'],
  ['the quotation lapses within the days',                                           sent({ lapsesOn: '2026-12-09' }),                                  'after_send',      'quotation_lapsing',         'you',       'needs_me'],
  ['a reminder to the customer drafted',                                             sent({ customerReminderDrafts: 1 }),                               'after_send',      'needs_send_reminder',       'you',       'needs_me'],
  ['the customer answered (unhandled)',                                              sent({ customerAnswerOpen: true }),                                'after_send',      'customer_answered',         'you',       'needs_me'],
  ['the customer answered the questions (no quotation yet)',                         F({ needsCheck: true, customerAnswerOpen: true }),                 'check_request',   'customer_answered',         'you',       'needs_me'],
  ['a revision: the change was applied, partners asked again',                       sourcing({ quoteEverSent: true, asked: 2, replied: 0 }),           'ask_partners',    'waiting_partners',          'partners',  'waiting_partners'],
  ['a revision: the new version drafted',                                            chosen({ quoteEverSent: true, quotationDraft: true }),             'send_quotation',  'needs_send_quotation',      'you',       'needs_me'],
  ['waiting on partners and a colleague question waits',                             sourcing({ asked: 2, colleague: { waiting: 1, replied: 0 } }),     'ask_partners',    'waiting_colleague',         'colleague', 'other'],
  ['waiting on the customer and a colleague question waits: the customer leads',     sent({ colleague: { waiting: 1, replied: 0 } }),                   'after_send',      'waiting_customer',          'customer',  'waiting_customer'],
  ['a colleague replied while partners are asked',                                   sourcing({ asked: 2, colleague: { waiting: 0, replied: 1 } }),     'ask_partners',    'colleague_replied',         'you',       'needs_me'],
  ['the work needs her first, then the colleague reply',                             F({ needsCheck: true, colleague: { waiting: 0, replied: 1 } }),    'check_request',   'needs_check',               'you',       'needs_me'],
  ['nobody holds it: a coordinator may claim it',                                    F({ assigneeId: null, needsCheck: true }),                         'check_request',   'unassigned',                'you',       'needs_me'],
  ['nobody holds it, seen by someone who does not work RFQs',                        F({ assigneeId: null, viewerWorks: false }),                       'check_request',   'unassigned',                'nobody',    'other'],
  ['another coordinator holds it',                                                   F({ assigneeId: OTHER, needsCheck: true }),                        'check_request',   'with_colleague',            'colleague', 'other'],
  ['paused',                                                                         F({ status: 'paused' }),                                           'check_request',   'paused',                    'nobody',    'other'],
  ['paused after a quotation, with a customer answer (the cancellation) open',       F({ status: 'paused', quoteEverSent: true, customerAnswerOpen: true }), 'after_send',  'customer_answered',         'you',       'needs_me'],
  ['won: the protection question',                                                   won({ legs: ['asking'] }),                                         'won_protection',  'needs_protection',          'you',       'won'],
  ['won: the protection document drafted',                                           won({ legs: ['protection_drafted'] }),                             'won_protection',  'needs_protection',          'you',       'won'],
  ['won: the protection document sent',                                              won({ legs: ['protection_sent'] }),                                'won_protection',  'waiting_partner_protection', 'partners', 'won'],
  ['won: the partner replied to it',                                                 won({ legs: ['reply_in'] }),                                       'won_protection',  'needs_protection',          'you',       'won'],
  ['won: skipping waits for the manager',                                            won({ legs: ['skip_pending'] }),                                   'won_protection',  'waiting_manager',           'manager',   'won'],
  ['won: ready to book',                                                             won({ legs: ['ready'] }),                                          'won_booking',     'needs_booking',             'you',       'won'],
  ['won: one leg ready, another waits on its partner',                               won({ legs: ['protection_sent', 'ready'] }),                       'won_booking',     'needs_booking',             'you',       'won'],
  ['won: booked, the hand-over not made',                                            won({ legs: ['confirmed'] }),                                      'won_handover',    'needs_handover',            'you',       'won'],
  ['won: booked and handed over',                                                    won({ legs: ['confirmed'], handoverDone: true }),                  'won_handover',    'won',                       'done',      'won'],
  ['won and passed on, all done',                                                    won({ legs: ['confirmed'], handoverDone: true, passedOn: true }),  'won_handover',    'passed_on',                 'done',      'passed_on'],
  ['passed on at the partner\'s reply, the booking still to send',                   won({ legs: ['ready'], passedOn: true }),                          'won_booking',     'needs_booking',             'you',       'passed_on'],
  ['won with a cancelled leg left out',                                              won({ legs: ['cancelled', 'confirmed'], handoverDone: true }),     'won_handover',    'won',                       'done',      'won'],
  ['lost',                                                                           F({ status: 'lost', stage: 'closed' }),                            'closed',          'lost',                      'done',      'other'],
  ['expired',                                                                        F({ status: 'expired', stage: 'closed' }),                         'closed',          'expired',                   'done',      'other'],
  ['cancelled',                                                                      F({ status: 'cancelled', stage: 'closed' }),                       'closed',          'cancelled',                 'done',      'other'],
];

describe('workOf(): the step, the tag, "Needs me" and the folder, as a table', () => {
  for (const [name, facts, step, code, whose, folder] of TABLE) it(`${name}: ${step} / ${code}`, () => {
    const w = workOf(facts);
    expect(w).toMatchObject({ step, tag: { code, whose }, folder });
    expect(w.needsMe).toBe(whose === 'you');
  });
  it('the numbers of "Waiting on partners" and the lapse date are params, never words', () => {
    expect(workOf(sourcing({ asked: 3, replied: 1 })).tag.params).toEqual({ replied: 1, asked: 3 });
    expect(tagTextEn(workOf(sourcing({ asked: 3, replied: 1 })).tag)).toBe('Waiting on partners, 1 of 3 replied');
    expect(tagTextEn(workOf(sent({ lapsesOn: '2026-12-09' })).tag)).toBe('Needs you: the quotation lapses on 2026-12-09');
    expect(QUOTATION_LAPSE_DAYS).toBe(2);
  });
  it('every code has its whose and its English words; every "Needs you" code says so; every step is one of the pane\'s steps', () => {
    for (const c of TAG_CODES) { expect(TAG_WHOSE[c]).toBeTruthy(); expect(TAG_TEXT_EN[c]).toBeTruthy(); expect(TAG_TEXT_EN[c].startsWith('Needs you')).toBe(TAG_WHOSE[c] === 'you'); }
    for (const row of TABLE) expect(STEP_KEYS).toContain(workOf(row[1]).step);
  });
  it('the smart folders: "Needs me" is exactly the "Needs you" rows; the waiting folders go by whose turn; Won and Passed on by the folder', () => {
    for (const [, facts] of TABLE) {
      const w = workOf(facts);
      expect(inSmartFolder(w, 'needs_me')).toBe(w.tag.whose === 'you');
      expect(inSmartFolder(w, 'waiting_partners')).toBe(w.tag.whose === 'partners');
      expect(inSmartFolder(w, 'waiting_customer')).toBe(w.tag.whose === 'customer');
      expect(inSmartFolder(w, 'won')).toBe(w.folder === 'won');
      expect(inSmartFolder(w, 'passed_on')).toBe(w.folder === 'passed_on');
    }
  });
  it('the old one-button link is worked out from the step (it never reads "last looked")', () => {
    expect(nextOfWork('r1', workOf(F({ needsCheck: true }))).key).toBe('check_request');
    expect(nextOfWork('r1', workOf(F({ partnerDrafts: 1 }))).key).toBe('send_draft');
    expect(nextOfWork('r1', workOf(sourcing({ asked: 2 }))).key).toBe('read_reply');
    expect(nextOfWork('r1', workOf(chosen())).key).toBe('review_price');
    expect(nextOfWork('r1', workOf(chosen({ quotationDraft: true }))).key).toBe('send_draft');
    expect(nextOfWork('r1', workOf(sent())).key).toBe('open');
  });
});
