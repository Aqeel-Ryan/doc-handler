import pg from 'pg';
import { expect, test } from '@playwright/test';
import { apiGet, apiSend, langOf } from './intake-support';
import { COMMON_MAILBOX, deliver, newMessageId, outbox, rfc822 } from './journey-support';
import { SEAWAY, answerOption, finish, handQuote, looksRight, mailRfq, optionOf, say, tag, toScreen } from './review-support';

// NEVER ASKED TWICE (decisions 43, 44, 45): what a person confirmed on an RFQ answers the same question on the same RFQ, shown tagged with an Undo that asks again; two independent mails that agree need no review; the
// customer's own answer to a question counts; acting on an unassigned RFQ claims it; "Same as RFQ-n" copies; "Send all" presses each partner request's own Send. Each test makes its own RFQ (English first, Arabic shorter: the
// tags and buttons are checked in both). Set-up that is not the point (a partner's typed price, a stored question) goes through the API or the test database, as in alerts.spec.ts.
test.describe.configure({ timeout: 300_000 });
void rfc822; void newMessageId;

const TAGS = {
  carried: ['Confirmed by you earlier on this RFQ', 'أكدتم ذلك سابقاً في هذا الطلب'],
  matched: ["Matches the customer's request", 'يطابق طلب العميل'],
  answered: ['Answered by the customer', 'أجاب عنه العميل'],
  copied: ['Copied from', 'منسوخ من'],
} as const;

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } finally { await c.end(); }
}
const newPartner = (page: import('@playwright/test').Page, name: string, routes = false) => (async () => {
  const p = await apiSend<{ id: string }>(page, 'POST', '/partners', { name, emails: [`rates@${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.test`], kind: 'shipping_line', country: 'CN', language: 'en' });
  if (routes) await apiSend(page, 'POST', `/partners/${p.id}/routes`, { mode: null, origin_country: 'CN', destination_country: 'QA' });
  return p.id;
})();
const COVERS = { origin: true, freight: true, destination: true };
const WORDS = 'Port to port, discharge at Hamad';

