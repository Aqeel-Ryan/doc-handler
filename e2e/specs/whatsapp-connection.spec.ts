import { asPerson, expect, test } from './roles';
import { LINES, meta, TEMPLATE_WORDS } from './whatsapp-support';
import { submitted } from '../../tools/dev/meta-standin/client.ts';

// Round 4.5, the Admin's WhatsApp CONNECTION SCREEN (/system/whatsapp; decision 67; WHATSAPP-RECONCILE 4.5 item 3). The Admin enters the customer line's ids and secrets (never shown back, only "set"),
// reads the webhook address to give Meta, presses "Sync with Meta" (here the Meta stand-in: its templates with status, category and quality), switches the line on, and sees a template Meta
// re-classified HELD until it is released here. Only the Admin has the page. The line is switched off again at the end.
test.use({ who: 'admin' });
const L = LINES.customer;

test('the Admin connects the customer line, syncs with Meta, switches it on, and releases a template Meta re-classified', async ({ page }) => {
  await page.goto('/system/whatsapp');
  const card = page.getByTestId('wa-line-customer');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('wa-line-staff')).toBeVisible();
  const form = card.getByTestId('wa-line-form');
  if (await card.getByTestId('wa-webhook-url').count() === 0) {
    await form.locator('input[name="phoneNumberId"]').fill(L.phoneNumberId);
    await form.locator('input[name="wabaId"]').fill(L.wabaId);
    await form.getByTestId('wa-verifyToken').fill(L.verifyToken);
  }
  // the secrets go in; the page never shows them back, only "set"
  await form.getByTestId('wa-accessToken').fill(L.accessToken);
  await form.getByTestId('wa-appSecret').fill(L.appSecret);
  await form.locator('button[type="submit"]').click();
  await expect(card.locator('.status-line.ok')).toBeVisible();
  for (const k of ['wa-accessToken', 'wa-appSecret', 'wa-verifyToken']) {
    await expect(form.getByTestId(k)).toHaveAttribute('data-set', 'true');
    await expect(form.getByTestId(k)).toHaveValue('');
  }
  expect(await page.content()).not.toContain(L.accessToken);
  expect(await page.content()).not.toContain(L.appSecret);
  // the address to give Meta; Meta (the stand-in) is given it and its handshake passes
  const url = await card.getByTestId('wa-webhook-url').inputValue();
  expect(url).toMatch(/\/webhooks\/whatsapp\/[A-Za-z0-9_-]{43}$/);
  expect((await meta.line({ phoneNumberId: L.phoneNumberId, wabaId: L.wabaId, token: L.accessToken, appSecret: L.appSecret, webhookUrl: url, verifyToken: L.verifyToken, displayPhone: '+974 4444 0001', verifiedName: 'Gulf Example Freight' })).handshake).toBe('ok');
  await meta.templates(submitted(L.wabaId, TEMPLATE_WORDS.customer, { notify: false }));
  // Sync with Meta: the templates with their status, category and quality; the number
  await card.getByTestId('wa-sync').click();
  await expect(card.locator('.status-line.ok')).toBeVisible();
  await expect(card.getByTestId('wa-line-status')).toHaveAttribute('data-status', 'connected');
  const rows = card.getByTestId('wa-template');
  await expect(rows).toHaveCount(3);
  for (const name of ['spot_quotation_attached', 'spot_need_details', 'spot_quotation_follow_up']) await expect(card.locator(`[data-testid="wa-template"][data-name="${name}"]`)).toHaveAttribute('data-sendable', 'true');
  await expect(card.getByTestId('wa-number')).toContainText('0001');
  // the line on
  const on = card.getByTestId('wa-line-enabled');
  if (!(await on.isChecked())) await on.click({ force: true });
  await expect(on).toBeChecked();
  // Meta re-classifies the follow-up as Marketing (a signed webhook to MARSA): it is held, not sent, until the Admin releases it
  await meta.templates({ wabaId: L.wabaId, name: 'spot_quotation_follow_up', category: 'MARKETING' });
  await page.reload();
  const follow = page.getByTestId('wa-line-customer').locator('[data-testid="wa-template"][data-name="spot_quotation_follow_up"]');
  await expect(follow).toHaveAttribute('data-sendable', 'false');
  await expect(follow.getByTestId('wa-held')).toBeVisible();
  await meta.templates({ wabaId: L.wabaId, name: 'spot_quotation_follow_up', category: 'UTILITY' });
  await follow.getByTestId('wa-release').click();
  await expect(follow).toHaveAttribute('data-sendable', 'true');
  await expect(follow.getByTestId('wa-held')).toHaveCount(0);
  // switched off again, so no other spec sees the line on
  await page.getByTestId('wa-line-customer').getByTestId('wa-line-enabled').click({ force: true });
  await expect(page.getByTestId('wa-line-customer').getByTestId('wa-line-enabled')).not.toBeChecked();
});

test('only the Admin has the WhatsApp connection page', async ({ browser }, info) => {
  for (const who of ['sara', 'owner'] as const) {
    const { ctx, page } = await asPerson(browser, who, info);
    try {
      const r = await page.goto('/system/whatsapp');
      expect(r?.status()).toBe(404);
    } finally { await ctx.close(); }
  }
});
