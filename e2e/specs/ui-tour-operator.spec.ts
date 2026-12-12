import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { createOperatorPool, upsertOperator, fromBase32, hotp, totpStep } from '@spot/access';

// UI TOUR of the operator console (owner, 13 Dec 2026): sign in with the second step, add a company and a sample company, screenshot every page. Needs OPERATOR_DATABASE_URL pointing at the e2e database
// (postgres://spot_operator:...@127.0.0.1:5442/<E2E_DB>) in the environment of the run. UI_TOUR=1 OPERATOR_DATABASE_URL=... pnpm test:browser -- ui-tour-operator.spec.ts --project=en
test.skip(!process.env.UI_TOUR || !process.env.OPERATOR_DATABASE_URL, 'run on request');
const OUT = 'e2e/.results/tour';

test('operator console tour', async ({ page }) => {
  test.setTimeout(120_000);
  fs.mkdirSync(OUT, { recursive: true });
  const db = createOperatorPool();
  await upsertOperator(db, 'operator@e2e.test', 'operator-password-12', { reset: true });
  await db.end();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto('/operator/sign-in');
  await page.screenshot({ path: `${OUT}/operator--sign-in.png` });
  await page.locator('input[name="email"]').fill('operator@e2e.test');
  await page.locator('input[name="password"]').fill('operator-password-12');
  await page.getByRole('button', { name: /continue/i }).click();
  const secret = (await page.getByTestId('operator-mfa-secret').innerText()).trim();
  await page.screenshot({ path: `${OUT}/operator--setup.png` });
  await page.locator('input[name="code"]').fill(hotp(fromBase32(secret), totpStep(new Date())));
  await page.getByRole('button', { name: /turn on and sign in/i }).click();
  await expect(page).toHaveURL(/\/operator$/);
  await page.screenshot({ path: `${OUT}/operator--list-empty.png` });
  for (const [path, who, email] of [['/operator/companies/new', 'Ocean Freight Co', 'admin@ocean.example'], ['/operator/companies/sample', 'Sample for a prospect', 'prospect@prospect.example']] as const) {
    await page.goto(path);
    await page.screenshot({ path: `${OUT}/operator--${path.split('/').pop()}.png` });
    await page.locator('input[name="name"]').fill(who);
    await page.locator('input[name="adminEmail"]').fill(email);
    await page.getByTestId('operator-add-submit').click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/operator--added-${path.split('/').pop()}.png` });
  }
  await page.goto('/operator');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/operator--list.png` });
  await page.goto('/operator/history');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/operator--history.png` });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/operator');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.screenshot({ path: `${OUT}/operator--list-phone.png` });
  fs.writeFileSync(`${OUT}/report-operator.json`, JSON.stringify({ errors, sidewaysAtPhone: wide }));
});
