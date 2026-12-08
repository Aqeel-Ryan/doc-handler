// WHATSAPP-TEMPLATES K5 (round 4.3): the customer line sends ONLY its three templates, and their words in code are exactly the record's (docs/records/WHATSAPP-TEMPLATES.md section 2), as submitted to Meta.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_TEMPLATES, isCustomerTemplate, QUOTE_BUTTONS } from '../src/whatsapp/index.ts';

const md = fs.readFileSync(path.join(import.meta.dirname, '../../../docs/records/WHATSAPP-TEMPLATES.md'), 'utf8');
const section2 = md.slice(md.indexOf('## 2. Customer templates'), md.indexOf('\n## 3.'));
const recorded = [...section2.matchAll(/\| Name \| `([a-z0-9_]+)`[\s\S]*?\| Body \| `([^`]+)` \|/g)].map((m) => ({ name: m[1]!, body: m[2]! }));

describe('the customer templates in code equal the record', () => {
  it('the same three names, the same words', () => {
    expect(recorded.map((r) => r.name).sort()).toEqual(Object.keys(CUSTOMER_TEMPLATES).sort());
    for (const r of recorded) expect(CUSTOMER_TEMPLATES[r.name as keyof typeof CUSTOMER_TEMPLATES].body, r.name).toBe(r.body);
  });
  it('the quotation template has the PDF header and the two buttons, in that order; the others have none', () => {
    expect(CUSTOMER_TEMPLATES.spot_quotation_attached.header).toBe('document');
    expect([...CUSTOMER_TEMPLATES.spot_quotation_attached.buttons]).toEqual(QUOTE_BUTTONS.map((b) => b.title));
    expect(section2).toMatch(/Two QUICK_REPLY buttons, in this order: `Accept`, `Ask a question`/);
    expect(CUSTOMER_TEMPLATES.spot_need_details.header).toBeNull();
    expect(CUSTOMER_TEMPLATES.spot_quotation_follow_up.buttons).toHaveLength(0);
  });
  it('nothing else is a customer template (a staff template can never go on the customer line)', () => {
    for (const n of ['spot_rfq_new', 'spot_more_updates', 'spot_quote_expiring', '', null]) expect(isCustomerTemplate(n), String(n)).toBe(false);
  });
});
