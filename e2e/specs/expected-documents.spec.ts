import { expect, test } from '@playwright/test';
import { api, expectDirection, type Lang } from '../support';

/** Expected documents: the VGM example is there and switched off; the Owner switches it on and adds a rule of their own (English and Arabic). */
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('the VGM example ships disabled; the Owner enables it and adds a rule', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/expected-documents'); await expectDirection(page, l);
  const example = page.locator('[data-testid=rule]', { hasText: 'VGM' }).first();
  await expect(example).toBeVisible();
  if (l === 'en') await expect(example).toHaveAttribute('data-enabled', 'false');      // the Arabic run starts after the English run switched it on
  await example.locator('input[type=checkbox]').click();                               // en: switch on; ar: switch it back off
  await expect(example).toHaveAttribute('data-enabled', l === 'en' ? 'true' : 'false');
  await page.getByTestId('rule-name').fill(`Packing list by ETD ${l}`);
  await page.locator('select[name=rule-doc]').selectOption('packing_list');
  await page.locator('input[name=rule-anchor]').fill('etd');
  await page.locator('input[name=rule-hours]').fill('48');
  await page.getByTestId('rule-save').click();
  await expect(page.locator('[data-testid=rule]', { hasText: `Packing list by ETD ${l}` })).toHaveAttribute('data-enabled', 'false');
  const bad = await api(page, 'POST', '/doc-deadlines', { name: 'x', doc_type: 'cmr', anchor_kind: 'whenever', hours_before: 1 });
  expect(bad.status).toBe(400);
  await page.screenshot({ path: `e2e/.results/expected-documents-${l}.png`, fullPage: true });
});
