import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { asPerson } from './roles';
import { answerOption, paneUrl } from './review-support';

// ROUND 2.1 in the browser. (1) The quotation's validity (decision 56): "Valid until" starts at the partner's earliest validity and is the coordinator's to change; later than the partner's is a one-line
// notice, a past date is refused, and an empty date keeps the one button off with a plain message. (2) The company's own blocked-country list (decision 21): the Owner keeps it from the policy page; a
// coordinator only reads it. Uses the seeded customer "Terms Off <lang>"; the draft is withdrawn at the end so the other specs find the RFQ as they expect.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const words = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;   // the server's own date words
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function openRfq(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'price_quotation'));
  await expect(page.getByTestId('review-price-page')).toBeVisible();
}

test.describe.serial('round 2.1: validity and blocked countries', () => {
  test('Valid until starts at the partner’s validity; later shows a notice, the past is refused, empty keeps the button off; the date typed is the one on the quotation', async ({ page }, info) => {
    await openRfq(page, `Terms Off ${langOf(info)}`);
    await answerOption(page);
    const input = page.getByTestId('valid-until-input');
    const partner = await input.inputValue();
    expect(partner, 'the seeded option carries a partner validity: the field starts there').toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(page.getByTestId('valid-partner')).toContainText(words(partner));
    await expect(page.getByTestId('valid-later-notice')).toHaveCount(0);
    await expect(page.getByTestId('quotation-make')).toBeEnabled();
    // later than the partner's: a notice, not a block
    const later = addDays(partner, 3);
    await input.fill(later);
    await expect(page.getByTestId('valid-later-notice')).toBeVisible();
    await expect(page.getByTestId('valid-later-notice')).toContainText(words(partner));
    await expect(page.getByTestId('quotation-make')).toBeEnabled();
    // a date in the past: refused
    await input.fill('2020-01-01');
    await expect(page.getByTestId('valid-past')).toBeVisible();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    // empty: the button waits and says why (nothing is filled in for the person)
    await input.fill('');
    await expect(page.getByTestId('valid-missing')).toBeVisible();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();
    // the date the person typed is the date on the quotation
    await input.fill(later);
    if (langOf(info) === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await expect(page.getByTestId('quotation-valid')).toContainText(later);
    await page.getByTestId('quotation-withdraw').click();
    await expect(page.getByTestId('review-form')).toBeVisible();
  });

  test('the Owner keeps the blocked-country list: add, see it, remove; a coordinator only reads it (and cannot change it); the product ships none', async ({ page: sara, browser }, info) => {
    const { ctx, page } = await asPerson(browser, 'owner', info);
    await page.goto('/policy');
    const card = page.getByTestId('blocked-countries');
    await expect(card).toBeVisible();
    await expect(page.getByTestId('blocked-empty')).toBeVisible();   // empty to start
    await page.getByTestId('blocked-code').fill('KP');
    await page.getByTestId('blocked-add').click();
    await expect(page.locator('[data-testid="blocked-list"] [data-code="KP"]')).toBeVisible();
    await expect.poll(async () => (await apiGet<{ blockedCountries: string[] }>(page, '/settings')).blockedCountries).toEqual(['KP']);
    await page.getByTestId('blocked-code').fill('KP');
    await page.getByTestId('blocked-add').click();   // already on the list: said, nothing doubled
    await expect(card.locator('.status-line.bad')).toBeVisible();
    await page.getByTestId('blocked-code').fill('K1');
    await page.getByTestId('blocked-add').click();
    await expect(card.locator('.status-line.bad')).toBeVisible();
    // the coordinator reads the list (it is what screens their RFQs) and cannot change it
    expect((await apiGet<{ blockedCountries: string[] }>(sara, '/settings')).blockedCountries).toEqual(['KP']);
    const refused = await sara.request.fetch('/api/proxy/settings/policy', { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-csrf-token': ((await (await sara.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf }, data: JSON.stringify({ blockedCountries: [] }) });
    expect(refused.status()).toBe(403);
    // the Owner takes it off again
    await page.locator('[data-testid="blocked-list"] [data-code="KP"]').getByTestId('blocked-remove').click();
    await expect(page.getByTestId('blocked-empty')).toBeVisible();
    await expect.poll(async () => (await apiGet<{ blockedCountries: string[] }>(page, '/settings')).blockedCountries).toEqual([]);
    await ctx.close();
  });
});
