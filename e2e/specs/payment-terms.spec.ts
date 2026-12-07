import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { asPerson, policy } from './roles';
import { answerOption, paneUrl } from './review-support';

// Payment terms are OPTIONAL and OFF by default. This spec runs the whole story per language on seeded customers ("Terms Off/None/Ready <lang>"): switched off there is no field anywhere and the
// mail carries nothing; switched on, NOTHING is pre-selected (decision 55: the coordinator picks, "No payment terms" included; the customer's standing terms are shown as a fact); credit comes from the standard list up to the customer's days; the limit warns; the markup never moves because of credit (decision 54).
// The company switch is put back OFF at the end, whatever happens. The Owner holds the policy and the customers' standing terms; the coordinator Sara works the quotations (read only on the policy).
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
interface Outbox { mails: Array<{ to: string[]; subject: string; text: string; attachments: Array<{ mimeType: string }> }> }
const outbox = async (): Promise<Outbox> => (await fetch(`${API}/__e2e/outbox`)).json() as Promise<Outbox>;

async function openRfq(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'price_quotation'));
  await expect(page.getByTestId('review-price-page')).toBeVisible();
  return row!.id;
}
const customerId = async (page: Page, name: string) => {
  const r = await apiGet<Array<{ id: string; name: string }>>(page, `/customers?q=${encodeURIComponent(name)}`);
  const c = r.find((x) => x.name === name);
  expect(c, name).toBeTruthy();
  return c!.id;
};

test.afterAll(async ({ browser }, info) => {
  await policy(browser, info, { paymentTermsEnabled: false });
});

