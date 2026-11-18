import { describe, expect, it } from 'vitest';
import type { InboundContent, OutboundMessage } from '@marsa/channels';
import { wordingProblems } from '../src/cards.ts';
import {
  AMBIGUOUS, HELP, NONE_WAITING, NOT_ON_CARD, VOICE, awaitingIds, buttonId, handledText, movedText, nextCard, resolveReply, viaFor, type SentCard,
} from '../src/chat.ts';

// CHAT1: one card at a time per channel, a reply answers the card it quotes, a bare number only with one card waiting.

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

const body = (decisionId: string, options = ['send', 'call', 'dismiss']): OutboundMessage => ({
  type: 'card', text: 'MRS-4448 · Packing list gross weight is 560 kg below the other 6 documents.',
  buttons: options.map((o) => ({ id: buttonId(decisionId, o), title: o })),
});
const sent = (decisionId: string, providerMessageId: string, awaiting = true, options?: string[]): SentCard =>
  ({ decisionId, providerMessageId, body: body(decisionId, options), awaiting });
const text = (t: string): InboundContent => ({ type: 'text', text: t });

describe('which card a reply answers', () => {
  it('a button tap answers the card it belongs to', () => {
    expect(resolveReply({ type: 'button', id: buttonId(B, 'call'), title: 'I’ll call them' }, null, [sent(A, 'wamid.a')]))
      .toEqual({ kind: 'choose', decisionId: B, optionId: 'call' });
  });

  it('a button that is not a card option gets the help line', () => {
    expect(resolveReply({ type: 'button', id: 'row:other', title: 'Other' }, null, [])).toEqual({ kind: 'help' });
  });

  it('a quoted reply answers the quoted card', () => {
    expect(resolveReply(text('2'), 'wamid.a', [sent(A, 'wamid.a')])).toEqual({ kind: 'choose', decisionId: A, optionId: 'call' });
  });

  it('a quoted reply to an older card that is still open lands on that card, not the newest', () => {
    // Newest first, as the query returns them: B was sent after A, both still waiting.
    const cards = [sent(B, 'wamid.b'), sent(A, 'wamid.a')];
    expect(resolveReply(text('1'), 'wamid.a', cards)).toEqual({ kind: 'choose', decisionId: A, optionId: 'send' });
    expect(resolveReply(text(' 3 '), 'wamid.a', cards)).toEqual({ kind: 'choose', decisionId: A, optionId: 'dismiss' });
  });

  it('a quoted reply to a card no longer waiting still goes to that card (it then says who handled it)', () => {
    const cards = [sent(B, 'wamid.b'), sent(A, 'wamid.a', false)];
    expect(resolveReply(text('1'), 'wamid.a', cards)).toEqual({ kind: 'choose', decisionId: A, optionId: 'send' });
  });

  it('a quoted provider id from another channel matches nothing here, and applies to no card at all', () => {
    const cards = [sent(B, 'wamid.b'), sent(A, 'wamid.a')];
    expect(resolveReply(text('1'), 'wamid.other-channel', cards)).toEqual({ kind: 'ambiguous' });
    // Even with one card waiting: the person named a message, so the number is not moved onto another card.
    expect(resolveReply(text('1'), 'wamid.other-channel', [sent(B, 'wamid.b')])).toEqual({ kind: 'ambiguous' });
  });

  it('a quoted number past the card’s buttons is not on that card', () => {
    expect(resolveReply(text('3'), 'wamid.a', [sent(A, 'wamid.a', true, ['ok', 'open'])])).toEqual({ kind: 'not_on_card', decisionId: A });
  });

  it('a number quoting a snapshot picks its button, never a card', () => {
    const snap: SentCard = { decisionId: null, providerMessageId: 'wamid.s', awaiting: false,
      body: { type: 'card', text: 'MRS-4448 · 3 documents read.', buttons: [{ id: `snap:${C}:open`, title: 'Open shipment' }] } };
    expect(resolveReply(text('1'), 'wamid.s', [sent(A, 'wamid.a'), snap])).toEqual({ kind: 'snap_link', shipmentId: C, page: 'open' });
    expect(resolveReply(text('2'), 'wamid.s', [sent(A, 'wamid.a'), snap])).toEqual({ kind: 'help' });
  });

  it('quoted text that is not 1, 2 or 3 gets the help line', () => {
    expect(resolveReply(text('what is this'), 'wamid.a', [sent(A, 'wamid.a')])).toEqual({ kind: 'help' });
  });

  it('an unquoted 1, 2 or 3 applies when exactly one card is waiting', () => {
    expect(resolveReply(text('2'), null, [sent(A, 'wamid.a')])).toEqual({ kind: 'choose', decisionId: A, optionId: 'call' });
    // A card sent here but already answered does not count as waiting.
    expect(resolveReply(text('2'), null, [sent(B, 'wamid.b'), sent(A, 'wamid.a', false)])).toEqual({ kind: 'choose', decisionId: B, optionId: 'call' });
  });

  it('an unquoted 1, 2 or 3 with more than one card waiting applies to none of them', () => {
    expect(resolveReply(text('1'), null, [sent(B, 'wamid.b'), sent(A, 'wamid.a')])).toEqual({ kind: 'ambiguous' });
  });

  it('the same card logged twice is still one waiting card', () => {
    expect(resolveReply(text('1'), null, [sent(A, 'wamid.a2'), sent(A, 'wamid.a')])).toEqual({ kind: 'choose', decisionId: A, optionId: 'send' });
  });

  it('an unquoted number with nothing waiting is not applied', () => {
    expect(resolveReply(text('1'), null, [])).toEqual({ kind: 'none_waiting' });
    expect(resolveReply(text('1'), null, [sent(A, 'wamid.a', false)])).toEqual({ kind: 'none_waiting' });
  });

  it('other text, voice notes and stickers', () => {
    expect(resolveReply(text('4'), null, [sent(A, 'wamid.a')])).toEqual({ kind: 'help' });
    expect(resolveReply(text('12'), null, [sent(A, 'wamid.a')])).toEqual({ kind: 'help' });
    expect(resolveReply({ type: 'audio', mediaId: 'm', mimeType: 'audio/ogg' }, null, [])).toEqual({ kind: 'voice' });
    expect(resolveReply({ type: 'other', providerType: 'sticker' }, null, [])).toEqual({ kind: 'not_a_file' });
  });
});

