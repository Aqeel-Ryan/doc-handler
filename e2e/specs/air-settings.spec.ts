import { expect, test } from '@playwright/test';
import { api, expectDirection, type Lang } from '../support';

// The air settings screen (rounding step, break comparison, volumetric divisor), English and Arabic. It puts the defaults back at the end: other journeys build air quotes on them.
test('air freight settings: read, change, refuse a bad value, persist, and put the defaults back', async ({ page }, info) => {
  const l = info.project.name as Lang;
  const read = async () => (await api(page, 'GET', '/rates/settings')).body as { volumetric_divisor: number; air_round_up_kg: number; air_compare_next_break: boolean };
  await page.goto('/settings/air');
  await expectDirection(page, l);
  if (l === 'ar') await expect(page.locator('h1')).toHaveText(/[؀-ۿ]/); else await expect(page.locator('h1')).toHaveText('Air freight settings');
  // the defaults a company that never set anything sees
  await expect(page.locator('input[name=divisor]')).toHaveValue('6000');
  await expect(page.locator('input[name=round]')).toHaveValue('0.5');
  await expect(page.locator('input[name=compare]')).toBeChecked();
  await page.screenshot({ path: `e2e/.results/air-settings-${l}.png`, fullPage: true });

  // a bad value is refused and says so, and nothing is saved
  await page.locator('input[name=divisor]').fill('10');
  await page.getByTestId('save-air-settings').click();
  await expect(page.getByTestId('air-settings-error')).toBeVisible();
  expect((await read()).volumetric_divisor).toBe(6000);

  // a good change is saved, shown again after a reload, and the quote code reads it
  await page.locator('input[name=divisor]').fill('5000');
  await page.locator('input[name=round]').fill('1');
  await page.locator('input[name=compare]').uncheck();
  await page.getByTestId('save-air-settings').click();
  await expect(page.getByTestId('air-settings-message')).toBeVisible();
  expect(await read()).toEqual({ rate_expiry_warn_days: expect.anything(), volumetric_divisor: 5000, air_round_up_kg: 1, air_compare_next_break: false });
  await page.reload();
  await expect(page.locator('input[name=divisor]')).toHaveValue('5000');
  await expect(page.locator('input[name=round]')).toHaveValue('1');
  await expect(page.locator('input[name=compare]')).not.toBeChecked();

  // the defaults back
  await page.locator('input[name=divisor]').fill('6000');
  await page.locator('input[name=round]').fill('0.5');
  await page.locator('input[name=compare]').check();
  await page.getByTestId('save-air-settings').click();
  await expect(page.getByTestId('air-settings-message')).toBeVisible();
  expect(await read()).toMatchObject({ volumetric_divisor: 6000, air_round_up_kg: 0.5, air_compare_next_break: true });
});
