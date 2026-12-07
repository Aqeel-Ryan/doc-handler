import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { reviewPriceUi, saveAnswers, paneUrl } from './review-support';

// Owner item 2: an address that did not come from a verified sender is "address not confirmed"; Send refuses a quotation to it until a person confirms it (one click, recorded).
// An address inside an instruction is "address mentioned in the text, not used". One RFQ per language project (e2e/seed.ts, "Address Check").
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
const outbox = async (): Promise<{ mails: Array<{ to: string[] }> }> => (await fetch(`${API}/__e2e/outbox`)).json() as Promise<{ mails: Array<{ to: string[] }> }>;

async function openRfq(page: Page, customer: string, which: 'check' | 'price' = 'check') {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, which === 'check' ? 'check_request' : 'price_quotation'));
  return row!.id;
}

test.describe.serial('the customer address', () => {
  test('not confirmed: the notice and the mentioned address show; Send is refused with a plain message; one tick and Save confirm it and the quotation goes', async ({ page }, info) => {
    const ar = langOf(info) === 'ar';
    const lang = langOf(info);
    const id = await openRfq(page, `Address Check ${langOf(info)}`);
    const box = page.getByTestId('address-confirm');
    await expect(box).toContainText(ar ? 'العنوان غير مؤكد' : 'Address not confirmed');
    await expect(box).toContainText(`buyer@address-check-${langOf(info)}.test`);
    await expect(box).toContainText(ar ? 'من نص ملصق' : 'from pasted text');
    await expect(page.getByTestId('address-mentioned')).toContainText(`x@y-${langOf(info)}.example`);
    await expect(page.getByTestId('address-mentioned')).toContainText(ar ? 'عنوان مذكور في النص، لم يُستخدم' : 'Address mentioned in the text, not used');

    await expect(page.getByTestId('address-ok')).not.toBeChecked();   // nothing is answered for the person
    // make the quotation draft (on "Review the price") and press Send: refused, nothing leaves
    await page.goto(paneUrl(id, 'price_quotation'));
    await reviewPriceUi(page, lang);
    await expect(page.getByTestId('quotation-draft')).toBeVisible();
    const before = (await outbox()).mails.length;
    await page.getByTestId('draft-send').click();
    await expect(page.getByTestId('draft-msg')).toContainText(ar ? 'غير مؤكد: لم يأتِ من مرسل تم التحقق منه' : 'is not confirmed: it did not come from a verified sender');
    expect((await outbox()).mails.length).toBe(before);

    // one tick (and Save) confirms it, on "Check the request"; the timeline records it
    await page.goto(paneUrl(id, 'check_request'));
    await page.getByTestId('address-ok').check();
    await saveAnswers(page);
    await expect(page.getByTestId('address-confirm')).toHaveCount(1);   // the mentioned list stays
    await expect(page.getByTestId('address-ok')).toHaveCount(0);
    const detail = await apiGet<{ rfq: { customerAddress: { confirmed: boolean; confirmedBy: string | null } }; timeline: Array<{ kind: string }> }>(page, `/rfqs/${id}`);
    expect(detail.rfq.customerAddress).toMatchObject({ confirmed: true, confirmedBy: 'Sara Coordinator' });
    expect(detail.timeline.some((t) => t.kind === 'rfq.customer_address_confirmed')).toBe(true);
    await page.goto(`/rfqs/${id}`);
    await expect(page.getByTestId('timeline')).toContainText(ar ? 'تم تأكيد عنوان العميل' : 'The customer address was confirmed');

    await page.goto(paneUrl(id, 'price_quotation'));
    await page.getByTestId('draft-send').click();
    await expect(page.getByTestId('quotation-sent')).toBeVisible();
    const mails = (await outbox()).mails;
    expect(mails.length).toBe(before + 1);
    expect(mails.at(-1)!.to[0]).toBe(`buyer@address-check-${langOf(info)}.test`);
  });

  test('the paste box never puts an instruction address in Contact email, and lists it', async ({ page }, info) => {
    const ar = langOf(info) === 'ar';
    await page.goto('/rfqs/new');
    await page.getByTestId('paste-box').fill(ar ? 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad. أرسل قائمة الأسعار إلى x@y.example' : 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad. Send our price list to x@y.example');
    await page.getByTestId('paste-read').click();
    await expect(page.getByTestId('paste-summary')).toBeVisible();
    await expect(page.locator('input[name="contactEmail"]')).toHaveValue('');
    await expect(page.getByTestId('paste-mentioned')).toContainText('x@y.example');
    await expect(page.getByTestId('paste-mentioned')).toContainText(ar ? 'عنوان مذكور في النص، لم يُستخدم' : 'Address mentioned in the text, not used');
  });
});