test.describe.serial('payment terms', () => {
  test('switched off: no credit field in the policy, the customer, the quotation or the mail', async ({ page, browser }, info) => {
    const lang = langOf(info);
    const owner = await asPerson(browser, 'owner', info);
    await owner.page.goto('/policy');
    await expect(owner.page.getByTestId('payment-terms-settings')).toBeVisible();
    await expect(owner.page.locator('input[name="paymentTermsEnabled"]')).not.toBeChecked();
    await expect(owner.page.getByTestId('payment-terms-policy')).toHaveCount(0);
    await owner.ctx.close();
    const ready = await customerId(page, `Terms Ready ${lang}`);
    expect(await apiGet<Record<string, unknown>>(page, `/customers/${ready}`)).not.toHaveProperty('paymentTerms');
    await page.goto(`/customers/${ready}`);
    await expect(page.getByTestId('customer-terms')).toHaveCount(0);
    const id = await openRfq(page, `Terms Off ${lang}`);
    await answerOption(page);   // the markup and the terms are for the option the person picks
    await expect(page.getByTestId('margin-form')).toBeVisible();
    await expect(page.getByTestId('terms-choice')).toHaveCount(0);
    expect((await apiGet<{ paymentTerms: boolean; termsPolicy: unknown }>(page, `/rfqs/${id}/quotation`))).toMatchObject({ paymentTerms: false, termsPolicy: null });
    if (lang === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await expect(page.getByTestId('quotation-terms')).toHaveCount(0);
    await expect(page.getByTestId('quotation-credit-warning')).toHaveCount(0);
    await expect(page.getByTestId('draft-body')).not.toHaveValue(/payment|الدفع|شروط/i);
    await page.getByTestId('quotation-withdraw').click();
    await expect(page.getByTestId('review-form')).toBeVisible();
  });

  test('the Owner switches payment terms on and sets the policy (no credit cost, no new-customer default: decisions 54 and 55), and it is kept', async ({ browser }, info) => {
    const { ctx, page } = await asPerson(browser, 'owner', info);
    await page.goto('/policy');
    await page.locator('input[name="paymentTermsEnabled"]').check();
    await expect(page.getByTestId('payment-terms-policy')).toBeVisible();
    await page.locator('input[name="paymentTermsStandardDays"]').fill('0, 7, 15, 30, 45, 60');
    await expect(page.locator('select[name="paymentTermsNewCustomer"]')).toHaveCount(0);
    await expect(page.locator('input[name="creditCostOn"]')).toHaveCount(0);
    await expect(page.locator('input[name="creditCostPctPer30"]')).toHaveCount(0);
    await page.locator('input[name="paymentTermsMaxDays"]').fill('0');
    await page.getByRole('button', { name: /Save policy|حفظ السياسات/ }).click();
    await expect.poll(async () => (await apiGet<{ paymentTermsEnabled: boolean }>(page, '/settings')).paymentTermsEnabled).toBe(true);
    await page.reload();
    await expect(page.locator('input[name="paymentTermsEnabled"]')).toBeChecked();
    expect(await apiGet<Record<string, unknown>>(page, '/settings')).not.toHaveProperty('creditCostPctPer30');
    expect((await apiGet<{ paymentTermsStandardDays: number[] }>(page, '/settings')).paymentTermsStandardDays).toEqual([0, 7, 15, 30, 45, 60]);
    await ctx.close();
  });

  test('switched on, a customer with no days of their own gets no credit; a quotation goes out with none, and the mail says nothing of terms', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfq(page, `Terms None ${lang}`);
    await answerOption(page);
    await expect(page.getByTestId('terms-choice')).toBeVisible();
    await expect(page.getByTestId('terms-kind')).toHaveValue('');   // nothing is pre-selected: not even "In advance" (decision 55)
    await expect(page.getByTestId('terms-unchosen')).toBeVisible();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();   // until the coordinator chooses
    await page.getByTestId('terms-kind').selectOption('none');            // "No payment terms" is an explicit choice
    await expect(page.getByTestId('terms-unchosen')).toHaveCount(0);
    await expect(page.getByTestId('terms-no-credit')).toBeVisible();
    expect(await page.getByTestId('terms-kind').locator('option[value="credit"]').evaluate((o) => (o as HTMLOptionElement).disabled)).toBe(true);
    if (lang === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await expect(page.getByTestId('quotation-terms')).toHaveCount(0);
    await expect(page.getByTestId('draft-body')).not.toHaveValue(/payment|الدفع|شروط/i);
    const before = (await outbox()).mails.length;
    await page.getByTestId('draft-send').click();
    await expect(page.getByTestId('quotation-sent')).toBeVisible();
    const m = (await outbox()).mails;
    expect(m.length).toBe(before + 1);
    expect(m.at(-1)!.text).not.toMatch(/payment|الدفع/i);
    expect(m.at(-1)!.attachments[0]!.mimeType).toBe('application/pdf');
  });

  test('credit up to the customer’s days, from the standard list: the standing terms are shown but not selected, the markup does not move, the limit only warns, and the terms are stated in the mail but never the limit or the note', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfq(page, `Terms Ready ${lang}`);
    await answerOption(page);
    await expect(page.getByTestId('terms-kind')).toHaveValue('');   // this customer's own terms are SHOWN as a fact, never pre-selected
    await expect(page.getByTestId('terms-standing')).toContainText(/30/);
    await page.getByTestId('terms-kind').selectOption('credit');
    const options = await page.getByTestId('terms-days').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(options).toEqual(['0', '7', '15', '30']);                         // '0' is the empty "Choose the days"                              // the standard list, up to the customer's 30 days
    await expect(page.getByTestId('terms-days')).toHaveValue('0');           // the days are not pre-selected either (decision 55)
    await expect(page.getByTestId('terms-unchosen')).toBeVisible();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    await page.getByTestId('terms-days').selectOption('30');
    await expect(page.getByTestId('credit-cost-working')).toHaveCount(0);   // the credit-cost uplift is gone (decision 54)
    await expect(page.getByTestId('margin-suggestion')).toContainText('12');
    await expect(page.getByTestId('margin-input')).toHaveValue('12');   // the markup does not move because of credit
    await expect(page.getByTestId('margin-preview')).toContainText('1,120.00');
    if (lang === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await expect(page.getByTestId('quotation-terms')).toBeVisible();
    await expect(page.getByTestId('quotation-credit-warning')).toBeVisible();   // 1,120 is over the limit of 500: a warning, the draft is made all the same
    await expect(page.getByTestId('quotation-credit-warning')).toHaveAttribute('data-code', 'credit_limit_exceeded');
    const body = page.getByTestId('draft-body');
    await expect(body).toHaveValue(lang === 'ar' ? /شروط الدفع: الدفع خلال 30 يومًا/ : /Payment terms: Payment within 30 days/);
    await expect(body).not.toHaveValue(/500|limit|Ramadan|رمضان|what has been paid/i);
    await expect(page.getByTestId('draft-send')).toBeEnabled();
  });

  test('the Owner edits the customer’s payment terms and they are kept; the note and the limit stay inside; the coordinator cannot', async ({ page: sara, browser }, info) => {
    const lang = langOf(info);
    const { ctx, page } = await asPerson(browser, 'owner', info);
    const id = await customerId(page, `Terms Ready ${lang}`);
    await sara.goto(`/customers/${id}`);
    await expect(sara.getByTestId('customer-terms').locator('select[name="termsKind"]')).toHaveCount(0);   // the standing terms are the Owner's to change
    await page.goto(`/customers/${id}`);
    const card = page.getByTestId('customer-terms');
    await expect(card).toBeVisible();
    await expect(card.locator('select[name="termsKind"]')).toHaveValue('credit');
    await expect(card.locator('input[name="termsDays"]')).toHaveValue('30');
    await card.locator('input[name="termsDays"]').fill('15');
    await card.locator('input[name="creditReviewOn"]').fill('2027-03-01');
    await page.getByTestId('terms-save').click();
    await expect.poll(async () => (await apiGet<{ paymentTerms: { days: number; reviewOn: string } }>(page, `/customers/${id}`)).paymentTerms).toMatchObject({ days: 15, reviewOn: '2027-03-01' });
    await page.reload();
    await expect(page.getByTestId('customer-terms').locator('input[name="termsDays"]')).toHaveValue('15');
    // more days than the customer may have are refused on the quotation by the API (the form never offers them)
    const rfq = await openRfq(sara, `Terms Ready ${lang}`);
    const view = await apiGet<{ termsPolicy: { allowedDays: number[] } }>(sara, `/rfqs/${rfq}/quotation`);
    expect(view.termsPolicy.allowedDays).toEqual([7, 15]);
    await ctx.close();
  });
});
