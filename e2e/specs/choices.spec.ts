import { asPersonApi, expect, test } from './roles';
import { langOf } from './intake-support';
import { asOwner, body, FOOTER_LINES, giveFooter, goInbox, openRow, removeFooter, resetAll } from './compose-support';

/**
 * ASK-ONCE (decision 18, step 3d), English and Arabic, with a FRESH person: Sara's seeded answers are removed first (the seed answers them for everyone so no other spec meets a question).
 * The first reply asks choice 9 (the footer on replies too) once; the answer is applied (the reply has no footer when she chose "only on new mail"); it is not asked again; a second person is asked separately.
 */
const PLAIN = 'Plain unread enquiry';
const forget = (email: string) => asOwner((q) => q(`DELETE FROM user_choice WHERE user_id = (SELECT id FROM app_user WHERE email = $1)`, [email]));
const restore = () => asOwner((q) => q(`INSERT INTO user_choice (tenant_id, user_id, key, value) SELECT tenant_id, id, k.key, k.value FROM app_user, (VALUES ('cc_common','yes'),('footer_on_replies','all'),('quotation_routing','hide'),('draft_language_unknown','en')) AS k(key, value) WHERE email IN ('sara@e2e.test','omar@e2e.test') ON CONFLICT (tenant_id, user_id, key) DO UPDATE SET value = EXCLUDED.value`));
test.beforeEach(async () => { await resetAll(); await forget('sara@e2e.test'); await forget('omar@e2e.test'); });
test.afterAll(async () => { await resetAll(); await restore(); });

test('a fresh person is asked once about the footer on replies; the answer is applied; it is not asked again; another person is asked separately', async ({ page, browser }, info) => {
  const lang = langOf(info);
  await page.goto('/account');
  await giveFooter(page, lang);
  try {
    await goInbox(page);
    await openRow(page, PLAIN);
    await page.getByTestId('act-reply').click();
    const q = page.getByTestId('ask-once');
    await expect(q).toBeVisible();
    await expect(page.getByTestId('ask-once-question')).toContainText(lang === 'ar' ? 'تذييلكم' : 'footer');
    await expect(page.getByTestId('compose')).toHaveCount(0);   // asked first: nothing was started
    await page.getByTestId('ask-once-option-new_only').check();
    await page.getByTestId('ask-once-save').click();
    await expect(page.getByTestId('compose')).toBeVisible();   // the click goes on
    await expect(body(page)).toContainText('Can you confirm the sailing');
    await expect(body(page).locator('[data-marsa-footer]')).toHaveCount(0);   // applied: no footer on a reply
    await expect(body(page)).not.toContainText(FOOTER_LINES[lang][0]!);
    // not asked again
    await page.getByTestId('compose-close').click().catch(() => undefined);
    await page.keyboard.press('Escape');
    const discard = page.getByTestId('compose-discard');
    if (await discard.count()) await discard.click();
    await goInbox(page);
    await openRow(page, PLAIN);
    await page.getByTestId('act-reply').click();
    await expect(page.getByTestId('compose')).toBeVisible();
    await expect(page.getByTestId('ask-once')).toHaveCount(0);
    // a second person (Omar) is asked separately: his own answers are still empty
    const theirs = await asPersonApi<{ choices: Array<{ key: string }> }>(browser, 'omar', info, 'GET', '/me/choices/pending?keys=cc_common,quotation_routing');
    expect(theirs.choices.map((c) => c.key)).toEqual(['cc_common', 'quotation_routing']);   // Omar's own answers are still empty, whatever Sara chose
    const mine = await asPersonApi<{ choices: Array<{ key: string }> }>(browser, 'sara', info, 'GET', '/me/choices/pending?keys=footer_on_replies');
    expect(mine.choices).toEqual([]);   // and Sara's answer is kept
  } finally { await removeFooter(page); }
});
