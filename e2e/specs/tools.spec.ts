import { expect, test } from '@playwright/test';
import { expectDirection, type Lang } from '../support';

/**
 * The public tools, in a real browser with NO sign-in, in English and Arabic (right to left): Incoterms 2020, the demurrage and detention calculator, the ROI calculator (shareable link) and the
 * consignment note template. Nothing here may call the API: everything is worked out in the browser.
 */
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;
const origin = process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100';

test.beforeEach(async ({ context, page }, info) => {
  await context.addCookies([{ name: 'lang', value: lang(info), url: origin }]);
  (page as unknown as { apiCalls: string[] }).apiCalls = [];
  page.on('request', (r) => { if (/\/api\//.test(new URL(r.url()).pathname)) (page as unknown as { apiCalls: string[] }).apiCalls.push(r.url()); });
});
test.afterEach(async ({ page }) => { expect((page as unknown as { apiCalls: string[] }).apiCalls, 'a public tool called the API').toEqual([]); });

test('the tools are open without a sign-in, in the right language and direction, with the four tools listed', async ({ page }, info) => {
  const l = lang(info);
  const r = await page.goto('/tools');
  expect(new URL(page.url()).pathname).toBe('/tools');                   // not sent to sign in
  expect(r!.status()).toBeLessThan(400);
  await expectDirection(page, l);
  await expect(page.getByTestId('tool-link')).toHaveCount(4);
  await expect(page.getByTestId('no-send')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/tools-${l}.png`, fullPage: true });
});

test('the language switch changes the language and the direction of a public page', async ({ page }, info) => {
  const l = lang(info), other: Lang = l === 'en' ? 'ar' : 'en';
  await page.goto('/tools');
  await page.getByTestId('tools-lang').click();
  await expect(page.locator('html')).toHaveAttribute('lang', other);
  await expect(page.locator('html')).toHaveAttribute('dir', other === 'ar' ? 'rtl' : 'ltr');
  await page.getByTestId('tools-lang').click();                          // and back
  await expect(page.locator('html')).toHaveAttribute('lang', l);
});

test('Incoterms 2020: eleven rules, the sea-only four on request, EXW is the buyer\'s to clear and DDP the seller\'s, printable', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/tools/incoterms'); await expectDirection(page, l);
  await expect(page.getByTestId('incoterm')).toHaveCount(11);
  await page.getByTestId('inc-filter').selectOption('sea');
  expect(await page.getByTestId('incoterm').evaluateAll((e) => e.map((x) => x.getAttribute('data-code')))).toEqual(['FAS', 'FOB', 'CFR', 'CIF']);
  await page.getByTestId('inc-filter').selectOption('all');
  const exw = page.locator('[data-testid=incoterm][data-code=EXW]');
  expect(await exw.locator('[data-who]').evaluateAll((e) => e.map((x) => x.getAttribute('data-who')))).toEqual(['buyer', 'buyer', 'buyer', 'buyer']);
  const ddp = page.locator('[data-testid=incoterm][data-code=DDP]');
  expect((await ddp.locator('[data-who]').evaluateAll((e) => e.map((x) => x.getAttribute('data-who')))).filter((w) => w === 'seller').length).toBe(3);   // export, main carriage and import clearance
  if (l === 'ar') await expect(page.locator('[data-testid=incoterm][data-code=FOB]')).toContainText('التسليم على ظهر السفينة');
  await expect(page.getByTestId('intro')).toContainText(l === 'ar' ? 'ليس نص قواعد غرفة التجارة الدولية' : 'not the text of the ICC rules');
  await page.emulateMedia({ media: 'print' });                            // the print view keeps the table and drops the controls
  await expect(page.getByTestId('incoterms')).toBeVisible();
  await expect(page.getByTestId('print')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.screenshot({ path: `e2e/.results/incoterms-${l}.png`, fullPage: true });
});

test('demurrage and detention: your own rates, days counted, tiers priced, mistakes explained', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/tools/demurrage'); await expectDirection(page, l);
  await page.getByTestId('dnd-start').fill('2026-11-01'); await page.getByTestId('dnd-end').fill('2026-10-01');
  await page.getByTestId('tier-rate-0').fill('50'); await page.getByTestId('tier-rate-1').fill('100');
  await page.getByTestId('dnd-calc').click();
  await expect(page.getByTestId('dnd-error')).toContainText(l === 'ar' ? 'تاريخ النهاية قبل تاريخ البداية' : 'before the start date');
  await page.getByTestId('dnd-end').fill('2026-11-10'); await page.getByTestId('dnd-containers').fill('2');
  await page.getByTestId('dnd-calc').click();
  await expect(page.getByTestId('dnd-used')).toHaveText('10');
  await expect(page.getByTestId('dnd-chargeable')).toHaveText('7');
  await expect(page.getByTestId('dnd-per')).toHaveText('USD 550.00');
  await expect(page.getByTestId('dnd-total')).toHaveText('USD 1,100.00');
  await page.screenshot({ path: `e2e/.results/demurrage-${l}.png`, fullPage: true });
});

test('ROI: your numbers give the result, the address carries them, and the link opens with the same numbers', async ({ page, context }, info) => {
  const l = lang(info);
  await page.goto('/tools/roi'); await expectDirection(page, l);
  await expect(page.getByTestId('roi-example')).toBeVisible();            // the example numbers say they are examples
  await page.getByTestId('roi-requestsPerMonth').fill('600'); await page.getByTestId('roi-minutesSavedPerRequest').fill('5'); await page.getByTestId('roi-hourlyCost').fill('20');
  await page.getByTestId('roi-errorsPerMonth').fill('2'); await page.getByTestId('roi-costPerError').fill('500'); await page.getByTestId('roi-errorsAvoidedPct').fill('50'); await page.getByTestId('roi-monthlyCost').fill('400');
  await expect(page.getByTestId('roi-hours')).toHaveText('50');
  await expect(page.getByTestId('roi-pct')).toHaveText('275%');
  await expect(page.getByTestId('roi-payback')).toContainText('0.36');
  const url = page.url();
  expect(url).toContain('r=600');
  const fresh = await context.newPage();
  await fresh.goto(url);
  await expect(fresh.getByTestId('roi-requestsPerMonth')).toHaveValue('600');
  await expect(fresh.getByTestId('roi-pct')).toHaveText('275%');
  await fresh.close();
  await page.screenshot({ path: `e2e/.results/roi-${l}.png`, fullPage: true });
});

test('consignment note: missing details are named, then the note is made, printable, with nothing sent anywhere', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/tools/consignment-note'); await expectDirection(page, l);
  await page.getByTestId('cn-make').click();
  await expect(page.getByTestId('cn-problems')).toBeVisible();
  await page.getByTestId('cn-consignorName').fill(l === 'ar' ? 'شركة نوفا للتجارة Nova Gear' : 'Nova Gear Trading');
  await page.getByTestId('cn-consigneeName').fill('Qatar Sample Imports WLL');
  await page.getByTestId('cn-takingOverPlace').fill('Dammam'); await page.getByTestId('cn-deliveryPlace').fill('Doha');
  await page.getByTestId('cn-goods').fill('Auto parts, 50 cartons');
  await page.getByTestId('cn-grossWeightKg').fill('six hundred');
  await page.getByTestId('cn-make').click();
  await expect(page.getByTestId('cn-problems')).toContainText(l === 'ar' ? 'يجب أن يكون رقماً' : 'must be a number');
  await page.getByTestId('cn-grossWeightKg').fill('600');
  await page.getByTestId('cn-make').click();
  await expect(page.getByTestId('cn-note')).toContainText('Nova Gear');
  await expect(page.getByTestId('cn-note')).toContainText('Qatar Sample Imports WLL');
  await expect(page.getByTestId('cn-note')).toContainText(l === 'ar' ? 'نموذج' : 'TEMPLATE');
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('cn-note')).toBeVisible();
  await expect(page.getByTestId('cn-make')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.screenshot({ path: `e2e/.results/consignment-${l}.png`, fullPage: true });
});
