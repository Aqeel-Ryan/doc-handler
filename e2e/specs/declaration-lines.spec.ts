import { expect, test } from '@playwright/test';
import { expectDirection, state, type Lang } from '../support';

/** The customs step of a job: its country (unknown here, so no rules), goods lines and the customs value, in English and Arabic. */
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('customs step: no known port says no rules; goods lines are saved; the customs value names what is missing', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/jobs/${s.sx[l].job}`);
  await expectDirection(page, l);
  await expect(page.getByTestId('no-rules')).toBeVisible();
  await page.getByTestId('add-line').click();
  await page.getByTestId('line-desc-0').fill(l === 'en' ? 'Brake pads' : 'فحمات فرامل');
  await page.getByTestId('line-hs-0').fill('8708.30.00.0000');
  await page.getByTestId('line-value-0').fill('1000');
  await page.getByTestId('save-lines').click();
  await expect(page.getByTestId('line-row')).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId('line-hs-0')).toHaveValue('870830000000');
  await page.getByTestId('val-incoterm').fill('FOB');
  await page.getByTestId('val-currency').fill('USD');
  await page.getByTestId('save-valuation').click();
  await page.reload();
  await expect(page.getByTestId('value-problems')).toBeVisible();
  await expect(page.getByTestId('cif')).toHaveText('—');
  await page.screenshot({ path: `e2e/.results/declaration-lines-${l}.png`, fullPage: true });
});
