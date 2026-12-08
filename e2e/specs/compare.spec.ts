import type { Page } from '@playwright/test';
import { expect, test } from './roles';
import { langOf } from './intake-support';
import { openRfqOf as openPrice, lookBack } from './review-support';

/** "Review the price" of a seeded RFQ: the comparison opens by itself, so the table is there once the screen is. */
async function openRfqOf(page: Page, customer: string) {
  const id = await openPrice(page, customer);
  await expect(page.getByTestId('compare')).toBeVisible();
  return id;
}
/** Picking an option asks the coverage of every quote: the person answers Yes to each question on the screen (a tick; nothing is pre-selected). */
async function confirmCoverage(page: Page, questions = 1) {
  await expect(page.getByTestId('coverage-ask')).toHaveCount(questions);
  for (const ask of await page.getByTestId('coverage-ask').all()) {
    await expect(ask.getByTestId('coverage-yes')).not.toBeChecked();
    await ask.getByTestId('coverage-yes').check();
  }
}
const rowOf = (page: Page, partner: string) => page.locator(`[data-testid="option-row"][data-partner="${partner}"]`);

test.describe.serial('compare and choose', () => {
  test('the comparison opens by itself, and the Lowest price mark is said to be only a mark', async ({ page }, info) => {
    await openRfqOf(page, `Compare Ready ${langOf(info)}`);
    await expect(page.getByTestId('compare-table')).toBeVisible();   // nobody pressed "Compare the prices": the screen opened it
    await expect(page.getByTestId('compare-tick-note')).toBeVisible();
    await expect(page.getByTestId('margin-box')).toHaveCount(0);
    await expect(page.getByTestId('compare-run')).toHaveCount(0);
    await expect(page.getByTestId('close-compare')).toHaveCount(0);
    // the pill says what is true: replies are not closed once the comparison is open (late replies still come in)
    await expect(page.getByTestId('sourcing')).not.toContainText(/Closed for replies|أُغلق استقبال الردود/);
    if (await page.getByTestId('sourcing-comparing-note').count()) await expect(page.getByTestId('sourcing')).toContainText(langOf(info) === 'ar' ? 'تتم مقارنة الأسعار' : 'Comparing prices');
  });

  test('the options: one tick, an incomplete option with its reason, an expired one with its reason; nothing is picked', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Compare Ready ${lang}`);
    await expect(page.getByTestId('compare-table')).toBeVisible();
    await expect(page.getByTestId('option-row')).toHaveCount(4);
    await expect(page.locator('[data-testid="option-row"][data-selected="yes"]')).toHaveCount(0);   // the suggestion is only marked
    await expect(page.locator('[data-testid="option-row"][data-suggested="yes"]')).toHaveCount(1);
    const alpha = rowOf(page, `E2E Compare Alpha ${lang}`);
    await expect(alpha).toHaveAttribute('data-suggested', 'yes');
    await expect(alpha.getByTestId('choose')).not.toBeChecked();
    // the mark says Lowest price (decision 57), never Suggested; round 4.0: nobody has confirmed its coverage yet, and the mark says so
    await expect(alpha.getByTestId('badge-suggested')).toHaveText(lang === 'ar' ? 'أقل سعر، التغطية غير مؤكدة' : 'Lowest price, coverage not confirmed');
    await expect(alpha.getByTestId('badge-suggested')).toHaveAttribute('data-coverage-confirmed', 'no');
    await expect(page.getByTestId('compare-tick-note')).toContainText(lang === 'ar' ? 'أقل سعر' : 'Lowest price');
    await expect(alpha.getByTestId('option-price')).toContainText('1,300');
    await expect(alpha.getByTestId('option-routing')).toHaveText(/Direct|مباشر/);
    await expect(alpha.getByTestId('option-coverage')).toHaveText(/Port to port|من ميناء إلى ميناء/);
    const beta = rowOf(page, `E2E Compare Beta ${lang}`);
    await expect(beta).toHaveAttribute('data-complete', 'no');
    await expect(beta.getByTestId('badge-incomplete')).toBeVisible();
    await expect(beta.getByTestId('incomplete-reason').first()).toHaveAttribute('data-code', 'dest_charges_ask');   // round 5.0 (DESTINATION-CHARGES.md E2): port to port, no tariff line: the charges are asked
    await expect(beta.getByTestId('part-destination')).toHaveAttribute('data-state', 'missing');
    await expect(beta.getByTestId('choose')).toBeEnabled();                 // an incomplete option can be picked, with an acknowledgement (see below)
    await expect(beta.getByTestId('incomplete-choosable')).toBeVisible();
    await expect(beta.getByTestId('badge-suggested')).toHaveCount(0);
    const gamma = rowOf(page, `E2E Compare Gamma ${lang}`);
    await expect(gamma).toHaveAttribute('data-eligible', 'no');
    await expect(gamma.getByTestId('ineligible-reason').first()).toHaveAttribute('data-code', 'expired');
    await expect(gamma.getByTestId('choose')).toBeDisabled();
    const delta = rowOf(page, `E2E Compare Delta ${lang}`);
    await expect(delta.getByTestId('not-suggested-reason')).toContainText(/100/);
  });

  test('picking an option shows its cost and the suggested markup in the field; another can be picked until a quotation is sent', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Compare Ready ${lang}`);
    await expect(page.getByTestId('review-hint')).toBeVisible();   // nothing is picked: the screen says so
    const delta = rowOf(page, `E2E Compare Delta ${lang}`);
    await expect(delta.getByTestId('choose')).toBeEnabled();
    await delta.getByTestId('choose').check();
    await expect(rowOf(page, `E2E Compare Delta ${lang}`)).toHaveAttribute('data-selected', 'yes');
    const form = page.getByTestId('margin-form');
    await expect(form).toBeVisible();
    await expect(form.getByTestId('margin-cost')).toContainText('1,400');
    await expect(form.getByTestId('margin-suggestion')).toContainText('%');
    await expect(form.getByTestId('margin-input')).toHaveValue('12');   // the field starts with the suggested markup
    await expect(form.getByTestId('margin-use')).toHaveCount(0);
    await expect(page.getByTestId('margin-preview')).toContainText('1,568.00');   // 12% on 1,400.00
    // picking another option is allowed until a quotation is sent
    await rowOf(page, `E2E Compare Alpha ${lang}`).getByTestId('choose').check();
    await expect(rowOf(page, `E2E Compare Alpha ${lang}`)).toHaveAttribute('data-selected', 'yes');
    await expect(rowOf(page, `E2E Compare Delta ${lang}`)).toHaveAttribute('data-selected', 'no');
    await expect(page.getByTestId('margin-form').getByTestId('margin-cost')).toContainText('1,300');
  });
});