describe('one card at a time', () => {
  const ranked = [{ id: A }, { id: B }, { id: C }];

  it('sends the top-ranked card this channel has not carried', () => {
    expect(nextCard(ranked, new Set(), [])).toEqual({ id: A });
    expect(nextCard(ranked, new Set([A]), [])).toEqual({ id: B });
  });

  it('sends nothing while a card sent here still waits for an answer', () => {
    expect(nextCard(ranked, new Set([A]), [A])).toBeNull();
    expect(nextCard(ranked, new Set([B]), [B])).toBeNull();
  });

  it('a waiting card that is no longer in the person’s list does not block the next one', () => {
    const OLD = '44444444-4444-4444-8444-444444444444';
    expect(nextCard(ranked, new Set([OLD]), [OLD])).toEqual({ id: A });
  });

  it('nothing when every card was already carried', () => {
    expect(nextCard(ranked, new Set([A, B, C]), [])).toBeNull();
  });
});

describe('a card already handled (rule 8)', () => {
  const chosenAt = new Date('2026-11-16T11:05:00Z'); // 14:05 in Qatar
  const card = (over: Partial<Parameters<typeof handledText>[0]> = {}) =>
    ({ shipment_reference: 'MRS-4448', status: 'chosen' as const, chosen_via: 'web' as const, chosen_at: chosenAt, ...over });

  it('says who handled it, where from the record, and when, reference first', () => {
    expect(handledText(card(), { name: 'Sara Ahmed', self: false }, 'Asia/Qatar')).toBe('MRS-4448: already handled by Sara Ahmed on the web, 16 Nov 2026, 14:05.');
    expect(handledText(card({ chosen_via: 'whatsapp' }), { name: 'Sara Ahmed', self: false }, 'Asia/Qatar'))
      .toBe('MRS-4448: already handled by Sara Ahmed on WhatsApp, 16 Nov 2026, 14:05.');
    expect(handledText(card({ chosen_via: 'whatsapp_sim' }), { name: 'Sara Ahmed', self: true }, null))
      .toBe('MRS-4448: already handled by you on WhatsApp, 16 Nov 2026, 14:05.');
  });

  it('a Telegram tap is recorded as telegram, and every kind maps to itself', () => {
    expect(viaFor({ kind: 'telegram' })).toBe('telegram');
    expect(viaFor({ kind: 'whatsapp' })).toBe('whatsapp');
    expect(viaFor({ kind: 'whatsapp_sim' })).toBe('whatsapp_sim');
    expect(handledText(card({ chosen_via: 'telegram' }), { name: 'Sara Ahmed', self: false }, 'Asia/Qatar'))
      .toBe('MRS-4448: already handled by Sara Ahmed on Telegram, 16 Nov 2026, 14:05.');
  });

  it('uses the person’s own time zone, and Qatar time when it is unknown', () => {
    expect(handledText(card(), { name: 'Sara Ahmed', self: false }, 'Europe/London')).toBe('MRS-4448: already handled by Sara Ahmed on the web, 16 Nov 2026, 11:05.');
    expect(handledText(card(), { name: 'Sara Ahmed', self: false }, 'Not/AZone')).toBe('MRS-4448: already handled by Sara Ahmed on the web, 16 Nov 2026, 14:05.');
  });

  it('without a name, still says where and when', () => {
    expect(handledText(card(), { name: null, self: false }, 'Asia/Qatar')).toBe('MRS-4448: already handled on the web, 16 Nov 2026, 14:05.');
  });

  it('an expired or withdrawn card says so', () => {
    expect(handledText(card({ status: 'expired', chosen_via: null, chosen_at: null }), { name: null, self: false }, null))
      .toBe('MRS-4448: this card has expired. A fresh card follows if it still needs you.');
    expect(handledText(card({ status: 'withdrawn', chosen_via: null, chosen_at: null }), { name: null, self: false }, null))
      .toBe('MRS-4448: this card is no longer needed. The problem changed or was fixed.');
  });
});

