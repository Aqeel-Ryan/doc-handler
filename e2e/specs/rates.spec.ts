import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { expectDirection } from './support';
import { buildXlsx } from '../../packages/filetext/test/xlsx-build';
import { paneUrl } from './review-support';

async function openRfqOf(page: Page, customer: string) {
  await page.goto('/rfqs');
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'price_quotation'));   // "Review the price": the replies, the prices and the comparison
  await expect(page.getByTestId('sourcing')).toBeVisible();
  return row!.id;
}

test.describe.serial('the rate sheets page', () => {
  test('shows the seeded active sheet; a file with a bad line is checked, its good lines imported as a draft, then activated, and its lines show the places', async ({ page }, info) => {
    const lang = langOf(info);
    const name = `E2E Upload ${lang}`;
    await page.goto('/rate-sheets');
    await expectDirection(page, lang);
    await expect(page.getByTestId('rates-page')).toBeVisible();
    await expect(page.getByTestId('rates-readonly')).toHaveCount(0);
    const seeded = page.locator('[data-testid="rates-row"]', { hasText: `E2E Shanghai FCL ${lang}` });
    await expect(seeded).toHaveAttribute('data-status', 'active');
    // check a file with one bad line
    await page.locator('input[name="sheetName"]').fill(name);
    await page.locator('select[name="sheetMode"]').selectOption('FCL');
    await page.locator('textarea[name="sheetCsv"]').fill(['type,origin,destination,equipment,basis,rate,label', 'rate,CNSHA,QADOH,40HC,per container,2300,Ocean freight', 'rate,Atlantis,QADOH,40HC,per container,2300,Ocean freight', 'rate,CNSHA,QADOH,20GP,per container,1500,Ocean freight'].join('\n'));
    await page.getByTestId('rates-check').click();
    const problem = page.locator('[data-testid="rates-problems"] li[data-line="3"]');
    await expect(problem).toBeVisible();
    await expect(problem).toHaveAttribute('data-code', 'origin_unknown');
    await expect(problem).toContainText('Atlantis');
    await expect(page.getByTestId('rates-import')).toHaveCount(0);
    // import the good lines as a draft
    await page.getByTestId('rates-import-good').click();
    await expect(page.getByTestId('rates-done')).toBeVisible();
    const row = page.locator('[data-testid="rates-row"]', { hasText: name });
    await expect(row).toHaveAttribute('data-status', 'draft');
    await expect(row).toHaveAttribute('data-version', '1');
    // activate it
    await row.getByTestId('rates-activate').click();
    await expect(page.locator('[data-testid="rates-row"]', { hasText: name })).toHaveAttribute('data-status', 'active');
    // its lines, with the places resolved
    await page.locator('[data-testid="rates-row"]', { hasText: name }).getByTestId('rates-view').click();
    const lines = page.getByTestId('sheet-lines-table').locator('[data-testid="sheet-line"]');
    await expect(lines).toHaveCount(2);
    await expect(lines.first()).toContainText(/CNSHA|CNSGH/);
    await expect(lines.first()).toContainText('QADOH');
    // a new upload of the same name is version 2 and leaves version 1 active until it is activated
    await page.locator('input[name="sheetName"]').fill(name);
    await page.locator('textarea[name="sheetCsv"]').fill(['type,origin,destination,equipment,basis,rate,label', 'rate,CNSHA,QADOH,40HC,per container,2200,Ocean freight'].join('\n'));
    await page.getByTestId('rates-check').click();
    await expect(page.getByTestId('rates-preview')).toBeVisible();
    await expect(page.getByTestId('rates-problems')).toHaveCount(0);
    await page.getByTestId('rates-import').click();
    await expect(page.locator(`[data-testid="rates-row"][data-name="${name}"][data-version="2"]`)).toHaveAttribute('data-status', 'draft');
    await expect(page.locator(`[data-testid="rates-row"][data-name="${name}"][data-version="1"]`)).toHaveAttribute('data-status', 'active');
  });
});

