import { asPersonApi, expect, test } from './roles';
import { apiGet } from './intake-support';
import { langOf } from './intake-support';
import { findRow } from './inbox-support';
import { asOwner, goInbox, openRow, resetAll, rowOf, toCommon, t } from './compose-support';

/**
 * Browser tests, English and Arabic, for decisions 39 and 41 and ask-once choice 5:
 *  - "My choices" (decision 39) does not exist while Aqeel is on, and exists, with the person's own answers, while it is off;
 *  - the "Partner reply, not linked" panel and its link action (decision 41), and that the action is on no other mail;
 *  - choice 5 (the common mailbox in Cc): asked once on the first reply to common-mailbox mail, and applied.
 */
const setAqeel = async (browser: Parameters<typeof asPersonApi>[0], info: Parameters<typeof asPersonApi>[2], on: boolean) => asPersonApi(browser, 'admin', info, 'PATCH', '/settings/system', { aqeelEnabled: on });
const forget = (email: string) => asOwner((q) => q(`DELETE FROM user_choice WHERE user_id = (SELECT id FROM app_user WHERE email = $1)`, [email]));
const restore = () => asOwner((q) => q(`INSERT INTO user_choice (tenant_id, user_id, key, value) SELECT tenant_id, id, k.key, k.value FROM app_user, (VALUES ('cc_common','yes'),('footer_on_replies','all'),('quotation_routing','hide'),('draft_language_unknown','en')) AS k(key, value) WHERE email IN ('sara@e2e.test','omar@e2e.test') ON CONFLICT (tenant_id, user_id, key) DO UPDATE SET value = EXCLUDED.value`));

test.describe('My choices (decision 39)', () => {
  test.afterEach(async ({ browser }, info) => { await setAqeel(browser, info, true); await restore(); });
  test('the page is absent while Aqeel is on; present while it is off, with the person\'s own answers, and a change is saved', async ({ page, browser }, info) => {
    const lang = langOf(info);
    await setAqeel(browser, info, true);
    const gone = await page.goto('/account/choices');
    expect(gone?.status()).toBe(404);
    await page.goto('/account');
    await expect(page.getByRole('link', { name: t(lang, 'My choices') })).toHaveCount(0);
    await setAqeel(browser, info, false);
    await page.goto('/account');
    await page.getByRole('link', { name: t(lang, 'My choices') }).click();
    await expect(page.getByTestId('my-choices')).toBeVisible();
    await expect(page.getByTestId('choice-cc_common-yes')).toBeChecked();
    await page.getByTestId('choice-cc_common-no').click();
    await expect(page.getByRole('status').filter({ hasText: t(lang, 'Saved') })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('choice-cc_common-no')).toBeChecked();
    // someone else's answers are not here: Omar's stay as they were
    const omar = await asPersonApi<{ choices: Array<{ key: string; value: string }> }>(browser, 'omar', info, 'GET', '/me/choices');
    expect(omar.choices.find((c) => c.key === 'cc_common')?.value).toBe('yes');
  });
});

test.describe('"Partner reply, not linked" (decision 41)', () => {
  test('the panel offers Link this mail to an RFQ on that mail only; the click links it to one of her own RFQs', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    // the action is on no other mail: not on a plain mail, not on a Possible RFQ
    await openRow(page, 'Plain unread enquiry');
    await expect(page.getByTestId('link-rfq')).toHaveCount(0);
    const possible = rowOf(page, `(make ${lang})`);
    await possible.click();
    await expect(page.getByTestId('panel-possible')).toBeVisible();
    await expect(page.getByTestId('link-rfq')).toHaveCount(0);
    // a known partner's answer that no RFQ holds (the oldest mail of the list)
    const row = await findRow(page, `(partner unlinked ${lang})`);
    await expect(row.getByTestId('partner-reply-mark')).toHaveText(t(lang, 'Partner reply, not linked'));
    await row.click();
    const panel = page.getByTestId('panel-partner-reply');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('not-for-us')).toBeVisible();
    const pick = panel.getByTestId('link-rfq-pick');
    await expect(pick).not.toHaveValue('');
    const target = await pick.inputValue();
    await panel.getByTestId('link-rfq').click();
    // that RFQ's pane opens here, on the same screen (round 3.2)
    await expect(page.getByTestId('rfq-pane')).toBeVisible();
    await expect(page.getByTestId('pane-details-link')).toHaveAttribute('href', `/rfqs/${target}?from=inbox`);
    const me = await apiGet<{ items: unknown[] }>(page, '/rfqs?scope=mine');
    expect(me.items.length).toBeGreaterThan(0);
  });
});

test.describe('ask-once choice 5 (the common mailbox in Cc)', () => {
  test.beforeEach(async () => { await resetAll(); await forget('sara@e2e.test'); });
  test.afterEach(async () => { await resetAll(); await restore(); });
  test('asked once on the first reply to common-mailbox mail; "no" is applied (no Cc); not asked again', async ({ page }, info) => {
    const lang = langOf(info);
    await goInbox(page);
    await toCommon(page);
    await openRow(page, 'Common mailbox request');
    await page.getByTestId('act-reply').click();
    const q = page.getByTestId('ask-once');
    await expect(q).toBeVisible();
    await expect(page.getByTestId('ask-once-question')).toContainText(lang === 'ar' ? 'النسخة' : 'Cc');
    await page.getByTestId('ask-once-option-no').check();
    await page.getByTestId('ask-once-save').click();
    // another choice the first reply needs (the footer on replies) may be asked in the same breath: answered with its first option
    const other = page.locator('[data-testid="ask-once"] input[type="radio"]:not([name="choice-cc_common"])').first();
    await expect(page.getByTestId('compose').or(other)).toBeVisible();
    if (await other.count()) { await other.check(); await page.getByTestId('ask-once-save').click(); }
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('compose-cc')).not.toHaveValue(/rfq@e2e\.test/);   // applied
    await goInbox(page);   // a fresh load: the unsent draft stays in Drafts
    await toCommon(page);
    await openRow(page, 'Common mailbox request');
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('ask-once')).toHaveCount(0);   // once
  });
});
