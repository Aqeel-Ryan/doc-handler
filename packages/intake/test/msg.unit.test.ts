import { describe, expect, it } from 'vitest';
import { makeInsideCheck, unwrapForwards } from '../src/index.ts';
import { buildMsg } from './fixtures/msg.ts';
import { mail } from './fixtures/ports.ts';

describe('an attached Outlook .msg', () => {
  it('is opened and its sender is the customer', async () => {
    const msg = buildMsg({ subject: 'RFQ Shanghai to Hamad', body: 'Please quote 2 x 40HC from Shanghai to Hamad.', fromAddress: 'ahmed@argus.example', fromName: 'Ahmed Saleh' });
    const u = await unwrapForwards(mail({ subject: 'FW: RFQ', text: 'see attached', attachments: [{ filename: 'RFQ.msg', mime: 'application/vnd.ms-outlook', bytes: msg }] }), makeInsideCheck({ userEmails: [], companyDomains: ['marsa.example'] }));
    expect(u.status).toBe('found');
    expect(u.outside).toMatchObject({ from: 'ahmed@argus.example', via: 'attached' });
    expect(u.outside!.subject?.trim()).toBe('RFQ Shanghai to Hamad');
    expect(u.outside!.body).toContain('Please quote 2 x 40HC');
  });
});
