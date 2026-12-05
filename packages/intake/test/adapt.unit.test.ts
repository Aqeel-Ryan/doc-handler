import { describe, expect, it } from 'vitest';
import type { MailItem } from '@spot/mail';
import { toInbound } from '../src/service/adapt.ts';

// The mailbox read item as the intake gets it: every real file reaches the readers (a partner's scan, a PDF enquiry, an attached mail); a signature logo shown in the body does not.
const file = (filename: string, mime: string, inline = false, size = 4) => ({ filename, mime, size, inline, bytes: async () => new Uint8Array(size) });
const item = (attachments: MailItem['attachments']): MailItem => ({
  mailboxId: 'mb', providerId: 'p1', messageId: '<m1@test>', inReplyTo: null, references: [], threadKey: null, from: { address: 'rates@partner.test', name: 'Rates' }, replyTo: null,
  to: ['me@co.test'], cc: [], subject: 'Re: rate', receivedAt: new Date('2026-12-01T08:00:00Z'), text: 'Please see the attached scan.', rawHeaders: {}, attachments, senderCheck: { verified: true, note: null },
});

describe('toInbound', () => {
  it('keeps every real file (an image, a PDF, a spreadsheet and an attached mail) and drops what is shown inside the body', async () => {
    const m = await toInbound(item([file('rates-scan.jpg', 'image/jpeg'), file('rates.pdf', 'application/pdf'), file('rates.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), file('orig.eml', 'message/rfc822'), file('logo.png', 'image/png', true)]));
    expect(m.attachments.map((a) => a.filename)).toEqual(['rates-scan.jpg', 'rates.pdf', 'rates.xlsx', 'orig.eml']);
    expect(m.attachments[0]!.bytes).toHaveLength(4);
  });
  it('an attached mail over 15 MB is still left out', async () => {
    const m = await toInbound(item([file('big.eml', 'message/rfc822', false, 16 * 1024 * 1024)]));
    expect(m.attachments).toEqual([]);
  });
});
