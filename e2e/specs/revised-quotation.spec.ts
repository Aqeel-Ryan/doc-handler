import { expect, test, type Page } from '@playwright/test';
import { SEAWAY, mailRfq, tag, toScreen, paneUrl } from './review-support';
import { apiGet, apiSend, langOf } from './intake-support';
import { COMMON_MAILBOX, SARA_MAILBOX, deliver, replyTo, sendOne } from './journey-support';
import { policy } from './roles';

// THE REVISED QUOTATION (decision 53), in the browser, English first (decision 52). The customer changes the request after the quotation was sent: the change is applied, a NEW VERSION is made on the same RFQ through "Review the price"
// (only what changed is asked again: the coverage answer given before is carried), sent through the one Send, and the earlier version is shown as replaced and still opens. A yes to the OLD version waits for a person; a yes to the
// latest is recorded against the latest. Each press of a Send button is checked to send exactly one mail through the fake door. No test-only set-up beyond the mails that arrive.
test.describe.configure({ timeout: 300_000 });

const PARTNER_REPLY = 'Dear colleague,\nOur rate is USD 1,200 per 40HC, direct service, port to port.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei';

async function sendPartnerRequest(page: Page, rfqId: string): Promise<Awaited<ReturnType<typeof sendOne>>> {
  await page.goto(paneUrl(rfqId));   // the partner requests are the RFQ's next step, "Ask the partners" (round 3.2)
  await expect(page.getByTestId('pane-ask-partners')).toBeVisible();
  const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
  await expect(draft).toHaveCount(1);
  return sendOne(() => draft.getByTestId('sdraft-send').click(), () => expect(draft).toHaveCount(0), SEAWAY.email);
}

