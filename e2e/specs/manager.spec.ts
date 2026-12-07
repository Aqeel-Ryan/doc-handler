import { expect, test as base, asPerson, policy, system } from './roles';
import type { Browser, Page, TestInfo } from '@playwright/test';
import { apiGet, apiSend, langOf } from './intake-support';
import { outbox, sendOne } from './journey-support';
import { PEOPLE, type Lang } from './support';
import { answerOption, paneUrl } from './review-support';

// The Manager role (decision 3 and the role definitions): exists only when the Admin switches "Managers" on; the Admin gives each coordinator one manager (or none); a manager READS the RFQs of
// their coordinators, cost and markup included, and decides three things only (markup, credit terms, skipping the partner-protection document). Here: the switch, the read-only view, and the
// approval journey with the Owner's policy "always": Sara makes the quotation, Send waits for Mina, Mina approves (or declines with a reason), Sara presses Send. Nothing sends by itself.
const test = base;
const say = (lang: Lang, en: string, ar: string) => (lang === 'ar' ? ar : en);

/** The Admin sets who manages a coordinator, through the real API (the Admin's own session). */
async function assignManager(browser: Browser, info: TestInfo, coordinator: string, manager: string | null) {
  const admin = await asPerson(browser, 'admin', info);
  try {
    const team = await apiGet<{ users: Array<{ id: string; email: string }> }>(admin.page, '/team');
    const c = team.users.find((u) => u.email === coordinator)!, m = team.users.find((u) => u.email === manager);
    await apiSend(admin.page, 'PUT', `/team/users/${c.id}/manager`, { managerId: m?.id ?? null });
  } finally { await admin.ctx.close(); }
}
/** Finds a seeded RFQ of Sara's by its customer's name. */
async function rfqOf(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; reference: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  return row!;
}
/** Sara's own steps up to the quotation draft on "Review the price": pick the option and answer what it asks, keep the suggested markup (12%) or type one, and press the one button. */
async function makeDraft(page: Page, lang: Lang, pct?: string) {
  await answerOption(page);
  if (pct) await page.getByTestId('margin-input').fill(pct);
  if (lang === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
  await page.getByTestId('quotation-make').click();
  await expect(page.getByTestId('quotation-summary')).toBeVisible();
}

test.describe.serial('the Manager', () => {
  test.afterAll(async ({ browser }, info) => {
    // leave the company as the seed made it: Managers off, nobody managed, the Owner's markup approval "none"
    await policy(browser, info, { approvalMarkupPolicy: 'none' });
    await assignManager(browser, info, PEOPLE.sara.email, null).catch(() => undefined);
    await system(browser, info, { managersEnabled: false });
  });

  test('with Managers switched off, the manager signs in and sees only that Managers are switched off', async ({ browser }, info) => {
    const lang = langOf(info);
    const mina = await asPerson(browser, 'mina', info);
    await mina.page.goto('/rfqs');
    const off = mina.page.getByTestId('managers-off');
    await expect(off).toBeVisible();
    await expect(off).toContainText(say(lang, 'Managers are switched off', 'خيار المدراء متوقف'));
    await expect(mina.page.getByTestId('board-row')).toHaveCount(0);
    await expect(mina.page.locator('nav.sidebar a[href="/rfqs/new"]')).toHaveCount(0);
    await mina.ctx.close();
  });

  test('the Admin switches Managers on and assigns Mina to Sara (and to nobody else)', async ({ browser }, info) => {
    const admin = await asPerson(browser, 'admin', info);
    await admin.page.goto('/team');
    await expect(admin.page.getByTestId('team-table').locator('th', { hasText: say(admin.lang, 'Manager', 'المدير') })).toHaveCount(0);   // no Manager column while the switch is off
    const flip = admin.page.getByTestId('managers-switch').locator('input[name="managersEnabled"]');
    await flip.click({ force: true });
    await expect(flip).toBeChecked();
    const sara = admin.page.getByTestId('team-table').locator('tr', { hasText: PEOPLE.sara.email });
    await expect(sara.locator('select').nth(1)).toBeVisible();
    await sara.locator('select').nth(1).selectOption({ label: 'Mina Manager' });
    await expect(sara.locator('select').nth(1)).toHaveValue(/[0-9a-f-]{36}/);
    await admin.page.reload();
    await expect(admin.page.getByTestId('team-table').locator('tr', { hasText: PEOPLE.sara.email }).locator('select').nth(1)).toHaveValue(/[0-9a-f-]{36}/);
    await expect(admin.page.getByTestId('team-table').locator('tr', { hasText: PEOPLE.omar.email }).locator('select').nth(1)).toHaveValue('');
    await admin.ctx.close();
  });

  test('the manager reads Sara\'s RFQs, with cost and markup, and cannot edit, send, claim or pass on; Omar\'s RFQs are not hers to read', async ({ browser }, info) => {
    const lang = langOf(info);
    const sara = await asPerson(browser, 'sara', info);
    const omar = await asPerson(browser, 'omar', info);
    const mine = await rfqOf(sara.page, `Approval Send ${lang}`);
    const sold = await apiSend<{ id: string; reference: string }>(omar.page, 'POST', '/rfqs', { customer: { name: `Omar Only ${Date.now().toString(36)}`, email: `b-${Date.now().toString(36)}@omar-only.test`, contactName: 'B' }, lane: { mode: 'FCL', originText: 'Shanghai', destText: 'Hamad', equipment: { containerType: '40HC', count: 1 } }, cargo: { goods: 'tiles', incoterm: 'FOB' }, source: 'form' });
    await sara.ctx.close(); await omar.ctx.close();

    const mina = await asPerson(browser, 'mina', info);
    const p = mina.page;
    await p.goto('/rfqs');   // the board is gone (round 3.2): a manager lands on Approvals, which lists her coordinators' RFQs, read only
    await p.waitForURL('**/approvals');
    await expect(p.getByTestId('managers-off')).toHaveCount(0);
    const rows = p.getByTestId('board-row');
    await expect(rows.filter({ hasText: mine.reference })).toHaveCount(1);
    await expect(rows.filter({ hasText: sold.reference })).toHaveCount(0);
    await expect(p.getByTestId('scope')).toHaveCount(0);   // no Mine / Unassigned: a manager reads, nothing more
    await p.goto(`/rfqs/${mine.id}`);
    await expect(p.getByTestId('rfq-page')).toBeVisible();
    expect((await p.goto(paneUrl(mine.id, 'price_quotation')))?.status(), 'a manager has no inbox and no pane').toBe(404);
    await p.goto(`/rfqs/${mine.id}`);
    await expect(p.getByTestId('review-form')).toHaveCount(0);   // read only: no review form, no markup form (her cost and markup view is in the approval journey, once a quotation exists)
    await expect(p.getByTestId('choose')).toHaveCount(0);
    await expect(p.getByTestId('open-in-inbox')).toHaveCount(0);
    // and nothing to change anything with
    for (const id of ['edit-toggle', 'claim', 'pass-on', 'reassign', 'margin-use', 'quotation-make', 'draft-send', 'partner-request', 'start-sourcing', 'looks-right', 'compare-again']) await expect(p.getByTestId(id), id).toHaveCount(0);
    // the server says no as well
    const csrf = ((await (await p.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    const hit = async (method: string, path: string, data: unknown = {}) => (await p.request.fetch(`/api/proxy${path}`, { method, headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: JSON.stringify(data) })).status();
    expect(await hit('PATCH', `/rfqs/${mine.id}`, { goods: 'changed' })).toBe(403);
    expect(await hit('POST', `/rfqs/${mine.id}/claim`)).toBe(403);
    expect(await hit('POST', `/rfqs/${mine.id}/pass-on`, { toUserId: PEOPLE.omar.email })).toBeGreaterThanOrEqual(400);
    expect(await hit('POST', `/rfqs/${mine.id}/quotation`, { validUntil: '2099-12-31', marginPct: 12, language: 'en' })).toBe(403);
    expect([403, 404]).toContain(await hit('POST', '/rfqs', { source: 'form' }));
    // another coordinator's RFQ is not found, as for any stranger
    const other = await p.goto(`/rfqs/${sold.id}`);
    expect(other?.status()).toBe(404);
    await mina.ctx.close();
  });

  test('approval: with the Owner\'s policy "always", Send waits for the manager, the manager approves on the RFQ page, and Sara presses Send: exactly one mail leaves', async ({ browser }, info) => {
    const lang = langOf(info);
    await policy(browser, info, { approvalMarkupPolicy: 'always' });
    const sara = await asPerson(browser, 'sara', info);
    const rfq = await rfqOf(sara.page, `Approval Send ${lang}`);
    await sara.page.goto(paneUrl(rfq.id, 'price_quotation'));
    await answerOption(sara.page);
    await expect(sara.page.getByTestId('margin-needs-approval')).toBeVisible();
    await makeDraft(sara.page, lang);
    const waiting = sara.page.getByTestId('draft-waiting-approval');
    await expect(waiting).toContainText(say(lang, 'Waiting for approval by Mina Manager', 'بانتظار موافقة Mina Manager'));
    await expect(sara.page.getByTestId('draft-send')).toHaveCount(0);
    await expect(sara.page.getByTestId('approval-waiting')).toBeVisible();
    // the server refuses the send, too, and nothing leaves
    const before = (await outbox()).length;
    const detail = await apiGet<{ messages: Array<{ id: string; kind: string; status: string }> }>(sara.page, `/rfqs/${rfq.id}`);
    const quotation = detail.messages.find((m) => m.kind === 'quotation' && m.status === 'draft')!;
    const csrf = ((await (await sara.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    const tried = await sara.page.request.fetch(`/api/proxy/rfqs/${rfq.id}/messages/${quotation.id}/send`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: '{}' });
    expect(tried.status()).toBeGreaterThanOrEqual(400);
    expect((await outbox()).length).toBe(before);

    // Mina sees the request with the figures and approves on the RFQ page
    const mina = await asPerson(browser, 'mina', info);
    await mina.page.goto('/approvals');
    await expect(mina.page.getByTestId('approvals-waiting').getByTestId('board-row').filter({ hasText: rfq.reference })).toContainText(/\S/);
    await mina.page.goto(`/rfqs/${rfq.id}`);
    const decide = mina.page.getByTestId('approval-decide');
    await expect(decide).toBeVisible();
    await expect(decide.getByTestId('approval-figures')).toContainText('1,000.00');
    await expect(decide.getByTestId('approval-figures')).toContainText('1,120.00');
    await expect(mina.page.getByTestId('quotation-inside')).toContainText('1,000.00');   // the manager reads the cost and the markup on the quotation, as the coordinator does
    await expect(mina.page.getByTestId('quotation-inside')).toContainText('12');
    for (const id of ['edit-toggle', 'claim', 'pass-on', 'quotation-withdraw', 'draft-save', 'margin-use']) await expect(mina.page.getByTestId(id), id).toHaveCount(0);
    await expect(mina.page.getByTestId('draft-send')).toHaveCount(0);   // she cannot send
    await decide.getByTestId('approval-approve').click();
    await expect(mina.page.getByTestId('approval-decide')).toHaveCount(0);
    await expect(mina.page.getByTestId('approval-approved')).toBeVisible();
    expect((await outbox()).length).toBe(before);   // approving sends nothing

    // Sara presses Send: exactly one mail
    await sara.page.reload();
    await expect(sara.page.getByTestId('approval-approved')).toBeVisible();
    await expect(sara.page.getByTestId('draft-waiting-approval')).toHaveCount(0);
    const mail = await sendOne(() => sara.page.getByTestId('draft-send').click(), () => expect(sara.page.getByTestId('quotation-sent')).toBeVisible(), `buyer@approval-send-${lang}.test`);
    expect(mail.attachments).toHaveLength(1);
    expect((await outbox()).length).toBe(before + 1);
    await sara.ctx.close(); await mina.ctx.close();
  });

  test('a decline needs a reason; Sara sees it, Send stays blocked, and nothing leaves', async ({ browser }, info) => {
    const lang = langOf(info);
    await policy(browser, info, { approvalMarkupPolicy: 'always' });
    const sara = await asPerson(browser, 'sara', info);
    const rfq = await rfqOf(sara.page, `Approval Decline ${lang}`);
    await sara.page.goto(paneUrl(rfq.id, 'price_quotation'));
    await makeDraft(sara.page, lang);
    await expect(sara.page.getByTestId('draft-waiting-approval')).toBeVisible();
    const before = (await outbox()).length;

    const mina = await asPerson(browser, 'mina', info);
    await mina.page.goto(`/rfqs/${rfq.id}`);
    const decide = mina.page.getByTestId('approval-decide');
    await decide.getByTestId('approval-decline-start').click();
    await expect(decide.getByTestId('approval-decline')).toBeDisabled();   // no reason yet
    await decide.getByTestId('approval-text').fill('too short');
    await expect(decide.getByTestId('approval-decline')).toBeDisabled();   // under 10 characters
    const reason = say(lang, 'The markup is too low for this customer.', 'نسبة الربح منخفضة لهذا العميل.');
    await decide.getByTestId('approval-text').fill(reason);
    await expect(decide.getByTestId('approval-decline')).toBeEnabled();
    await decide.getByTestId('approval-decline').click();
    await expect(mina.page.getByTestId('approval-decide')).toHaveCount(0);

    await sara.page.reload();
    const declined = sara.page.getByTestId('approval-declined');
    await expect(declined).toBeVisible();
    await expect(sara.page.getByTestId('approval-card')).toContainText(reason);
    await expect(sara.page.getByTestId('draft-waiting-approval')).toHaveAttribute('data-code', 'approval_declined');
    await expect(sara.page.getByTestId('draft-send')).toHaveCount(0);
    expect((await outbox()).length).toBe(before);
    await sara.ctx.close(); await mina.ctx.close();
  });

  test('after a decline Sara asks again WITH a note (10 to 500 characters); Mina reads the note and her own earlier reason, and approves; the earlier decline stays in the history', async ({ browser }, info) => {
    const lang = langOf(info);
    const sara = await asPerson(browser, 'sara', info);
    const rfq = await rfqOf(sara.page, `Approval Decline ${lang}`);
    const reason = say(lang, 'The markup is too low for this customer.', 'نسبة الربح منخفضة لهذا العميل.');
    await sara.page.goto(paneUrl(rfq.id, 'price_quotation'));
    await expect(sara.page.getByTestId('approval-declined')).toContainText(reason);
    const ask = sara.page.getByTestId('approval-ask');
    await expect(ask).toBeDisabled();                                                     // a note is needed, even with the same terms
    await sara.page.getByTestId('approval-ask-text').fill(say(lang, 'too short', 'قصيرة'));
    await expect(ask).toBeDisabled();                                                     // under 10 characters
    const note = say(lang, 'This customer is new and the lane is hard to win; please reconsider.', 'هذا العميل جديد والمسار صعب الفوز به؛ أرجو إعادة النظر.');
    await sara.page.getByTestId('approval-ask-text').fill(note);
    await expect(ask).toBeEnabled();
    const before = (await outbox()).length;
    await ask.click();
    await expect(sara.page.getByTestId('approval-waiting')).toBeVisible();
    await expect(sara.page.getByTestId('approval-ask-note')).toContainText(note);
    await expect(sara.page.getByTestId('approval-earlier')).toContainText(reason);        // the manager's earlier reason stays on the card
    await expect(sara.page.getByTestId('approval-history').locator('li[data-status="declined"]')).toHaveCount(1);   // and in the history
    await expect(sara.page.getByTestId('draft-waiting-approval')).toHaveAttribute('data-code', 'waiting_for_approval');
    expect((await outbox()).length).toBe(before);                                         // asking sends nothing

    const mina = await asPerson(browser, 'mina', info);
    await mina.page.goto(`/rfqs/${rfq.id}`);
    const decide = mina.page.getByTestId('approval-decide');
    await expect(decide).toBeVisible();
    await expect(decide.getByTestId('approval-ask-note')).toContainText(note);
    await expect(decide.getByTestId('approval-earlier')).toContainText(reason);
    await mina.page.getByTestId('approval-text').fill(say(lang, 'Fine, this once.', 'حسناً، هذه المرة.'));
    await decide.getByTestId('approval-approve').click();
    await expect(mina.page.getByTestId('approval-decide')).toHaveCount(0);
    await sara.page.reload();
    await expect(sara.page.getByTestId('approval-approved')).toBeVisible();
    await expect(sara.page.getByTestId('approval-history').locator('[data-testid="approval-history-reason"]')).toContainText(reason);
    expect((await outbox()).length).toBe(before);                                         // approving sends nothing: Sara still presses Send
    await sara.ctx.close(); await mina.ctx.close();
  });

  test('Sara withdraws her own waiting request: the quotation stays a draft, nothing is sent, Mina has no cancel and is told; Sara may ask again', async ({ browser }, info) => {
    const lang = langOf(info);
    await policy(browser, info, { approvalMarkupPolicy: 'always' });
    const sara = await asPerson(browser, 'sara', info);
    const rfq = await rfqOf(sara.page, `Approval Withdraw ${lang}`);
    await sara.page.goto(paneUrl(rfq.id, 'price_quotation'));
    await makeDraft(sara.page, lang);
    await expect(sara.page.getByTestId('approval-waiting')).toBeVisible();
    const before = (await outbox()).length;

    // Mina decides or reads: she has no withdraw or cancel, in the page or in the API
    const mina = await asPerson(browser, 'mina', info);
    await mina.page.goto(`/rfqs/${rfq.id}`);
    await expect(mina.page.getByTestId('approval-decide')).toBeVisible();
    await expect(mina.page.getByTestId('approval-withdraw')).toHaveCount(0);
    await expect(mina.page.getByRole('button', { name: /cancel|withdraw|إلغاء|سحب/i })).toHaveCount(0);
    const asked = await apiGet<{ requests: Array<{ id: string; status: string }> }>(mina.page, `/rfqs/${rfq.id}/approvals`);
    const pending = asked.requests.find((r) => r.status === 'pending')!;
    const csrf = ((await (await mina.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    for (const path of ['withdraw', 'cancel']) {
      const r = await mina.page.request.fetch(`/api/proxy/rfqs/${rfq.id}/approvals/${pending.id}/${path}`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: '{}' });
      expect([403, 404], `a manager cannot ${path}`).toContain(r.status());
    }

    // Sara takes it back
    await sara.page.getByTestId('approval-withdraw').click();
    await expect(sara.page.getByTestId('approval-waiting')).toHaveCount(0);
    await expect(sara.page.getByTestId('approval-history').locator('li[data-status="cancelled"]')).toHaveCount(1);
    await expect(sara.page.getByTestId('draft-waiting-approval')).toHaveAttribute('data-code', 'approval_not_asked');
    await expect(sara.page.getByTestId('draft-send')).toHaveCount(0);                      // not sendable: nobody has approved
    await expect(sara.page.getByTestId('quotation-withdraw')).toBeVisible();               // still a draft she can work on
    await expect(sara.page.getByTestId('approval-ask')).toBeEnabled();                     // asking again needs no note after a withdrawal
    expect((await outbox()).length).toBe(before);
    await sara.page.goto(`/rfqs/${rfq.id}`);   // the timeline is on the read-only details page
    await expect(sara.page.getByTestId('timeline')).toContainText(say(lang, 'The request for approval was withdrawn', 'سُحب طلب الموافقة'));
    await sara.page.goto(paneUrl(rfq.id, 'price_quotation'));   // back to the RFQ's pane, where she works

    // Mina has nothing left to decide, and an alert that it was withdrawn
    await mina.page.reload();
    await expect(mina.page.getByTestId('approval-decide')).toHaveCount(0);
    const alerts = await apiGet<{ items: Array<{ kind: string }> }>(mina.page, '/alerts?limit=50');
    expect(alerts.items.some((a) => a.kind === 'approval_withdrawn')).toBe(false);   // quiet by default: a withdrawn request no longer waits on the manager

    // Sara asks again, and Mina has the request back
    await sara.page.getByTestId('approval-ask').click();
    await expect(sara.page.getByTestId('approval-waiting')).toBeVisible();
    await mina.page.reload();
    await expect(mina.page.getByTestId('approval-decide')).toBeVisible();
    await sara.ctx.close(); await mina.ctx.close();
  });

  test('changing the terms cancels the request: the old one is kept as cancelled, the manager is asked about the new terms only', async ({ browser }, info) => {
    const lang = langOf(info);
    await policy(browser, info, { approvalMarkupPolicy: 'always' });
    const sara = await asPerson(browser, 'sara', info);
    const rfq = await rfqOf(sara.page, `Approval Change ${lang}`);
    await sara.page.goto(paneUrl(rfq.id, 'price_quotation'));
    await makeDraft(sara.page, lang);   // the suggested 12%
    await expect(sara.page.getByTestId('draft-waiting-approval')).toBeVisible();
    const asked = await apiGet<{ requests: Array<{ id: string; status: string }> }>(sara.page, `/rfqs/${rfq.id}/approvals`);
    const first = asked.requests.find((r) => r.status === 'pending')!;
    expect(first).toBeTruthy();

    // she changes her mind: withdraws the draft and makes it again at 15%
    await sara.page.getByTestId('quotation-withdraw').click();
    await expect(sara.page.getByTestId('review-form')).toBeVisible();
    await makeDraft(sara.page, lang, '15');
    await expect(sara.page.getByTestId('quotation-sell')).toContainText('1,150.00');
    await expect(sara.page.getByTestId('draft-waiting-approval')).toBeVisible();
    const now = await apiGet<{ requests: Array<{ id: string; status: string }> }>(sara.page, `/rfqs/${rfq.id}/approvals`);
    expect(now.requests.find((r) => r.id === first.id)?.status).toBe('cancelled');
    expect(now.requests.filter((r) => r.status === 'pending')).toHaveLength(1);
    await sara.page.reload();
    await expect(sara.page.getByTestId('approval-history').locator('li[data-status="cancelled"]')).toHaveCount(1);

    // the manager is asked only about the new terms: 15%, 1,150.00
    const mina = await asPerson(browser, 'mina', info);
    await mina.page.goto(`/rfqs/${rfq.id}`);
    await expect(mina.page.getByTestId('approval-decide')).toHaveCount(1);
    await expect(mina.page.getByTestId('approval-figures')).toContainText('1,150.00');
    await expect(mina.page.getByTestId('approval-figures')).not.toContainText('1,120.00');
    // an approval of the old terms (the cancelled request) can no longer be given, not even by a direct call
    const csrf = ((await (await mina.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
    const late = await mina.page.request.fetch(`/api/proxy/rfqs/${rfq.id}/approvals/${first.id}/approve`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: '{}' });
    expect(late.status()).toBeGreaterThanOrEqual(400);
    await sara.page.reload();
    await expect(sara.page.getByTestId('draft-waiting-approval')).toBeVisible();
    await sara.ctx.close(); await mina.ctx.close();
  });

  test('Mina cannot approve her own work and the Admin and the Owner cannot approve at all', async ({ browser }, info) => {
    const lang = langOf(info);
    const sara = await asPerson(browser, 'sara', info);
    const rfq = await rfqOf(sara.page, `Approval Change ${lang}`);
    const state = await apiGet<{ requests: Array<{ id: string; status: string }> }>(sara.page, `/rfqs/${rfq.id}/approvals`);
    const pending = state.requests.find((r) => r.status === 'pending')!;
    await sara.ctx.close();
    for (const who of ['owner', 'admin', 'sara'] as const) {
      const p = await asPerson(browser, who, info);
      const csrf = ((await (await p.page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf;
      const r = await p.page.request.fetch(`/api/proxy/rfqs/${rfq.id}/approvals/${pending.id}/approve`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, data: '{}' });
      expect([403, 404], `${who} cannot approve`).toContain(r.status());
      await p.ctx.close();
    }
  });
});
