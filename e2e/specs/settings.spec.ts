import { asPersonApi, expect, test } from './roles';

// The old Settings page is split: the Owner keeps the company's policy (/policy), the Admin the system set-up (/system/*), a coordinator the place aliases (/settings).
test.describe('the Owner: policy', () => {
  test.use({ who: 'owner' });

  test('saves a policy value and it is kept; there is no visibility choice anywhere (nobody sees all RFQs)', async ({ page }) => {
    await page.goto('/policy');
    await expect(page.locator('select[name="rfqVisibility"]')).toHaveCount(0);
    const input = page.locator('input[name="quoteValidDays"]');
    const before = await input.inputValue();
    const next = before === '14' ? '15' : '14';
    await input.fill(next);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
    await page.reload();
    await expect(page.locator('input[name="quoteValidDays"]')).toHaveValue(next);
    await page.locator('input[name="quoteValidDays"]').fill(before);
    await page.locator('form button[type="submit"]').first().click();
    await expect(page.locator('.status-line.ok').first()).toBeVisible();
  });

  test('has no domains, mailboxes or security fields (those are the Admin\'s)', async ({ page }) => {
    await page.goto('/policy');
    await expect(page.locator('input[name="domain"]')).toHaveCount(0);
    await expect(page.locator('input[name="mfaRequired"]')).toHaveCount(0);
    await expect(page.locator('input[name="sendHourlyCap"]')).toHaveCount(0);
    await expect(page.locator('input[name="managersEnabled"]')).toHaveCount(0);
  });

  test('the API refuses a system field from the Owner and a policy field from the Admin', async ({ page, browser }, info) => {
    const own = await page.request.fetch('/api/proxy/settings/policy', { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-csrf-token': ((await (await page.request.get('/api/proxy/me')).json()) as { csrf: string }).csrf }, data: JSON.stringify({ sendHourlyCap: 10 }) });
    expect(own.status()).toBe(400);
    await expect(asPersonApi(browser, 'admin', info, 'PATCH', '/settings/policy', { quoteValidDays: 20 })).rejects.toThrow(/403/);
  });
});

test.describe('the Admin: domains', () => {
  test.use({ who: 'admin' });

  test('adds a company domain, and a public webmail domain is refused', async ({ page }) => {
    await page.goto('/system/domains');
    const domain = `e2e-${Date.now()}.example.com`;
    await page.locator('input[name="domain"]').fill(domain);
    await page.locator('input[name="domain"]').press('Enter');
    await expect(page.getByTestId('domains')).toContainText(domain);
    await page.locator('input[name="domain"]').fill('gmail.com');
    await page.locator('input[name="domain"]').press('Enter');
    await expect(page.locator('.status-line.bad')).toBeVisible();
    await expect(page.getByTestId('domains')).not.toContainText('gmail.com');
  });
});
