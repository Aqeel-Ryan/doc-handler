import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { addressDraft, composeQuestions, createRfq, setReplyBasis, upsertQuestionsDraft, type NewRfq } from '../src/service/index.ts';

afterAll(closeDbs);
const lane = { mode: 'FCL' as const, originText: 'Shanghai', originLocode: null, destText: 'Doha', destLocode: null, equipment: {} };
const base: NewRfq = { source: 'inside_mail', actor: 'system:intake', lane, assignment: { assigneeId: null, how: null, note: null } };
const Q = [{ field: 'destination', text: 'Which port do you mean by "Doha"?', options: ['Hamad Port', 'Doha Port'] }];
const A = [{ field: 'dates', text: 'The date 04/12/2026 was read as 4 December 2026.' }];

describe('who the draft goes to', () => {
  const o = { customerEmail: 'ahmed@abc-trading.test', requesterEmail: 'boss@ourco.test', commonMailbox: 'rfq@ourco.test', originalMessageId: '<orig-1@abc>', originalSubject: 'Fwd: RE: Quote please', reference: 'RFQ-2026-0001' };
  it('goes to the customer, never the inside sender; the common mailbox is in Cc', () => {
    const a = addressDraft({ ...o, basis: 'customer' });
    expect(a.to).toEqual(['ahmed@abc-trading.test']); expect(a.cc).toEqual(['rfq@ourco.test']);
    expect([...a.to, ...a.cc]).not.toContain('boss@ourco.test');
  });
  it('one click sends it to the requester instead; the customer is then not addressed', () => {
    const a = addressDraft({ ...o, basis: 'requester' });
    expect(a.to).toEqual(['boss@ourco.test']); expect(a.cc).toEqual(['rfq@ourco.test']);
  });
  it('sets In-Reply-To and References when the original Message-ID is known; otherwise "Re: subject" alone', () => {
    const known = addressDraft({ ...o, basis: 'customer' });
    expect(known.inReplyTo).toBe('<orig-1@abc>'); expect(known.references).toEqual(['<orig-1@abc>']); expect(known.subject).toBe('Re: Quote please');
    const unknown = addressDraft({ ...o, originalMessageId: null, basis: 'customer' });
    expect(unknown.inReplyTo).toBeNull(); expect(unknown.references).toEqual([]); expect(unknown.subject).toBe('Re: Quote please');
    expect(addressDraft({ ...o, originalSubject: null, originalMessageId: null, basis: 'customer' }).subject).toBe('Re: RFQ-2026-0001');
  });
  it('the common mailbox is not listed twice when it is the addressee', () => {
    const a = addressDraft({ ...o, customerEmail: 'rfq@ourco.test', basis: 'customer' });
    expect(a.to).toEqual(['rfq@ourco.test']); expect(a.cc).toEqual([]);
  });
});

