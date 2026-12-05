import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { upsertQuestionsDraft } from '../src/service/index.ts';

afterAll(closeDbs);
let n = 0;
/** One RFQ with one open question for a customer with the given language and contact name; `sentIn`: the languages of what was sent on earlier RFQs of the same customer. Returns the questions draft. */
async function run(o: { language: "en" | "ar" | "both"; contact: string | null; sentIn?: string[] }, mailText?: string) {
  const t = await makeCompany('Draft Co');
  return withTenant(appDb(), t, async (tx) => {
    const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, language) VALUES (app_current_tenant(), 'Gulf Bridge', 'gulf bridge', $1) RETURNING id`, [o.language])).rows[0].id;
    const k = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, $2, 'mona@gulfbridge.test') RETURNING id`, [c, o.contact ?? 'mona@gulfbridge.test'])).rows[0].id;
    for (const lang of o.sentIn ?? []) {
      const r = (await tx.query(`INSERT INTO rfq (tenant_id, reference, customer_id) VALUES (app_current_tenant(), $1, $2) RETURNING id`, [`RFQ-2026-7${String(++n).padStart(3, '0')}`, c])).rows[0].id;
      await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, language, sent_at, created_by) VALUES (app_current_tenant(), $1, 'quotation', 'sent', 'customer', '{a@b.test}', 's', 'b', $2, now(), 'x')`, [r, lang]);
    }
    const rfq = (await tx.query(`INSERT INTO rfq (tenant_id, reference, customer_id, contact_id, customer_email, open_questions) VALUES (app_current_tenant(), $1, $2, $3, 'mona@gulfbridge.test', '[{"field":"mode","text":"Which mode?"}]') RETURNING id`, [`RFQ-2026-7${String(++n).padStart(3, '0')}`, c, k])).rows[0].id;
    await upsertQuestionsDraft(tx, rfq, 'system:test', mailText === undefined ? {} : { mailText });
    return (await tx.query(`SELECT language, body FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_questions' AND status = 'draft'`, [rfq])).rows[0] as { language: string; body: string };
  });
}

describe('the questions draft: the customer\'s language, greeting them by name, from the template (no model)', () => {
  it('English: a customer on record in English, an English mail: "Hello Mona,"', async () => {
    const d = await run({ language: 'en', contact: 'Mona' }, 'Please quote 2 x 40HC.');
    expect(d.language).toBe('en'); expect(d.body).toMatch(/^Hello Mona,/); expect(d.body).not.toMatch(/[؀-ۿ]/);
  });
  it('Arabic: a customer recorded as Arabic', async () => {
    const d = await run({ language: 'ar', contact: 'منى' }, 'Please quote.');
    expect(d.language).toBe('ar'); expect(d.body).toMatch(/^السيد\/السيدة منى،/); expect(d.body).not.toMatch(/Hello/);
  });
  it('both: a customer recorded as both gets both, divided', async () => {
    const d = await run({ language: 'both', contact: 'Mona' });
    expect(d.language).toBe('both'); expect(d.body).toContain('Hello Mona,'); expect(d.body).toContain('السيد/السيدة Mona،'); expect(d.body).toContain('————————————');
  });
  it('unknown: nothing recorded, no habit, no mail text: English, the safe default; an Arabic mail makes it Arabic', async () => {
    expect((await run({ language: 'en', contact: 'Mona' })).language).toBe('en');
    expect((await run({ language: 'en', contact: 'Mona' }, 'نرجو عرض سعر لشحن حاوية')).language).toBe('ar');
  });
  it('a habit needs three earlier RFQs: with two the draft stays English, with three Arabic ones it is Arabic', async () => {
    expect((await run({ language: 'en', contact: 'Mona', sentIn: ['ar', 'ar'] }, 'Please quote.')).language).toBe('en');
    expect((await run({ language: 'en', contact: 'Mona', sentIn: ['ar', 'ar', 'ar'] }, 'Please quote.')).language).toBe('ar');
  });
  it('the greeting is never an address: a contact saved under their email gets "Hello,"', async () => {
    const d = await run({ language: 'en', contact: null }, 'Please quote.');
    expect(d.body).toMatch(/^Hello,/);
    expect(d.body.split('\n')[0]).not.toContain('@');
  });
});