describe('every chat text passes the wording rules', () => {
  const at = new Date('2026-11-16T11:05:00Z');
  const texts = [
    HELP, VOICE, AMBIGUOUS, NONE_WAITING, NOT_ON_CARD,
    handledText({ shipment_reference: 'MRS-4448', status: 'chosen', chosen_via: 'web', chosen_at: at }, { name: 'Sara Ahmed', self: false }, 'Asia/Qatar'),
    handledText({ shipment_reference: 'MRS-4448', status: 'chosen', chosen_via: 'whatsapp', chosen_at: at }, { name: null, self: true }, 'Asia/Qatar'),
    handledText({ shipment_reference: 'MRS-4448', status: 'expired', chosen_via: null, chosen_at: null }, { name: null, self: false }, null),
    handledText({ shipment_reference: 'MRS-4448', status: 'withdrawn', chosen_via: null, chosen_at: null }, { name: null, self: false }, null),
  ];
  for (const t of texts) it(t, () => expect(wordingProblems(t)).toEqual([]));
});

describe('a card moved to someone else (FIX-CHAT8)', () => {
  it('says where it went, reference first, by the stored name or "someone else"', () => {
    expect(movedText('MRS-4448', 'Sara Ahmed')).toBe('MRS-4448: this question has moved to Sara Ahmed.');
    expect(movedText('MRS-4448', null)).toBe('MRS-4448: this question has moved to someone else.');
    expect(movedText('MRS-4448', '  ')).toBe('MRS-4448: this question has moved to someone else.');
    for (const t of [movedText('MRS-4448', 'Sara Ahmed'), movedText('MRS-4448', null)]) expect(wordingProblems(t)).toEqual([]);
  });

  it('no longer waits on this channel, so the next card goes', () => {
    // The query marks a reassigned card not awaiting; one-at-a-time then lets the next card through.
    const moved = sent(A, 'wamid.a', false);
    expect(awaitingIds([moved])).toEqual([]);
    expect(nextCard([{ id: B }], new Set([A]), awaitingIds([moved]))).toEqual({ id: B });
  });

  it('a quote of the moved card still finds that card (so the person hears where it went)', () => {
    expect(resolveReply(text('1'), 'wamid.a', [sent(A, 'wamid.a', false)])).toEqual({ kind: 'choose', decisionId: A, optionId: 'send' });
  });

  it('an unquoted number with only a moved card on the channel applies to nothing', () => {
    expect(resolveReply(text('1'), null, [sent(A, 'wamid.a', false)])).toEqual({ kind: 'none_waiting' });
  });
});
