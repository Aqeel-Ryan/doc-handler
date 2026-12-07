import { expect, test } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { expectDirection, expectNoSidewaysScroll } from './support';
import { paneUrl } from './review-support';

// The seed holds, per language, an RFQ "Parties Ready {lang}" whose consignee was read from a mail, and the company's list "E2E Watch" (entry: Mohammed Al Rashid). A spec changes only its own.
async function openParties(page: import('@playwright/test').Page, lang: 'en' | 'ar') {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === `Parties Ready ${lang}`);
  expect(row, 'the seed holds the RFQ').toBeTruthy();
  await page.goto(paneUrl(row!.id, 'check_request'));   // the parties are worked on "Check the request", in the RFQ's pane (round 3.2)
  await expect(page.getByTestId('rfq-parties')).toBeVisible();
  return row!.id;
}

test.describe('parties named on the shipment', () => {
  test('the consignee read from the mail is shown; a person adds a listed shipper: a review opens for that role; clearing it closes the review', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openParties(page, lang);
    await expectDirection(page, lang);
    await expect(page.getByTestId('party-name-consignee')).toContainText(lang === 'ar' ? 'شركة النور للتجارة' : 'Al Noor Trading LLC');
    await expect(page.getByTestId('parties-list')).toContainText(lang === 'ar' ? 'مقروء من البريد' : 'read from the mail');
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);

    await page.getByTestId('parties-toggle').click();
    await page.getByTestId('party-shipper').fill('Muhammed Al Rashid');
    await page.getByTestId('party-shipper-country').fill('qa');
    await page.getByTestId('parties-save').click();
    const hit = page.getByTestId('sanctions-open-hit');
    await expect(hit).toHaveCount(1);
    await expect(hit.getByTestId('hit-party')).toContainText('Muhammed Al Rashid');
    await expect(hit).toContainText(lang === 'ar' ? 'الشاحن' : 'Shipper');
    await expect(page.getByTestId('party-name-shipper')).toBeVisible();
    await expect(page.getByTestId('parties-list')).toContainText(lang === 'ar' ? 'أدخله شخص' : 'entered by a person');
    await expectNoSidewaysScroll(page);
    await page.goto(`/rfqs/${id}`);   // the timeline is on the read-only details page
    await expect(page.getByTestId('timeline')).toContainText(lang === 'ar' ? 'تغيّرت الأطراف المذكورة في الشحنة' : 'Parties on the shipment changed');
    await page.goto(paneUrl(id, 'check_request'));

    await page.getByTestId('parties-toggle').click();
    await page.getByTestId('party-shipper').fill('');
    await page.getByTestId('parties-save').click();
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);
    const st = await apiGet<{ blocked: boolean }>(page, `/rfqs/${id}/sanctions`);
    expect(st.blocked).toBe(false);
  });

  test('the paste box fills the consignee from the pasted text, and "to order" is left blank', async ({ page }) => {
    await page.goto('/rfqs/new');
    await page.getByTestId('paste-box').fill('Please quote 2 x 40HC Shanghai to Hamad, contact Ahmed\nConsignee: Delta Foods LLC\nNotify party: To order');
    await page.getByTestId('paste-read').click();
    await expect(page.getByTestId('paste-summary')).toBeVisible();
    await expect(page.getByTestId('party-consignee')).toHaveValue('Delta Foods LLC');
    await expect(page.getByTestId('party-notify')).toHaveValue('');
    await expectNoSidewaysScroll(page);
  });
});

test.describe('partners screened at import', () => {
  test('the result says how many partners were screened and how many possible matches; the matches are listed in Settings > Sanctions', async ({ page }, info) => {
    const lang = langOf(info);
    const name = `Mohammed Al Rashid Lines ${lang}`;
    await page.goto('/partners');
    const panel = page.getByTestId('partner-import');
    await panel.locator('textarea[name="partnerCsv"]').fill(`partner,email,kind,country,language\n${name},rates@rashid-lines-${lang}.test,agent,QA,en\n`);
    await panel.getByTestId('csv-check').click();
    await panel.getByTestId('csv-import').click();
    await expect(panel.getByTestId('csv-screened')).toContainText(lang === 'ar' ? 'مطابقات محتملة' : 'possible matches');
    await expect(panel.getByTestId('csv-screened')).toContainText('1');
    await panel.getByTestId('csv-screened').getByRole('link').click();
    await page.waitForURL('**/settings/sanctions');
    const mine = page.locator('[data-testid="open-match"][data-kind="partner"]').filter({ hasText: name });
    await expect(mine).toHaveCount(1);
    await expectDirection(page, lang);
    await expectNoSidewaysScroll(page);
  });
});