test.describe('asked once', () => {
  test('[asked:carried] an answer given once on this RFQ answers a later quote of the SAME partner that says the same: shown tagged "confirmed by you earlier", with an Undo that asks again', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    const a = `E2E Carry Alpha ${t}`;
    await newPartner(page, a);
    await handQuote(page, rfq.id, a, { amount: 900, covers: COVERS, coverageText: WORDS });
    // the person's own answer for the first quote (set-up: through the same route the screen uses)
    const first = await optionOf(page, rfq.id, a);
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/compare/choose`, { optionId: first.id, acknowledgedReasons: [], coverage: { answer: 'yes' } });
    // the same partner revises its price and says the same words
    await handQuote(page, rfq.id, a, { amount: 950, covers: COVERS, coverageText: WORDS });
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/compare/run`);   // the new price is compared
    await toScreen(page, rfq.id, 'price');
    await page.locator(`[data-testid="option-row"][data-partner="${a}"]`).first().getByTestId('choose').check();
    const auto = page.locator('[data-testid="auto-answer"][data-basis="carried"][data-field="coverage"]');
    await expect(auto).toBeVisible();
    await expect(auto.getByTestId('auto-tag')).toContainText(say(lang, ...TAGS.carried));
    await expect(page.getByTestId('coverage-ask')).toHaveCount(0);   // nothing to answer for it
    // Undo asks again
    await auto.getByTestId('auto-undo').click();
    await expect(auto).toHaveCount(0);
    await expect(page.getByTestId('coverage-ask')).toHaveCount(1);
    await finish(page, lang);
  });

  test('[asked:not_across_partners] the same sentence from ANOTHER partner is asked again (ruled 7 Dec: the partner is in the key)', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    const a = `E2E Carry Alpha ${t}`, b = `E2E Carry Beta ${t}`;
    await newPartner(page, a); await newPartner(page, b);
    await handQuote(page, rfq.id, a, { amount: 900, covers: COVERS, coverageText: WORDS });
    await handQuote(page, rfq.id, b, { amount: 1000, covers: COVERS, coverageText: WORDS });
    const first = await optionOf(page, rfq.id, a);
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/compare/choose`, { optionId: first.id, acknowledgedReasons: [], coverage: { answer: 'yes' } });
    await toScreen(page, rfq.id, 'price');
    await page.locator(`[data-testid="option-row"][data-partner="${b}"]`).first().getByTestId('choose').check();
    await expect(page.getByTestId('coverage-ask')).toHaveCount(1);
    await expect(page.locator('[data-testid="auto-answer"][data-basis="carried"][data-field="coverage"]')).toHaveCount(0);
    await finish(page, lang);
  });

  test('[asked:matched] the partner\'s mail and the customer\'s mail agree on the place: "matches the customer\'s request", no coverage question, Undo asks it', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    const name = `E2E Match Partner ${t}`;
    await newPartner(page, name);
    await handQuote(page, rfq.id, name, { amount: 950, covers: COVERS });
    // set-up: this quote came in a MAIL of the partner and says in words that it covers Hamad (a typed quote has no mail, so it would not count as a second source)
    await withDb(async (c) => {
      const q = (await c.query(`SELECT id, partner_id FROM partner_quote WHERE rfq_id = $1 ORDER BY created_at DESC LIMIT 1`, [rfq.id])).rows[0];
      const r = (await c.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, mail_hash, body) VALUES (app_current_tenant(), $1, $2, repeat('e', 64), 'rate') RETURNING id`, [rfq.id, q.partner_id])).rows[0];
      await c.query(`UPDATE partner_quote SET reply_id = $2, coverage = $3::jsonb WHERE id = $1`, [q.id, r.id, JSON.stringify({ from: 'port', to: 'port', covers_to: 'Hamad', text: null })]);
    });
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/compare/run`);
    await toScreen(page, rfq.id, 'price');
    await page.locator(`[data-testid="option-row"][data-partner="${name}"]`).first().getByTestId('choose').check();
    const auto = page.locator('[data-testid="auto-answer"][data-basis="matched"]');
    await expect(auto.getByTestId('auto-tag')).toContainText(say(lang, ...TAGS.matched));
    await expect(page.getByTestId('coverage-ask')).toHaveCount(0);
    await auto.getByTestId('auto-undo').click();
    await expect(page.getByTestId('coverage-ask')).toHaveCount(1);
    await finish(page, lang);
  });

  test('[asked:customer_answer] the customer\'s own clear answer to the question Spot drafted confirms the place, with their sentence; it is not asked again', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const customerMail = `ahmed@answers-${t}.test`;
    const arrived = await deliver(COMMON_MAILBOX, { from: customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `RFQ Shanghai to Doha ${t}`, text: say(lang, 'Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 18 tons. FOB.\nRegards,\nAhmed Saleh', 'السادة المحترمون،\nنرجو تسعير حاوية واحدة 40HC من شنغهاي إلى حمد.\nالبضاعة: بلاط سيراميك، 18 طن، FOB.\nمع التحية،\nأحمد صالح') });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    const id = arrived.rfqId!;
    await apiSend(page, 'POST', `/rfqs/${id}/claim`);
    // set-up: the destination was ambiguous when it was read, and Spot asked which one (the stored question, as the intake writes it)
    await withDb(async (c) => {
      await c.query(`UPDATE rfq_lane SET dest_locode = NULL, dest_text = 'Hamad port' WHERE rfq_id = $1 AND seq = 1`, [id]);
      const q = { field: 'destination', text: '“Hamad port” could be more than one place. Which one?', options: ['Doha (QADOH)', 'Hamad Port (QAHMD)'] };
      await c.query(`UPDATE rfq SET open_questions = $2::jsonb WHERE id = $1`, [id, JSON.stringify([q])]);
    });
    // the questions WENT to the customer: the draft of questions is made from the stored question and sent by the person's press of Send (the real route); a stored question that was never sent is never answered
    await apiSend(page, 'PATCH', `/rfqs/${id}`, {});
    const drafts = await apiGet<{ messages: Array<{ id: string; kind: string; status: string }> }>(page, `/rfqs/${id}`);
    const draft = drafts.messages.find((m) => m.kind === 'customer_questions' && m.status === 'draft');
    expect(draft, 'the questions draft').toBeTruthy();
    const hash = (await apiGet<{ hash: string }>(page, `/rfqs/${id}/messages/${draft!.id}`)).hash;
    await apiSend(page, 'POST', `/rfqs/${id}/messages/${draft!.id}/send`, { content_hash: hash });
    const questionId = (await outbox()).filter((m) => m.to.includes(customerMail)).at(-1)!.messageId!;
    await page.waitForTimeout(2500);   // the customer answers AFTER the questions went
    await deliver(COMMON_MAILBOX, { from: customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: RFQ Shanghai to Doha ${t}`, text: 'Hello,\nIt is Hamad Port.\nThanks', inReplyTo: questionId, references: [arrived.messageId, questionId] });
    await expect.poll(async () => (await apiGet<{ confirmations?: Array<{ basis: string }> }>(page, `/rfqs/${id}`)).confirmations?.map((c) => c.basis) ?? [], { timeout: 30_000 }).toContain('customer_answer');
    await toScreen(page, id, 'check');
    const tagLine = page.locator('[data-testid="auto-answer"][data-basis="customer_answer"]');
    await expect(tagLine.getByTestId('auto-tag')).toContainText(say(lang, ...TAGS.answered));
    await expect(tagLine.getByTestId('auto-sentence')).toContainText('It is Hamad Port.');
    const d = await apiGet<{ lanes: Array<{ dest: { locode: string | null } }>; readiness: { partnerRequests: { missing: Array<{ field: string }> } } }>(page, `/rfqs/${id}`);
    expect(d.lanes[0]!.dest.locode).toBe('QAHMD');
    expect(d.readiness.partnerRequests.missing.map((m) => m.field)).not.toContain('destination');
    // Undo asks again: the place is empty and the question is open again
    await tagLine.getByTestId('auto-undo').click();
    await expect(page.locator('[data-testid="auto-answer"][data-basis="customer_answer"]')).toHaveCount(0);
    expect((await apiGet<{ lanes: Array<{ dest: { locode: string | null } }> }>(page, `/rfqs/${id}`)).lanes[0]!.dest.locode).toBeNull();
    await finish(page, lang);
  });

  test('[asked:same_as] "Same as RFQ-n" copies the confirmed places and cargo of an earlier RFQ of this customer, tagged, and offers only the person\'s own RFQs', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const customerMail = `ahmed@repeat-${t}.test`;
    const first = await mailRfq(page, lang, t, { customerMail, subject: `RFQ first ${t}` });
    // the second order: the customer is the same and the request states nothing yet (so there is something to fill in)
    const made = await apiSend<{ id: string; reference: string }>(page, 'POST', '/rfqs', { customer: { name: first.customer, email: customerMail, contactName: 'Ahmed Saleh' }, lane: { mode: 'FCL', equipment: {} }, source: 'form' });
    const second = { id: made.id, reference: made.reference };
    const addressBefore = (await apiGet<{ rfq: { customerAddress: { confirmed: boolean } | null } }>(page, `/rfqs/${second.id}`)).rfq.customerAddress?.confirmed ?? false;
    await toScreen(page, second.id, 'check');
    const pick = page.getByTestId('same-as-select');
    await expect(pick).toBeVisible();
    await expect(pick.locator('option')).toHaveCount(2);   // the prompt and the one earlier RFQ
    await expect(pick.locator(`option[value="${first.id}"]`)).toContainText(first.reference);
    await pick.selectOption(first.id);
    await expect(page.getByTestId('same-as-msg')).toHaveCount(0);   // choosing copies nothing: a second, explicit press does
    await page.getByTestId('same-as-copy').click();
    await expect(page.getByTestId('same-as-msg')).toBeVisible();
    const line = page.locator('[data-testid="auto-answer"][data-basis="copied"]').first();
    await expect(line.getByTestId('auto-tag')).toContainText(say(lang, ...TAGS.copied));
    await expect(line.getByTestId('auto-tag')).toContainText(first.reference);
    const d = await apiGet<{ rfq: { customerAddress: { confirmed: boolean } | null }; quotationSent?: boolean }>(page, `/rfqs/${second.id}`);
    expect(d.rfq.customerAddress?.confirmed ?? false).toBe(addressBefore);   // the customer's address confirmation is never copied: it is what it was
    // Undo asks again: what the copy filled is empty again and the tag is gone
    await line.getByTestId('auto-undo').click();
    await expect(page.locator('[data-testid="auto-answer"][data-basis="copied"]')).toHaveCount(0);
    expect((await apiGet<{ lanes: Array<{ dest: { locode: string | null } }> }>(page, `/rfqs/${second.id}`)).lanes[0]!.dest.locode).toBeNull();
    await finish(page, lang);
  });

  test('[asked:claim] "Looks right, ask the partners" on an unassigned RFQ claims it: there is no separate claim press', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t, { claim: false });
    expect((await apiGet<{ rfq: { assignee: unknown } }>(page, `/rfqs/${rfq.id}`)).rfq.assignee).toBeNull();
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    const d = await apiGet<{ rfq: { assignee: { name: string } | null }; timeline: Array<{ kind: string }> }>(page, `/rfqs/${rfq.id}`);
    expect(d.rfq.assignee?.name).toBeTruthy();
    expect(d.timeline.filter((e) => e.kind === 'rfq.claimed')).toHaveLength(1);
    await finish(page, lang);
  });

  test('[asked:send_all] one press of Send all sends each partner request through its own Send: a request that is stopped stays behind with its reason', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const rfq = await mailRfq(page, lang, t);
    await newPartner(page, `E2E Sendall One ${t}`, true); await newPartner(page, `E2E Sendall Two ${t}`, true);
    await toScreen(page, rfq.id, 'check');
    await looksRight(page, lang);
    const drafts = page.locator('[data-testid="sourcing-draft"]').filter({ has: page.getByTestId('sdraft-send') });
    const n = await drafts.count();
    expect(n).toBeGreaterThanOrEqual(2);
    const before = (await outbox()).length;
    await expect(page.getByTestId('send-all')).toBeVisible();
    expect((await outbox()).length).toBe(before);   // showing the button sends nothing
    // one request is being edited and not saved: its own Send holds it back (what goes is what was read)
    const bad = drafts.nth(n - 1);
    await bad.locator('textarea[name="sdraftBody"]').fill('Please quote this shipment, changed just now and not saved.');
    await page.getByTestId('send-all').click();
    const result = page.getByTestId('send-all-result');
    await expect(result).toBeVisible({ timeout: 60_000 });
    await expect(result).toHaveAttribute('data-behind', '1');
    await expect(result).toHaveAttribute('data-sent', String(n - 1));
    await expect.poll(async () => (await outbox()).length - before).toBe(n - 1);
    const left = page.locator('[data-testid="sourcing-draft"]').filter({ has: page.getByTestId('sdraft-send') });
    await expect(left).toHaveCount(1);
    await expect(left.getByTestId('sdraft-msg')).toBeVisible();   // it says why
    await finish(page, lang);
  });
});
void SEAWAY; void answerOption;
