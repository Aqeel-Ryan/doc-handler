// WHATSAPP-TEMPLATES K3 (round 4.3): the follow-up's date is written as the quotation writes dates ("31 Dec 2026"), in the draft's words and in the template's parameter alike (the send hash covers the words).
import { describe, expect, it } from 'vitest';
import { followUpSentence, waDayText } from '@spot/intake/whatsapp';
import { dayText } from '../src/quotation/price-format.ts';

describe('the WhatsApp follow-up date', () => {
  it('is the quotation\'s own dayText form', () => {
    for (const d of ['2026-12-31', '2027-01-05', '2099-02-28']) expect(waDayText(d)).toBe(dayText(d));
    expect(followUpSentence('RFQ-2026-0042', '2026-12-31')).toBe('Your quotation RFQ-2026-0042 is valid until 31 Dec 2026. Reply here if you have questions.');
  });
});
