// Owner, 14 Dec 2026 (decisions 81 and 83): the customer's name from the address and the signature, and what a draft may tell a customer.
import { describe, expect, it } from 'vitest';
import { deriveNames, signatureCompany } from '../src/service/customer-name.ts';
import { composeQuestions } from '../src/service/drafts.ts';

const names = (email: string, body = '') => deriveNames({ readName: null, senderName: 'Sender Name', email, body });

describe('the customer name (decision 81)', () => {
  it('a business address gives the company from the domain and the person from the part before the @', () => {
    expect(names('rashid.ali@gulfbuild.com')).toMatchObject({ companyFromText: 'Gulfbuild', contactName: 'Rashid Ali' });
    expect(names('rashid@gulfbuild.com', 'Regards,\nRashid, Manager, Gulfbuild Trading LLC').companyFromText).toBe('Gulfbuild Trading LLC');
    expect(names('shipping@gulfbuild.com').contactName).toBe('Sender Name');
  });
  it('a webmail address gives the signature company, else the part before the @; a person is never taken for a company', () => {
    expect(names('someone202@gmail.com', 'Pls quote.\n\nBest Regards,\nAlfardan Spares').companyFromText).toBe('Alfardan Spares');
    expect(signatureCompany('Thanks,\nKhalid')).toBeNull();
    expect(signatureCompany('Regards,\nKhalid\nLogistics Manager')).toBeNull();
    expect(names('khalid@gmail.com', 'Thanks,\nKhalid')).toMatchObject({ companyFromText: null, fallback: { name: 'Khalid', source: 'contact' } });
  });
});

describe('what a customer draft says (decision 83)', () => {
  it('no place read by our rule, no suggested value, no doubt of ours, nothing twice', () => {
    const weight = { field: 'weight_kg', text: '“24 tons” taken as metric tonnes: 24,000 kg' };
    const { body } = composeQuestions({ language: 'en', reference: 'RFQ-1', contactName: null, questions: [], assumptions: [
      weight, weight, { field: 'place', text: 'taken as Doha, Qatar' }, { field: 'destination', text: '“Doha” taken as Doha, Qatar' },
      { field: 'ready_date', text: 'No date is set until you confirm one.', suggest: '2026-12-21' } as { field: string; text: string },
      { field: 'goods', text: 'The cargo was read from the mail but is not certain' },
      { field: 'mail', text: 'The rules could not read this mail.' }, { field: 'parties', text: 'No shipper was taken.' }, { field: 'goods', text: ' ' },
    ] });
    expect(body.split('\n').filter((l) => l.startsWith('- '))).toEqual([`- ${weight.text}`]);
  });
});