test.describe('the revised quotation', () => {
  test.beforeEach(({ page: _page }, info) => { test.skip(langOf(info) === 'ar', 'English first (decision 52): the Arabic words are held by the parity test'); });
  test.beforeAll(async ({ browser }, info) => { await policy(browser, info, { defaultMarginPct: 12 }); });

  test('the customer revises after the quotation was sent: version 2 through Review the price and Send, version 1 shown as replaced and openable, won on the latest', async ({ page }, info) => {
    const lang = langOf(info);
    const rfq = await mailRfq(page, lang, tag(lang), { claim: false });
    await apiSend(page, 'POST', `/rfqs/${rfq.id}/customer-name`, {});
    // ---- the first quotation, as ever
    await toScreen(page, rfq.id, 'check');
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    const request = await sendPartnerRequest(page, rfq.id);
    expect((await deliver(SARA_MAILBOX, replyTo(request, SEAWAY.email, PARTNER_REPLY))).outcome).toBe('handled');
    await toScreen(page, rfq.id, 'price');
    const row = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
    await row.getByTestId('choose').check();
    for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
    for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
    for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
    await page.getByTestId('quotation-make').click();
    await expect(page.locator('[data-testid="quotation-summary"][data-version="1"]')).toBeVisible();
    const v1Mail = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), rfq.customerMail);
    expect(v1Mail.text).not.toMatch(/This replaces/);

    // ---- while no change was applied the quotation stands: nothing to compare or choose
    await toScreen(page, rfq.id, 'price');
    await expect(page.getByTestId('revision-banner')).toHaveCount(0);
    await expect(page.getByTestId('quotation-make')).toHaveCount(0);

    // ---- the customer changes the request; a person applies it. The first quotation stays what the customer holds.
    const change = await deliver(COMMON_MAILBOX, { from: rfq.customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: ${v1Mail.subject}`, text: 'Please change to 3 containers.', inReplyTo: v1Mail.messageId, references: v1Mail.messageId ? [v1Mail.messageId] : [] });
    expect(change.outcome, change.reason).not.toBe('error');
    await page.goto(paneUrl(rfq.id));   // the RFQ's pane: the customer's answer (round 3.2)
    await expect(page.getByTestId('amendment-apply')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('amendment-apply').click();
    await expect(page.getByTestId('amendment-applied')).toBeVisible();
    await expect(page.getByTestId('revision-open')).toContainText('Version 1');
    expect((await apiGet<{ quotation: { version: number; status: string } }>(page, `/rfqs/${rfq.id}/quotation`)).quotation).toMatchObject({ version: 1, status: 'sent' });

    // ---- the partner is asked again and answers
    const second = await sendPartnerRequest(page, rfq.id);
    expect((await deliver(SARA_MAILBOX, replyTo(second, SEAWAY.email, PARTNER_REPLY))).outcome).toBe('handled');

    // ---- Review the price: only what changed is asked again (the coverage answer given before is carried, shown with its tag); the page says what is being made
    await toScreen(page, rfq.id, 'price');
    await expect(page.getByTestId('revision-banner')).toContainText('Version 1');
    await expect(page.locator('[data-testid="history-row"]')).toHaveCount(0);   // one version so far: no list
    const row2 = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`).first();
    await expect(row2).toBeVisible();
    await row2.getByTestId('choose').check();
    await expect(page.getByTestId('coverage-ask')).toHaveCount(0);
    await expect(page.locator('[data-testid="auto-answer"][data-basis="carried"]')).toHaveCount(1);
    for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
    for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();   // the price and what is not priced are asked every time
    await page.getByTestId('quotation-make').click();
    await expect(page.locator('[data-testid="quotation-summary"][data-version="2"]')).toBeVisible();
    // the draft says it replaces the earlier quotation; the earlier one is still the one the customer holds
    await expect(page.getByTestId('draft-body')).toHaveValue(/This replaces our quotation of \d{1,2} [A-Z][a-z]{2} \d{4} \(version 1\)\./);
    await expect(page.getByTestId('draft-subject')).toHaveValue(/\(version 2\)$/);
    await expect(page.locator('[data-testid="history-row"][data-version="1"][data-status="sent"] [data-testid="standing-mark"]')).toBeVisible();
    await expect(page.locator('[data-testid="replaced-mark"]')).toHaveCount(0);

    // ---- Send (every check again; one mail)
    const v2Mail = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.locator('[data-testid="quotation-summary"][data-version="2"][data-status="sent"]')).toBeVisible(), rfq.customerMail);
    expect(v2Mail.text).toContain('This replaces our quotation of');
    expect(v2Mail.subject).toMatch(/\(version 2\)$/);
    const attach = v2Mail.attachments[0];
    expect(attach?.filename).toMatch(/-v2\.pdf$/);

    // ---- the earlier version is shown as replaced and still opens, read-only: its summary, its mail and its PDF
    const old = page.locator('[data-testid="history-row"][data-version="1"][data-replaced-by="2"]');
    await expect(old).toBeVisible();
    await expect(old.getByTestId('replaced-mark')).toContainText('Replaced by version 2');
    await old.getByTestId('version-open').click();
    const view = page.getByTestId('version-view');
    await expect(view).toBeVisible();
    await expect(view.getByTestId('version-pdf')).toBeVisible();
    await expect(view.getByTestId('version-mail')).toContainText(v1Mail.subject);
    await expect(view.getByTestId('version-mail')).not.toContainText('This replaces');
    await expect(view.getByRole('button')).toHaveCount(0);   // nothing to change or send from it
    await expect(page.getByTestId('quotation-make')).toHaveCount(0);   // the new version stands: the comparison is closed again

    // ---- the customer's yes to the OLD quotation waits for a person; a yes to the latest is recorded against the latest
    const yesOld = await deliver(COMMON_MAILBOX, { from: rfq.customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: ${v1Mail.subject}`, text: 'Yes, accepted. Please go ahead.', inReplyTo: v1Mail.messageId, references: v1Mail.messageId ? [v1Mail.messageId] : [] });
    expect(yesOld.outcome, yesOld.reason).not.toBe('error');
    await page.goto(paneUrl(rfq.id));
    await expect(page.getByTestId('answer-old-version')).toContainText('This answers version 1; version 2 was sent after');
    expect((await apiGet<{ quotation: { version: number; status: string } }>(page, `/rfqs/${rfq.id}/quotation`)).quotation).toMatchObject({ version: 2, status: 'sent' });
    const yesNew = await deliver(COMMON_MAILBOX, { from: rfq.customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `Re: ${v2Mail.subject}`, text: 'Yes, accepted. Please go ahead.', inReplyTo: v2Mail.messageId, references: v2Mail.messageId ? [v2Mail.messageId] : [] });
    expect(yesNew.outcome, yesNew.reason).not.toBe('error');
    // a plain yes to the LATEST version waits for the person unless they chose "record it as won at once" (ask-once choice 3: the default is "ask me first"); one click records it against the latest version
    await page.goto(paneUrl(rfq.id));
    await page.getByTestId('outcome-won').click();
    await page.getByTestId('outcome-confirm').click();
    await expect.poll(async () => (await apiGet<{ quotation: { version: number; status: string } }>(page, `/rfqs/${rfq.id}/quotation`)).quotation.status).toBe('accepted');
    const final = await apiGet<{ quotation: { version: number; status: string }; history: Array<{ version: number; status: string; replacedByVersion: number | null }> }>(page, `/rfqs/${rfq.id}/quotation`);
    expect(final.quotation).toMatchObject({ version: 2, status: 'accepted' });
    expect(final.history).toEqual([expect.objectContaining({ version: 1, status: 'superseded', replacedByVersion: 2 })]);
    const detail = await apiGet<{ rfq: { status: string } }>(page, `/rfqs/${rfq.id}`);
    expect(detail.rfq.status).toBe('won');
  });
});
