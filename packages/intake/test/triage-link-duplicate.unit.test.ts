import { describe, expect, it } from 'vitest';
import { TRIAGE_KINDS, likelyDuplicate, linkKeys, mightBeEnquiry, needsPerson, noiseReason, refsInNewText, hashMessageIdKey, type DupRfq } from '../src/index.ts';
import { resolver } from './fixtures/ports.ts';

describe('triage', () => {
  it('automatic, bulk and no-reply mail never reaches a person', () => {
    expect(noiseReason({ from: 'no-reply@x.example', subject: 'rates', body: '' })).toMatch(/no-reply/);
    expect(noiseReason({ from: 'a@x.example', subject: 'Our newsletter', body: 'click to unsubscribe' })).toMatch(/bulk/);
    expect(noiseReason({ from: 'a@x.example', subject: 'Automatic reply: out of office', body: '' })).not.toBeNull();
    expect(noiseReason({ from: 'a@x.example', subject: 'Quote', body: 'please quote' })).toBeNull();
    expect(mightBeEnquiry({ from: 'no-reply@x.example', subject: 'Quote', body: 'please quote 40HC' }, resolver)).toBeNull();
  });
  it('a possible enquiry is never dropped: shipping words, a price ask, Arabic', () => {
    expect(mightBeEnquiry({ from: 'a@x.example', subject: 'Price', body: 'Can you ship 2 pallets of tiles from Santos?' }, resolver)).not.toBeNull();
    expect(mightBeEnquiry({ from: 'a@x.example', subject: 'عرض سعر', body: 'نريد عرض سعر لحاوية' })).toMatch(/Arabic/);
    expect(mightBeEnquiry({ from: 'a@x.example', subject: 'Hello', body: 'Lunch on Thursday?' }, resolver)).toBeNull();
  });
  it('needsPerson kinds match triage_item.kind', () => {
    expect([...TRIAGE_KINDS]).toEqual(['unreadable', 'inside_other', 'inside_unverified', 'unverified_sender', 'ambiguous_link', 'processing_failed', 'other']);
    const n = needsPerson('processing_failed', 'x'.repeat(500));
    expect(n.kind).toBe('processing_failed');
    expect(n.reason.length).toBe(400);
  });
});

describe('link keys', () => {
  it('hashes the thread, Message-ID, In-Reply-To and References; nearest ancestor first', () => {
    const k = linkKeys({ threadKey: 'Conv-1', messageId: '<m3@x>', inReplyTo: ['<m2@x>'], references: ['<m1@x>', '<m2@x>'] });
    expect(k.thread).toMatch(/^[0-9a-f]{64}$/);
    expect(k.messageId).toBe(hashMessageIdKey('<M3@X>'));
    expect(k.lookup.map((l) => l.kind)).toEqual(['message_id', 'message_id', 'thread']);
    expect(k.lookup[0]!.key).toBe(hashMessageIdKey('m2@x'));   // brackets and case do not matter
    expect(JSON.stringify(k)).not.toContain('Conv-1');
  });
  it('no keys when the mail carries none', () => {
    expect(linkKeys({ threadKey: null, messageId: null, inReplyTo: [], references: [] }).lookup).toEqual([]);
  });
  it('an RFQ reference counts only in the NEW text', () => {
    expect(refsInNewText('Thanks, please go ahead with RFQ-2026-0012.\n\nOn Tue, 10 Nov 2026, Sara wrote:\n> RFQ-2026-0003 earlier')).toEqual(['RFQ-2026-0012']);
    expect(refsInNewText('Yes, confirmed.\n\nOn Tue, 10 Nov 2026, Sara wrote:\n> Re RFQ-2026-0003: quotation attached')).toEqual([]);
    expect(refsInNewText('rfq-2026-0012 and RFQ-2026-0012')).toEqual(['RFQ-2026-0012']);
  });
});

describe('the duplicate guard', () => {
  const now = new Date('2026-11-12T00:00:00Z');
  const lane = { origin: { locode: 'CNSGH', text: 'Shanghai' }, dest: { locode: 'QAHMD', text: 'Hamad' } };
  const existing: DupRfq = { id: 'r1', customerId: 'c1', status: 'open', createdAt: new Date('2026-11-05T00:00:00Z'), lanes: [lane], readyDate: '2026-11-20', equipment: 'FCL 2x40HC', customerRef: 'PO-100', goods: 'auto parts' };
  const cand: DupRfq = { customerId: 'c1', lanes: [lane], readyDate: '2026-11-20', equipment: 'FCL 2x40HC', customerRef: 'PO-100', goods: 'Auto parts' };

  it('the same customer, route and shipment within 14 days is flagged', () => {
    expect(likelyDuplicate(cand, [existing], now)?.id).toBe('r1');
    expect(likelyDuplicate({ ...cand, customerId: null, customerEmail: 'a@x.example' }, [{ ...existing, customerId: null, customerEmail: 'A@x.example' }], now)?.id).toBe('r1');
  });
  it('a regular shipper\'s weekly shipment (another ready date or reference) is not flagged', () => {
    expect(likelyDuplicate({ ...cand, readyDate: '2026-11-27', customerRef: 'PO-101' }, [existing], now)).toBeNull();
    expect(likelyDuplicate({ ...cand, readyDate: '2026-11-27' }, [existing], now)).toBeNull();  // one field differs: none may differ
  });
  it('needs at least three fields that agree', () => {
    expect(likelyDuplicate({ ...cand, customerRef: null, goods: null }, [existing], now)).toBeNull();
    expect(likelyDuplicate({ ...cand, customerRef: null }, [existing], now)?.id).toBe('r1');
  });
  it('another customer, another place, or an older RFQ is not flagged', () => {
    expect(likelyDuplicate({ ...cand, customerId: 'c2' }, [existing], now)).toBeNull();
    expect(likelyDuplicate({ ...cand, lanes: [{ ...lane, dest: { locode: 'AEJEA', text: 'Jebel Ali' } }] }, [existing], now)).toBeNull();
    expect(likelyDuplicate(cand, [{ ...existing, createdAt: new Date('2026-10-20T00:00:00Z') }], now)).toBeNull();
  });
  it('only against RFQs that are open or paused', () => {
    for (const status of ['won', 'lost', 'expired', 'cancelled']) expect(likelyDuplicate(cand, [{ ...existing, status }], now), status).toBeNull();
    expect(likelyDuplicate(cand, [{ ...existing, status: 'paused' }], now)?.id).toBe('r1');
  });
  it('unresolved places compare by their normalised text; a code and a text-only place compare by text', () => {
    const t = { origin: { text: 'Santos' }, dest: { text: 'Jebel  Ali' } };
    expect(likelyDuplicate({ ...cand, lanes: [t] }, [{ ...existing, lanes: [{ origin: { text: 'SANTOS.' }, dest: { text: 'jebel ali' } }] }], now)?.id).toBe('r1');
    expect(likelyDuplicate(cand, [{ ...existing, lanes: [{ origin: { text: 'Shanghai' }, dest: { text: 'Hamad' } }] }], now)?.id).toBe('r1');
  });
  it('two-lane sets compare as a set, in any order', () => {
    const l2 = { origin: { locode: 'QAHMD' }, dest: { locode: 'QADOH' } };
    expect(likelyDuplicate({ ...cand, lanes: [l2, lane] }, [{ ...existing, lanes: [lane, l2] }], now)?.id).toBe('r1');
    expect(likelyDuplicate({ ...cand, lanes: [lane] }, [{ ...existing, lanes: [lane, l2] }], now)).toBeNull();
  });
});
