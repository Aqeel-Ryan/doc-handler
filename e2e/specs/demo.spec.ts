import { expect, test } from '@playwright/test';
import { expectDirection, signIn, type Lang } from '../support';

/** The demo company: a banner says it is fictional, the scenarios run through the real pipeline, and the links open what was made (English and Arabic). */
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });
const lang = (info: { project: { name: string } }) => info.project.name as Lang;

test('the demo company says it is fictional, lists the scenarios in the right language, and plays one through the real pipeline', async ({ page }, info) => {
  const l = lang(info);
  await signIn(page, 'demo', l);
  await page.goto('/demo'); await expectDirection(page, l);
  await expect(page.getByTestId('demo-banner')).toContainText(l === 'ar' ? 'وهمي' : 'fictional');
  await expect(page.getByTestId('scenario')).toHaveCount(10);
  await page.getByTestId('play-gcc-road-ftl').click();
  const result = page.getByTestId('result-gcc-road-ftl');
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result.locator('li[data-ok=true]')).toHaveCount(2);
  await expect(result).toContainText('CMR-101_cmr.pdf');
  await page.getByTestId('play-rfq').click();
  await expect(page.getByTestId('result-rfq')).toContainText(/rate request|Put in front of a person|Handled as/, { timeout: 60_000 });
  await result.getByRole('link').first().click();                       // the shipment the scenario opened
  await page.waitForURL(/\/shipments\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/demo-${l}.png`, fullPage: true });
});

test('an ordinary company has no banner and no scenarios', async ({ page }, info) => {
  const l = lang(info);
  await signIn(page, 'owner', l);
  await page.goto('/demo'); await expectDirection(page, l);
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expect(page.getByTestId('scenario')).toHaveCount(0);
});