describe('the questions draft', () => {
  it('states the questions and the assumptions, in English, Arabic, or both', () => {
    const en = composeQuestions({ language: 'en', reference: 'RFQ-2026-0001', contactName: 'Ahmed', questions: Q, assumptions: A }).body;
    expect(en).toContain('Hello Ahmed,'); expect(en).toContain('RFQ-2026-0001'); expect(en).toContain('Choices: Hamad Port; Doha Port'); expect(en).toContain('Tell us only if any of it is wrong');
    const ar = composeQuestions({ language: 'ar', reference: 'RFQ-2026-0001', contactName: null, questions: Q, assumptions: A }).body;
    expect(ar).toMatch(/[؀-ۿ]/); expect(ar).toContain('RFQ-2026-0001'); expect(ar).not.toContain('Hello');
    const both = composeQuestions({ language: 'both', reference: 'RFQ-2026-0001', contactName: null, questions: Q, assumptions: A }).body;
    expect(both).toContain('Hello,'); expect(both).toContain('————————————'); expect(both).toMatch(/[؀-ۿ]/);
  });

  it('one open draft per RFQ, written from the RFQ itself, addressed to the customer with the common mailbox in Cc, the inside sender in neither', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      await tx.query(`UPDATE company_setting SET common_mailbox_address = 'rfq@ourco.test'`);
      const cust = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, language) VALUES (app_current_tenant(), 'ABC Trading', 'abc trading', 'both') RETURNING id`)).rows[0].id;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Ahmed', 'ahmed@abc-trading.test') RETURNING id`, [cust])).rows[0].id;
      const rfq = await createRfq(tx, { ...base, customerId: cust, contactId: contact, requestedByEmail: 'boss@ourco.test', requestedByName: 'Boss', threadMessageId: '<orig-1@abc>', threadSubject: 'Fwd: Quote please', openQuestions: Q, assumptions: A });
      const id1 = await upsertQuestionsDraft(tx, rfq.id);
      const id2 = await upsertQuestionsDraft(tx, rfq.id);
      expect(id1).toBeTruthy(); expect(id2).toBe(id1);   // refreshed, not duplicated
      const m = (await tx.query(`SELECT * FROM rfq_message WHERE rfq_id = $1`, [rfq.id])).rows;
      expect(m).toHaveLength(1);
      expect(m[0]).toMatchObject({ kind: 'customer_questions', status: 'draft', recipient_basis: 'customer', to_addrs: ['ahmed@abc-trading.test'], cc_addrs: ['rfq@ourco.test'], language: 'both', in_reply_to: '<orig-1@abc>', subject: 'Re: Quote please' });
      expect([...m[0].to_addrs, ...m[0].cc_addrs]).not.toContain('boss@ourco.test');
      expect(m[0].body).toContain('Hello Ahmed,');
    });
  });

  it('"send to the requester instead" re-addresses the draft and is recorded on the timeline and in the audit log; it can be undone', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const rfq = await createRfq(tx, { ...base, customerEmail: 'ahmed@abc-trading.test', requestedByEmail: 'boss@ourco.test', openQuestions: Q });
      await upsertQuestionsDraft(tx, rfq.id);
      await setReplyBasis(tx, rfq.id, 'requester', 'user:u1');
      let m = (await tx.query(`SELECT to_addrs, recipient_basis FROM rfq_message WHERE rfq_id = $1`, [rfq.id])).rows[0];
      expect(m).toMatchObject({ to_addrs: ['boss@ourco.test'], recipient_basis: 'requester' });
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'draft.readdressed'`, [rfq.id])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'rfq.reply_basis_changed'`)).rows[0].n).toBe(1);
      await setReplyBasis(tx, rfq.id, 'customer', 'user:u1');
      m = (await tx.query(`SELECT to_addrs, recipient_basis FROM rfq_message WHERE rfq_id = $1`, [rfq.id])).rows[0];
      expect(m).toMatchObject({ to_addrs: ['ahmed@abc-trading.test'], recipient_basis: 'customer' });
    });
  });

  it('with nobody inside who asked, there is no requester to send to; with nothing to ask there is no draft', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const rfq = await createRfq(tx, { ...base, customerEmail: 'ahmed@abc-trading.test', openQuestions: Q });
      await expect(setReplyBasis(tx, rfq.id, 'requester', 'user:u1')).rejects.toThrow(/no requester/);
      const none = await createRfq(tx, { ...base, customerEmail: 'x@y.test' });
      expect(await upsertQuestionsDraft(tx, none.id)).toBeNull();
      await tx.query(`UPDATE rfq SET open_questions = '[]', assumptions = '[]' WHERE id = $1`, [rfq.id]);
      await upsertQuestionsDraft(tx, rfq.id);
      expect((await tx.query(`SELECT status FROM rfq_message WHERE rfq_id = $1`, [rfq.id])).rows).toEqual([]);   // never created (no draft yet existed)
    });
  });

  it('a draft is only ever created as a draft, and cannot be created as sent', async () => {
    const t = await makeCompany();
    await withTenant(appDb(), t, async (tx) => {
      const rfq = await createRfq(tx, { ...base, customerEmail: 'a@b.test', openQuestions: Q });
      await upsertQuestionsDraft(tx, rfq.id);
      expect((await tx.query(`SELECT status FROM rfq_message`)).rows.every((r) => r.status === 'draft')).toBe(true);
    });
  });
});