const markupLabel = (lang: string) => (lang === 'ar' ? /هامش الربح على التكلفة/ : /Markup on cost/);

test.describe.serial('an incomplete option can be chosen after the acknowledgement, and the quotation says what is not included', () => {
  test('never suggested or first; picking it lists what is not priced and the one button stays off until every box is ticked', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Incomplete Choice ${lang}`);
    await expect(page.getByTestId('option-row')).toHaveCount(2);
    const cheap = rowOf(page, `E2E Incomplete Cheap ${lang}`), full = rowOf(page, `E2E Incomplete Full ${lang}`);
    await expect(cheap).toHaveAttribute('data-complete', 'no');
    await expect(cheap).toHaveAttribute('data-suggested', 'no');
    await expect(full).toHaveAttribute('data-suggested', 'yes');
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-partner', `E2E Incomplete Full ${lang}`);   // the cheaper incomplete one is never ranked above
    await cheap.getByTestId('choose').check();
    await confirmCoverage(page);   // the coverage first, then what is not priced
    const panel = page.getByTestId('ack-panel');
    await expect(panel).toBeVisible();
    // round 5.0 (DESTINATION-CHARGES.md row E2): port to port to Hamad, no tariff line: the partner's words do not say whether the port charges are included, so the person is asked (no tick)
    const ask = panel.getByTestId('dest-charges-ask');
    await expect(ask).toHaveCount(1);
    await expect(ask).toHaveAttribute('data-component', 'destination');
    await expect(ask).toContainText(lang === 'ar' ? 'لا يذكر سعر الشريك إن كانت رسوم الوجهة في' : 'The partner’s price does not say whether destination charges at');
    await expect(ask.getByTestId('dest-charges-included').locator('..')).toContainText(lang === 'ar' ? 'مشمولة في سعر الشريك' : 'Included in the partner’s price');
    await expect(ask.getByTestId('dest-charges-not-included').locator('..')).toContainText(lang === 'ar' ? 'غير مشمولة: سيذكر عرض السعر ذلك' : 'Not included: the quotation will say so');
    await expect(ask.getByRole('radio', { checked: true })).toHaveCount(0);   // nothing is picked for the person
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await ask.getByTestId('dest-charges-not-included').check();
    await expect(page.getByTestId('quotation-make')).toBeEnabled();
  });

  test('the markup shows its margin of the sell price and its profit; the quotation states the exclusion in English and Arabic, in the preview, the mail and the PDF page', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfqOf(page, `Incomplete Choice ${lang}`);
    await rowOf(page, `E2E Incomplete Cheap ${lang}`).getByTestId('choose').check();
    await confirmCoverage(page);
    await page.getByTestId('dest-charges-ask').getByTestId('dest-charges-not-included').check();   // round 5.0 (E2): the charges question replaces the tick
    await expect(page.getByTestId('margin-form').getByText(markupLabel(lang)).first()).toBeVisible();
    await expect(page.getByTestId('form-exclusions')).toContainText(lang === 'ar' ? 'رسوم الوجهة غير مشمولة' : 'Destination charges not included');
    await expect(page.getByTestId('margin-input')).toHaveValue('12');   // the suggested markup, in the field from the start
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
    await lookBack(page);   // the pane moved on to "Send the quotation": the options are on "Set the price"
    await expect(rowOf(page, `E2E Incomplete Cheap ${lang}`)).toHaveAttribute('data-chosen', 'yes');
    await expect(rowOf(page, `E2E Incomplete Cheap ${lang}`).getByTestId('chosen-ack')).toBeVisible();
    await page.goto(`/rfqs/${id}`);
    await expect(page.getByTestId('timeline')).toContainText(lang === 'ar' ? 'أُقرّ بما هو غير مسعّر' : 'Acknowledged what is not priced');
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
  /** Picks the one option, answers nothing yet, and returns the question. */
  async function pickOnly(page: Page) {
    await page.getByTestId('option-row').first().getByTestId('choose').check();
    const ask = page.getByTestId('coverage-ask');
    await expect(ask).toBeVisible();
    await expect(ask.getByTestId('coverage-yes')).not.toBeChecked();   // asked, never pre-selected
    await expect(ask.getByTestId('coverage-no')).not.toBeChecked();
    return ask;
  }
  async function make(page: Page) {
    for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question
    for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();   // when the option leaves something unpriced
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await lookBack(page);   // the pane moved on to "Send the quotation": the options are on "Set the price"
  }

  test('not stated: the question names the destination and says the coverage was not stated; Spot\'s reading is text; one tick and the one button choose it, and it is not asked again', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Yes ${lang}`);
    await expect(page.getByTestId('option-row')).toHaveCount(1);
    const ask = await pickOnly(page);
    await expect(ask.getByTestId('coverage-question')).toContainText(/Hamad|حمد/i);
    await expect(ask.getByTestId('coverage-question')).toContainText(ar(info) ? 'هل يشمل هذا السعر التسليم إلى' : 'This rate covers delivery to');
    await expect(ask.getByTestId('coverage-read')).toContainText(ar(info) ? 'التغطية غير مذكورة' : 'Coverage not stated (taken as the lane asked)');
    await expect(ask.getByTestId('coverage-sentence')).toHaveCount(0);   // nothing was said, so no sentence
    await expect(ask.getByTestId('coverage-pre-read')).toHaveAttribute('data-pre', 'yes');   // the reading is shown as words, and not ticked for the person
    await expect(ask.getByTestId('coverage-override-note')).toHaveCount(0);
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await ask.getByTestId('coverage-yes').check();
    await make(page);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('coverage-ask')).toHaveCount(0);
    await expect(page.getByTestId('open-review')).toHaveCount(0);
    // the answer is stored: comparing the same price again keeps the choice and asks nothing
    // the pane reads the new comparison (new option ids) before a choice is made on it
    await Promise.all([page.waitForResponse((r) => r.request().method() === 'GET' && /\/rfqs\/[0-9a-f-]+\/compare$/.test(new URL(r.url()).pathname)), page.getByTestId('compare-again').click()]);
    await expect(page.getByTestId('option-row')).toHaveCount(1);
    await expect(page.getByTestId('coverage-ask')).toHaveCount(0);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await page.goto(`/rfqs/${new URL(page.url()).searchParams.get('rfq')}`);   // the timeline: the read-only details page
    await expect(page.getByTestId('timeline')).toContainText(ar(info) ? 'أُفيد بما إذا كان السعر المختار يشمل التسليم' : 'Said whether the chosen rate covers delivery');
  });

  test('stated and reaching: the coverage is confirmed too, with the partner\'s sentence quoted', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Stated ${lang}`);
    const ask = await pickOnly(page);
    await expect(ask.getByTestId('coverage-read')).toContainText(ar(info) ? 'من الباب إلى الباب' : 'Door to door');
    await expect(ask.getByTestId('coverage-sentence')).toHaveText('Our rate is door to door.');
    await expect(ask.getByTestId('coverage-sentence')).toHaveAttribute('dir', 'auto');
    await expect(ask.getByTestId('coverage-pre-read')).toHaveAttribute('data-pre', 'yes');
    await ask.getByTestId('coverage-yes').check();
    await make(page);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('open-review')).toHaveCount(0);
  });

  test('limiting words: nothing is suggested, the sentence is highlighted, and the person\'s answer and the one button choose', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Open ${lang}`);
    const ask = await pickOnly(page);
    await expect(ask.getByTestId('coverage-sentence')).toHaveText(ar(info) ? 'السعر من ميناء إلى ميناء، والنقل اللاحق على حساب المرسل إليه.' : 'Our rate is port to port, THC excluded.');
    await expect(ask.getByTestId('coverage-sentence')).toHaveAttribute('data-highlight', 'yes');
    await expect(ask.getByTestId('coverage-pre-read')).toHaveAttribute('data-pre', 'none');
    await expect(ask.getByTestId('coverage-pre-read')).toContainText(ar(info) ? 'اقرؤوا كلام الشريك' : 'Read the partner');
    await expect(ask.getByTestId('coverage-override-note')).toHaveCount(0);
    await ask.getByTestId('coverage-yes').check();
    await make(page);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
  });

  test('stated stop-short: the review is open already; Spot reads No and fills the place (text, not ticked); the person ticks No, the place is found, and the one button chooses (acknowledging what is not priced) with no second review', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage Short ${lang}`);
    await expect(page.getByTestId('open-review')).toHaveCount(1);   // raised early by the stated stop-short
    const ask = await pickOnly(page);
    await expect(ask.getByTestId('coverage-read')).toContainText(ar(info) ? 'ينتهي عند' : 'Stops at');
    await expect(ask.getByTestId('coverage-sentence')).toHaveText('Rate valid to Shanghai only.');
    await expect(ask.getByTestId('coverage-pre-read')).toHaveAttribute('data-pre', 'no');
    await expect(ask.getByTestId('coverage-override-note')).toHaveCount(0);   // nothing answered yet
    await ask.getByTestId('coverage-no').check();
    const panel = ask.getByTestId('coverage-no-panel');
    await expect(panel.locator('input[name^="coverage-stop"]')).toHaveValue('Shanghai');
    await expect(panel.locator('[data-testid$="-known"]').first()).toContainText('CNSGH');
    await expect(panel.getByTestId('coverage-override-note')).toHaveCount(0);   // agrees with the reading
    await make(page);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    await expect(page.getByTestId('open-review')).toHaveCount(1);
  });

  test('No (against the reading): asks where the rate stops with the place field, says the review will open and notes the override, chooses, and the page shows the open review', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Coverage No ${lang}`);
    const ask = await pickOnly(page);
    await ask.getByTestId('coverage-no').check();
    const panel = ask.getByTestId('coverage-no-panel');
    await expect(panel).toContainText(ar(info) ? 'سيفتح Spot مراجعة المسار الثاني' : 'Spot will open the second-lane review');
    await expect(panel.getByTestId('coverage-override-note')).toBeVisible();   // the reading suggested Yes
    await expect(page.getByTestId('quotation-make')).toBeDisabled();   // a place is picked first: never guessed
    const stop = panel.locator('input[name^="coverage-stop"]');
    await stop.fill('Shanghai');
    await stop.press('Enter');
    await expect(panel.locator('[data-testid$="-known"]').first()).toContainText('CNSGH');
    await make(page);
    await expect(page.getByTestId('option-row').first()).toHaveAttribute('data-chosen', 'yes');
    const review = page.getByTestId('open-review');
    await expect(review).toHaveCount(1);
    await expect(review).toContainText(ar(info) ? 'أجيبوا عنها في مراجعة المسار الثاني أعلاه' : 'Answer it in the second-lane review above, near the lanes.');
    await expect(review.getByTestId('open-review-evidence')).toContainText(/does not cover delivery to/);
    await expect(review.getByTestId('open-review-place')).toContainText('CNSGH');
  });
});