test.describe.serial('an Excel workbook as a rate sheet', () => {
  test('is read from its chosen sheet: the sheet picker, merged cells noted, problems by Excel row, the good lines imported as a draft', async ({ page }, info) => {
    const lang = langOf(info);
    const name = `E2E Workbook ${lang}`;
    const head = ['type', 'origin', 'destination', 'equipment', 'basis', 'rate', 'label'];
    const good = (n: number) => ['rate', 'CNSHA', 'QADOH', '40HC', 'per container', n, 'Ocean freight'];
    const bytes = buildXlsx([
      { name: 'Cover', rows: [['Rates for the year']] },
      { name: 'Rates', rows: [['Acme Freight rate card'], head, good(2300), ['rate', 'Atlantis', 'QADOH', '40HC', 'per container', 2300, 'Ocean freight'], ['rate', 'CNSHA', 'QADOH', '20GP', 'per container', 1500, 'Ocean freight']], merges: ['A1:D1'] },
    ]);
    await page.goto('/rate-sheets');
    await expectDirection(page, lang);
    await expect(page.locator('input[name="sheetFile"]')).toHaveAttribute('accept', /\.xlsx/);
    await page.locator('input[name="sheetName"]').fill(name);
    await page.locator('select[name="sheetMode"]').selectOption('FCL');
    await page.locator('input[name="sheetFile"]').setInputFiles({ name: 'rates.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });
    await page.getByTestId('rates-check').click();
    const picker = page.getByTestId('rates-sheet-picker');
    await expect(picker).toBeVisible();
    await expect(picker.getByTestId('rates-sheet-choice')).toHaveCount(2);
    await expect(picker).toContainText('Cover');
    await picker.locator('[data-sheet="Rates"] input[type="radio"]').check();
    await expect(page.getByTestId('rates-preview')).toBeVisible();
    await expect(page.getByTestId('rates-source')).toContainText('Rates');
    await expect(page.getByTestId('rates-merged-note')).toContainText(lang === 'ar' ? 'الخلايا المدمجة تُملأ عنكم' : 'Merged cells are filled in for you');
    const problem = page.locator('[data-testid="rates-problems"] li[data-line="4"]');
    await expect(problem).toBeVisible();
    await expect(problem).toHaveAttribute('data-code', 'origin_unknown');
    await expect(problem).toContainText(lang === 'ar' ? 'الصف 4' : 'Row 4');
    await page.getByTestId('rates-import-good').click();
    await expect(page.getByTestId('rates-done')).toBeVisible();
    const row = page.locator('[data-testid="rates-row"]', { hasText: name });
    await expect(row).toHaveAttribute('data-status', 'draft');
    await row.getByTestId('rates-view').click();
    await expect(page.getByTestId('sheet-lines-table').locator('[data-testid="sheet-line"]')).toHaveCount(2);
  });
});

test.describe.serial('"Use my rate sheets" on an RFQ', () => {
  test('makes a labelled quote with no partner name, with the breakdown, and the comparison treats it as complete', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfqOf(page, `Sheet Ready ${lang}`);
    await page.getByTestId('use-sheets-button').click();
    await expect(page.getByTestId('use-sheets-result')).toBeVisible();
    const row = page.locator('[data-testid="quote-row"]', { has: page.getByTestId('sheet-source') });
    await expect(row).toHaveCount(1);
    const label = row.getByTestId('sheet-source');
    await expect(label).toHaveAttribute('data-sheet-name', `E2E Shanghai FCL ${lang}`);
    await expect(label).toHaveAttribute('data-sheet-version', '1');
    await expect(label).toHaveAttribute('data-sheet-line', '2');
    await expect(label).toContainText(lang === 'ar' ? 'من قائمة أسعاركم' : 'From your rate sheet');
    await expect(row.getByTestId('quote-correct')).toHaveCount(0);
    await row.locator('summary').click();
    await expect(row.locator('[data-testid="sheet-step"]')).toHaveCount(2);
    const quotes = await apiGet<{ quotes: Array<{ source: string; partner_id: string | null; partner_name: string; total_amount: string | number; sheet_name: string }> }>(page, `/rfqs/${id}/sourcing`);
    const q = quotes.quotes.find((x) => x.source === 'sheet')!;
    expect(q).toMatchObject({ partner_id: null, partner_name: `Your rate sheet: E2E Shanghai FCL ${lang}`, sheet_name: `E2E Shanghai FCL ${lang}` });
    expect(Number(q.total_amount)).toBe(lang === 'en' ? 4800 : 3000);
    // pressing it again changes nothing: still one quote
    await page.getByTestId('use-sheets-button').click();
    await expect(page.getByTestId('use-sheets-result')).toBeVisible();
    expect((await apiGet<{ quotes: Array<{ source: string; status: string }> }>(page, `/rfqs/${id}/sourcing`)).quotes.filter((x) => x.source === 'sheet' && x.status === 'received')).toHaveLength(1);
    // the comparison: complete (freight and the sheet's destination charge), labelled with the sheet, never a partner name
    await page.goto(paneUrl(id, 'price_quotation'));   // the comparison opens by itself
    const option = page.locator('[data-testid="option-row"]', { has: page.getByTestId('sheet-source') });
    await expect(option).toHaveCount(1);
    await expect(option).toHaveAttribute('data-complete', 'yes');
    await expect(option.getByTestId('option-price')).toContainText(lang === 'en' ? '5,400' : '3,600');
  });
});
