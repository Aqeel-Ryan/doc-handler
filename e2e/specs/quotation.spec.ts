import { expect, test, type Page } from '@playwright/test';
import { langOf } from './intake-support';
import { openRfqOf, answerOption } from './review-support';
import { policy } from './roles';

const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
interface Outbox { mails: Array<{ from: string; to: string[]; subject: string; text: string; attachments: Array<{ filename: string; mimeType: string; base64: string }> }> }
const outbox = async (): Promise<Outbox> => (await fetch(`${API}/__e2e/outbox`)).json() as Promise<Outbox>;

/** "Review the price" of the seeded RFQ: the form to make the quotation is there once an option is picked (nothing is picked for the person). */
async function openRfq(page: Page, customer: string) {
  await openRfqOf(page, customer, 'price');
  await expect(page.getByTestId('compare')).toBeVisible();
}

// One RFQ with one priced option per language project: the steps go on from one another.
test.describe.serial('quotation and send', () => {
  test('no default markup is set: the field starts empty, the button waits for a figure, MARSA names none', async ({ page, browser }, info) => {
    await policy(browser, info, { defaultMarginPct: null });   // the Owner clears the default (the seed sets 12 as the Owner's policy); put back below
    try {
      await openRfq(page, `Quotation Ready ${langOf(info)}`);
      await answerOption(page);
      await expect(page.getByTestId('margin-none-set')).toBeVisible();
      await expect(page.getByTestId('margin-suggestion')).toHaveCount(0);
      await expect(page.getByTestId('margin-input')).toHaveValue('');
      await expect(page.getByTestId('quotation-make')).toBeDisabled();
      await page.getByTestId('margin-input').fill('15');
      await expect(page.getByTestId('quotation-make')).toBeEnabled();
      await page.getByTestId('margin-input').fill('');
      await expect(page.getByTestId('quotation-make')).toBeDisabled();
    } finally {
      await policy(browser, info, { defaultMarginPct: 12 });
    }
  });

  test('the margin must be confirmed before a draft can be made; then the draft shows the price, the lines and the PDF', async ({ page }, info) => {
    await openRfq(page, `Quotation Ready ${langOf(info)}`);
    await expect(page.getByTestId('review-form')).toBeVisible();
    await expect(page.getByTestId('margin-form')).toHaveCount(0);   // nothing is picked for the person: no draft can be made yet
    await answerOption(page);
    await expect(page.getByTestId('margin-input')).toHaveValue('12');   // the field starts with the suggested markup ...
    await expect(page.getByTestId('margin-use')).toHaveCount(0);        // ... and the one button is the person's confirmation of it
    await expect(page.getByTestId('quotation-make')).toContainText(/12/);
    await expect(page.getByTestId('margin-preview')).toContainText('1,120.00');
    await page.getByTestId('margin-input').fill('15');
    await expect(page.getByTestId('margin-preview')).toContainText('1,150.00');
    await expect(page.getByTestId('quotation-make')).toContainText(/15/);
    await page.getByTestId('show-routing').check();
    if (langOf(info) === 'ar') await page.getByTestId('quotation-language').selectOption('ar');   // the Arabic project makes an Arabic quotation (text, subject and PDF)
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await expect(page.getByTestId('quotation-sell')).toContainText('1,150.00');
    await expect(page.getByTestId('quotation-pdf')).toBeVisible();
    await expect(page.getByTestId('quotation-inside')).toContainText('1,000.00');   // the person sees cost and margin; the mail and the PDF do not
    const draft = page.getByTestId('quotation-draft');
    await expect(draft).toBeVisible();
    await expect(draft.getByTestId('draft-to')).toHaveValue(/quotation-ready-(en|ar)\.test/);
    await expect(draft.getByTestId('draft-body')).not.toHaveValue(/Quetzalcoatl|margin|1,000/i);
    if (langOf(info) === 'ar') await expect(draft.getByTestId('draft-body')).toHaveValue(/عرض السعر مرفق/);
    await expect(draft.getByTestId('draft-attachment')).toContainText('.pdf');
    await expect(draft.getByTestId('draft-sanctions')).toBeAttached();   // the lines under it (not screened, a stale list, a block) depend on the lists the company has loaded
    await expect(page.getByTestId('draft-send')).toBeEnabled();
  });

  test('editing the draft makes Send wait for a save; Send then sends exactly one mail with the PDF and none of the cost or margin', async ({ page }, info) => {
    await openRfqOf(page, `Quotation Ready ${langOf(info)}`, 'price');
    const before = (await outbox()).mails.length;
    const body = page.getByTestId('draft-body');
    await body.fill(`${await body.inputValue()}\nThank you.`);
    await expect(page.getByTestId('draft-send')).toBeDisabled();
    await page.getByTestId('draft-save').click();
    await expect(page.getByTestId('draft-send')).toBeEnabled();
    await page.getByTestId('draft-send').click();
    await expect(page.getByTestId('quotation-sent')).toBeVisible();
    await expect(page.getByTestId('quotation-draft')).toHaveCount(0);
    const mails = (await outbox()).mails;
    expect(mails.length).toBe(before + 1);
    const m = mails.at(-1)!;
    expect(m.to[0]).toMatch(/quotation-ready-(en|ar)\.test/);
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]!.mimeType).toBe('application/pdf');
    expect(Buffer.from(m.attachments[0]!.base64, 'base64').subarray(0, 4).toString()).toBe('%PDF');
    expect(m.text + m.subject).not.toMatch(/Quetzalcoatl|margin|1,000\.00|15%/i);
    expect(m.text).toContain('1,150.00');
    // the quotation stays sent after a reload, with its time
    await page.reload();
    await expect(page.getByTestId('quotation-sent')).toBeVisible();
    expect((await outbox()).mails.length).toBe(before + 1);
  });
});
