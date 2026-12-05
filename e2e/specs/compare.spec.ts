import type { Page } from '@playwright/test';
import { expect, test } from './roles';
import { apiGet, langOf } from './intake-support';

async function openRfqOf(page: Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(`/rfqs/${row!.id}`);
  await expect(page.getByTestId('compare')).toBeVisible();
}
/** Choosing confirms the coverage of every quote: take the pre-answered Yes of each question (a person's click) in the dialog(s). */
async function confirmCoverage(page: Page, questions = 1) {
  for (let i = 0; i < questions; i++) await page.getByTestId('coverage-dialog').getByTestId('coverage-yes').click();
  await expect(page.getByTestId('coverage-dialog')).toHaveCount(0);
}
const rowOf = (page: Page, partner: string) => page.locator(`[data-testid="option-row"][data-partner="${partner}"]`);

test.describe.serial('compare and choose', () => {
  test('before the comparison nothing is compared, and the suggestion is said to be only a tick', async ({ page }, info) => {
    await openRfqOf(page, `Compare Ready ${langOf(info)}`);
    await expect(page.getByTestId('compare-empty')).toBeVisible();
    await expect(page.getByTestId('compare-tick-note')).toBeVisible();
    await expect(page.getByTestId('margin-box')).toHaveCount(0);
  });

  test('comparing the prices: one tick, an incomplete option with its reason, an expired one with its reason', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Compare Ready ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('compare-table')).toBeVisible();
    await expect(page.getByTestId('option-row')).toHaveCount(4);
    await expect(page.locator('[data-testid="option-row"][data-suggested="yes"]')).toHaveCount(1);
    const alpha = rowOf(page, `E2E Compare Alpha ${lang}`);
    await expect(alpha).toHaveAttribute('data-suggested', 'yes');
    await expect(alpha.getByTestId('option-price')).toContainText('1,300');
    await expect(alpha.getByTestId('option-routing')).toHaveText(/Direct|مباشر/);
    await expect(alpha.getByTestId('option-coverage')).toHaveText(/Port to port|من ميناء إلى ميناء/);
    const beta = rowOf(page, `E2E Compare Beta ${lang}`);
    await expect(beta).toHaveAttribute('data-complete', 'no');
    await expect(beta.getByTestId('badge-incomplete')).toBeVisible();
    await expect(beta.getByTestId('incomplete-reason').first()).toHaveAttribute('data-code', 'part_missing');
    await expect(beta.getByTestId('part-destination')).toHaveAttribute('data-state', 'missing');
    await expect(beta.getByTestId('choose')).toBeEnabled();                 // an incomplete option can be chosen, with an acknowledgement (see below)
    await expect(beta.getByTestId('incomplete-choosable')).toBeVisible();
    await expect(beta.getByTestId('badge-suggested')).toHaveCount(0);
    const gamma = rowOf(page, `E2E Compare Gamma ${lang}`);
    await expect(gamma).toHaveAttribute('data-eligible', 'no');
    await expect(gamma.getByTestId('ineligible-reason').first()).toHaveAttribute('data-code', 'expired');
    await expect(gamma.getByTestId('choose')).toBeDisabled();
    const delta = rowOf(page, `E2E Compare Delta ${lang}`);
    await expect(delta.getByTestId('not-suggested-reason')).toContainText(/100/);
  });

  test('choosing an option shows the margin suggestion, with no way to confirm it here', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Compare Ready ${lang}`);
    const delta = rowOf(page, `E2E Compare Delta ${lang}`);
    await expect(delta.getByTestId('choose')).toBeEnabled();
    await delta.getByTestId('choose').click();
    await confirmCoverage(page);
    await expect(rowOf(page, `E2E Compare Delta ${lang}`)).toHaveAttribute('data-chosen', 'yes');
    const box = page.getByTestId('margin-box');
    await expect(box).toBeVisible();
    await expect(box).toContainText('%');
    await expect(box.getByRole('button')).toHaveCount(0);
    await expect(box.getByTestId('margin-cost')).toContainText('1,400');
    // choosing another complete option is allowed until a quotation is sent
    const alpha = rowOf(page, `E2E Compare Alpha ${lang}`);
    await alpha.getByTestId('choose').click();
    await confirmCoverage(page);
    await expect(rowOf(page, `E2E Compare Alpha ${lang}`)).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('margin-box').getByTestId('margin-cost')).toContainText('1,300');
  });
});

const markupLabel = (lang: string) => (lang === 'ar' ? /هامش الربح على التكلفة/ : /Markup on cost/);

test.describe.serial('an incomplete option can be chosen after the acknowledgement, and the quotation says what is not included', () => {
  test('never suggested or first; the Choose button opens the list of what is not priced and stays off until every box is ticked', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Incomplete Choice ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('option-row')).toHaveCount(2);
    const cheap = rowOf(page, `E2E Incomplete Cheap ${lang}`), full = rowOf(page, `E2E Incomplete Full ${lang}`);
    await expect(cheap).toHaveAttribute('data-complete', 'no');
    await expect(cheap).toHaveAttribute('data-suggested', 'no');
    await expect(full).toHaveAttribute('data-suggested', 'yes');
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-partner', `E2E Incomplete Full ${lang}`);   // the cheaper incomplete one is never ranked above
    await cheap.getByTestId('choose').click();
    await confirmCoverage(page);   // the coverage first, then what is not priced
    const panel = cheap.getByTestId('ack-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('ack-item')).toHaveCount(1);
    await expect(panel.getByTestId('ack-item')).toHaveAttribute('data-component', 'destination');
    await expect(panel.getByTestId('ack-item')).toContainText(lang === 'ar' ? 'رسوم الوجهة غير مسعّرة' : 'Destination charges are not priced');
    await expect(panel.getByTestId('ack-item')).toContainText(lang === 'ar' ? 'أُقرّ بأنه غير مسعّر وسيُذكر أنه غير مشمول' : 'I understand this is not priced and will be stated as not included');
    await expect(panel.getByTestId('choose-confirm')).toBeDisabled();
    await panel.getByRole('checkbox').check();
    await expect(panel.getByTestId('choose-confirm')).toBeEnabled();
    await panel.getByRole('checkbox').uncheck();
    await expect(panel.getByTestId('choose-confirm')).toBeDisabled();
    await panel.getByRole('checkbox').check();
    await panel.getByTestId('choose-confirm').click();
    await expect(rowOf(page, `E2E Incomplete Cheap ${lang}`)).toHaveAttribute('data-chosen', 'yes');
    await expect(rowOf(page, `E2E Incomplete Cheap ${lang}`).getByTestId('chosen-ack')).toBeVisible();
    await expect(page.getByTestId('timeline')).toContainText(lang === 'ar' ? 'أُقرّ بما هو غير مسعّر' : 'Acknowledged what is not priced');
  });

  test('the markup shows its margin of the sell price and its profit; the quotation states the exclusion in English and Arabic, in the preview, the mail and the PDF page', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/rfqs');
    const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
    const row = list.items.find((r) => r.customer === `Incomplete Choice ${lang}`)!;
    await page.goto(`/rfqs/${row.id}`);
    await expect(page.getByTestId('quotation')).toBeVisible();
    await expect(page.getByTestId('margin-form').getByText(markupLabel(lang)).first()).toBeVisible();
    await expect(page.getByTestId('form-exclusions')).toContainText(lang === 'ar' ? 'رسوم الوجهة غير مشمولة' : 'Destination charges not included');
    await page.getByTestId('margin-use').click();
    const preview = page.getByTestId('margin-preview');
    await expect(preview).toContainText('1,120.00');       // 12% on 1,000.00
    await expect(preview).toContainText('10.71');          // the margin of the sell price
    await expect(preview).toContainText('120.00');         // the profit
    await page.getByTestId('quotation-language').selectOption('both');
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-sell')).toContainText('1,120.00');
    await expect(page.getByTestId('quotation-inside')).toContainText('10.71');
    await expect(page.getByTestId('quotation-exclusions')).toContainText(lang === 'ar' ? 'رسوم الوجهة غير مشمولة' : 'Destination charges not included');
    const body = page.getByTestId('quotation-draft').getByTestId('draft-body');
    await expect(body).toHaveValue(/Destination charges not included/);
    await expect(body).toHaveValue(/رسوم الوجهة غير مشمولة/);
    await expect(body).not.toHaveValue(/Origin charges not included|10\.71|markup/i);
    await expect(page.getByTestId('quotation-pdf')).toBeVisible();
  });
});

test.describe.serial('markup rules', () => {
  test.use({ who: 'owner' });   // the markup rules and the default markup are the Owner's; a coordinator reads them
  test('the page says markup on cost, shows what each rate comes to, and the new-rule form previews the margin and the profit', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/margin-rules');
    await expect(page.getByTestId('margin-rules')).toBeVisible();
    await expect(page.getByTestId('margin-rules').getByText(markupLabel(lang)).first()).toBeVisible();
    await expect(page.getByTestId('margin-default-example')).toContainText('1,120.00');
    await expect(page.getByTestId('margin-default-example')).toContainText('10.71');
    await page.getByTestId('margin-form').locator('input[name="rulePct"]').fill('20');
    await expect(page.getByTestId('rule-preview')).toContainText('1,200.00');
    await expect(page.getByTestId('rule-preview')).toContainText('16.67');
    await expect(page.getByTestId('rule-preview')).toContainText('200.00');
    await page.goto('/policy');
    await expect(page.locator('input[name="defaultMarginPct"]')).toBeVisible();
    await expect(page.getByTestId('default-markup-preview')).toContainText('10.71');
  });
});

test.describe.serial('margin rules', () => {
  test.use({ who: 'owner' });
  test('the Owner adds, switches off and removes a rule; the minimum margin is saved per mode', async ({ page }) => {
    await page.goto('/margin-rules');
    await expect(page.getByTestId('margin-rules')).toBeVisible();
    await expect(page.getByTestId('margin-default')).toContainText('12');
    const before = await page.getByTestId('margin-row').count();
    const form = page.getByTestId('margin-form');
    await form.locator('select[name="ruleMode"]').selectOption('AIR');
    await form.locator('input[name="rulePct"]').fill('9.5');
    await form.locator('input[name="ruleNote"]').fill(`e2e ${Date.now()}`);
    await form.getByTestId('rule-add').click();
    await expect(page.getByTestId('margin-row')).toHaveCount(before + 1);
    const last = page.getByTestId('margin-row').last();
    await expect(last).toContainText('9.5');
    await last.getByTestId('rule-toggle').click();
    await expect(page.getByTestId('margin-row').last().getByTestId('rule-toggle')).toBeVisible();
    await page.locator('input[name="min-AIR"]').fill('7');
    await page.getByTestId('minimum-save').click();
    await expect(page.getByTestId('margin-msg')).toBeVisible();
    await page.reload();
    await expect(page.locator('input[name="min-AIR"]')).toHaveValue('7');
    await page.locator('input[name="min-AIR"]').fill('');
    await page.getByTestId('minimum-save').click();
    await expect(page.getByTestId('margin-msg')).toBeVisible();
    await page.getByTestId('margin-row').last().getByTestId('rule-delete').click();
    await expect(page.getByTestId('margin-row')).toHaveCount(before);
  });
});

test.describe.serial('the coverage question when choosing', () => {
  const ar = (info: { project: { name: string } }) => info.project.name === 'ar';

  test('not stated: the dialog names the destination, says the coverage was not stated, pre-answers Yes; one click chooses it and it is not asked again', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Yes ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('option-row')).toHaveCount(1);
    const row = page.getByTestId('option-row').first();
    await row.getByTestId('choose').click();
    const dialog = page.getByTestId('coverage-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('coverage-question')).toContainText(/Hamad|حمد/i);
    await expect(dialog.getByTestId('coverage-question')).toContainText(ar(info) ? 'هل يشمل هذا السعر التسليم إلى' : 'This rate covers delivery to');
    await expect(dialog.getByTestId('coverage-read')).toContainText(ar(info) ? 'التغطية غير مذكورة' : 'Coverage not stated (taken as the lane asked)');
    await expect(dialog.getByTestId('coverage-sentence')).toHaveCount(0);   // nothing was said, so no sentence
    await expect(dialog.getByTestId('coverage-yes')).toHaveAttribute('data-preferred', 'yes');
    await expect(dialog.getByTestId('coverage-no')).toHaveAttribute('data-preferred', 'no');
    await expect(dialog.getByTestId('coverage-override-note')).toHaveCount(0);
    await dialog.getByTestId('coverage-yes').click();
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('coverage-dialog')).toHaveCount(0);
    await expect(page.getByTestId('open-review')).toHaveCount(0);
    // the answer is stored: comparing the same price again keeps the choice and asks nothing
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('option-row')).toHaveCount(1);
    await expect(page.getByTestId('coverage-dialog')).toHaveCount(0);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('timeline')).toContainText(ar(info) ? 'أُفيد بما إذا كان السعر المختار يشمل التسليم' : 'Said whether the chosen rate covers delivery');
  });

  test('stated and reaching: the coverage is confirmed too, with the partner\'s sentence quoted and Yes highlighted', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Stated ${lang}`);
    await page.getByTestId('compare-run').click();
    await page.getByTestId('option-row').first().getByTestId('choose').click();
    const dialog = page.getByTestId('coverage-dialog');
    await expect(dialog.getByTestId('coverage-read')).toContainText(ar(info) ? 'من الباب إلى الباب' : 'Door to door');
    await expect(dialog.getByTestId('coverage-sentence')).toHaveText('Our rate is door to door.');
    await expect(dialog.getByTestId('coverage-sentence')).toHaveAttribute('dir', 'auto');
    await expect(dialog.getByTestId('coverage-yes')).toHaveAttribute('data-preferred', 'yes');
    await dialog.getByTestId('coverage-yes').click();
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('open-review')).toHaveCount(0);
  });

  test('limiting words: nothing is pre-answered, the sentence is highlighted, and the person\'s click chooses', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Open ${lang}`);
    await page.getByTestId('compare-run').click();
    await page.getByTestId('option-row').first().getByTestId('choose').click();
    const dialog = page.getByTestId('coverage-dialog');
    await expect(dialog.getByTestId('coverage-sentence')).toHaveText(ar(info) ? 'السعر من ميناء إلى ميناء، والنقل اللاحق على حساب المرسل إليه.' : 'Our rate is port to port, THC excluded.');
    await expect(dialog.getByTestId('coverage-sentence')).toHaveAttribute('data-highlight', 'yes');
    for (const id of ['coverage-yes', 'coverage-no']) {
      await expect(dialog.getByTestId(id)).toHaveAttribute('data-preferred', 'no');
      await expect(dialog.getByTestId(id)).not.toHaveClass(/primary/);
    }
    await expect(dialog.getByTestId('coverage-unanswered-note')).toContainText(ar(info) ? 'اقرؤوا كلام الشريك' : 'Read the partner');
    await expect(dialog.getByTestId('coverage-override-note')).toHaveCount(0);
    await dialog.getByTestId('coverage-yes').click();
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
  });

  test('stated stop-short: the review is open already; the dialog pre-answers No with the place filled in and found; the click chooses (acknowledging what is not priced) and no second review opens', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Short ${lang}`);
    await page.getByTestId('compare-run').click();
    await expect(page.getByTestId('open-review')).toHaveCount(1);   // raised early by the stated stop-short
    const row = page.getByTestId('option-row').first();
    await row.getByTestId('choose').click();
    const dialog = page.getByTestId('coverage-dialog');
    await expect(dialog.getByTestId('coverage-read')).toContainText(ar(info) ? 'ينتهي عند' : 'Stops at');
    await expect(dialog.getByTestId('coverage-sentence')).toHaveText('Rate valid to Shanghai only.');
    await expect(dialog.getByTestId('coverage-no')).toHaveAttribute('data-preferred', 'yes');
    await expect(dialog.getByTestId('coverage-yes')).toHaveAttribute('data-preferred', 'no');
    await expect(dialog.getByTestId('coverage-override-note')).toBeVisible();   // answering Yes would override the reading
    await dialog.getByTestId('coverage-no').click();
    const panel = dialog.getByTestId('coverage-no-panel');
    await expect(panel.locator('input[name="coverage-stop"]')).toHaveValue('Shanghai');
    await expect(panel.getByTestId('coverage-stop-known')).toContainText('CNSGH');
    await expect(panel.getByTestId('coverage-override-note')).toHaveCount(0);   // agrees with the reading
    await panel.getByTestId('coverage-no-confirm').click();
    await row.getByTestId('ack-panel').getByRole('checkbox').check();
    await row.getByTestId('choose-confirm').click();
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('open-review')).toHaveCount(1);
  });

  test('No (against the reading): asks where the rate stops with the place field, says the review will open and notes the override, chooses, and the RFQ page shows the open review', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage No ${lang}`);
    await page.getByTestId('compare-run').click();
    await page.getByTestId('option-row').first().getByTestId('choose').click();
    const dialog = page.getByTestId('coverage-dialog');
    await dialog.getByTestId('coverage-no').click();
    const panel = dialog.getByTestId('coverage-no-panel');
    await expect(panel).toContainText(ar(info) ? 'سيفتح Spot مراجعة المسار الثاني' : 'Spot will open the second-lane review');
    await expect(panel.getByTestId('coverage-override-note')).toBeVisible();   // the reading suggested Yes
    await expect(panel.getByTestId('coverage-no-confirm')).toBeDisabled();   // a place is picked first: never guessed
    await panel.locator('input[name="coverage-stop"]').fill('Shanghai');
    await panel.locator('input[name="coverage-stop"]').press('Enter');
    await expect(panel.getByTestId('coverage-stop-known')).toContainText('CNSGH');
    await panel.getByTestId('coverage-no-confirm').click();
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    const review = page.getByTestId('open-review');
    await expect(review).toHaveCount(1);
    await expect(review).toContainText(ar(info) ? 'أجيبوا عنها في مراجعة المسار الثاني أعلاه' : 'Answer it in the second-lane review above, near the lanes.');
    await expect(review.getByTestId('open-review-evidence')).toContainText(/does not cover delivery to/);
    await expect(review.getByTestId('open-review-place')).toContainText('CNSGH');
  });
});
