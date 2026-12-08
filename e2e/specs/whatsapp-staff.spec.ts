import { createHash, createHmac } from 'node:crypto';
import pg from 'pg';
import { asPerson, expect, test } from './roles';

// Round 4.4, the WhatsApp STAFF LINE (decision 67): a coordinator links their OWN number from the account page with a one-time code, sent from the phone to the staff number (here: a signed webhook to the
// API, as Meta would send it); the page then shows the link and the updates to switch on; Unlink removes it. The Owner's "Prices on WhatsApp" switch on the policy page (off by default). A plain Owner and the
// Admin have no WhatsApp section on their account page. Meta is the browser stack's fake (E2E_FAKE_WHATSAPP=1). The staff line is switched off again at the end, so no other spec sees it.
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
const SECRET = process.env.WA_APP_SECRET ?? 'e2e-wa-app-secret';
const KEY = 'e2e-wa-staff-key-0123456789abcdef';
const PID = '5550002';
const keyHash = (k: string) => createHash('sha256').update(`marsa:wa-key:${k}`).digest('hex');

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    for (const t of (await c.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string)) {
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
      if ((await c.query(`SELECT 1 FROM app_user WHERE email = 'sara@e2e.test'`)).rowCount) break;
    }
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } finally { await c.end(); }
}
let seq = 0;
async function fromPhone(from: string, body: string) {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '97444449999', phone_number_id: PID }, contacts: [{ wa_id: from, profile: { name: 'Staff Phone' } }], messages: [{ from, id: `wamid.e2e.staff.${Date.now()}.${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }] } }] }] });
  const r = await fetch(`${API}/webhooks/whatsapp/${KEY}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}` }, body: raw });
  expect(r.status, await r.text()).toBe(200);
}

test.beforeAll(async () => {
  await withDb(async (c) => {
    const line = (await c.query(
      `INSERT INTO whatsapp_connection (tenant_id, purpose, phone_number_id, last_four, status, enabled, created_by) VALUES (app_current_tenant(), 'staff', $1, '0002', 'connected', true, 'system:e2e')
       ON CONFLICT (tenant_id, purpose) DO UPDATE SET enabled = true, phone_number_id = EXCLUDED.phone_number_id, last_four = EXCLUDED.last_four RETURNING id`, [PID])).rows[0].id as string;
    await c.query(`INSERT INTO whatsapp_registry (key_hash, tenant_id, connection_id) VALUES ($1, app_current_tenant(), $2) ON CONFLICT DO NOTHING`, [keyHash(KEY), line]);
    await c.query(`DELETE FROM whatsapp_identity`); await c.query(`DELETE FROM whatsapp_alert_pref`); await c.query(`UPDATE company_setting SET whatsapp_prices_enabled = false`);
  });
});
test.afterAll(async () => {
  await withDb(async (c) => { await c.query(`DELETE FROM whatsapp_identity`); await c.query(`DELETE FROM whatsapp_alert_pref`); await c.query(`UPDATE company_setting SET whatsapp_prices_enabled = false`); await c.query(`UPDATE whatsapp_connection SET enabled = false WHERE purpose = 'staff'`); });
});

test('a coordinator links their own number with a one-time code, switches an update on, and unlinks', async ({ page }, info) => {
  const phone = `9745530${info.project.name === 'ar' ? '2' : '1'}${String(Date.now() % 10_000).padStart(4, '0')}`;
  await page.goto('/account');
  const card = page.getByTestId('staff-line');
  await expect(card).toBeVisible();
  await card.getByTestId('staff-line-link').click();
  const shown = card.getByTestId('staff-line-code');
  await expect(shown).toBeVisible();
  const code = /([A-Z2-9]{4}-[A-Z2-9]{4})/.exec((await shown.textContent()) ?? '')?.[1];
  expect(code, 'the code is shown once').toBeTruthy();
  await fromPhone(phone, `link ${code}`);
  await page.reload();
  await expect(card.getByTestId('staff-line-linked')).toContainText(phone.slice(-4));
  // the updates are off by default; one is switched on and stays on
  const first = card.getByTestId('staff-line-alerts').getByRole('switch').first();
  await expect(first).not.toBeChecked();
  await first.click({ force: true });   // the switch saves, then shows its new state
  await expect(first).toBeChecked();
  await page.reload();
  await expect(card.getByTestId('staff-line-alerts').getByRole('switch').first()).toBeChecked();
  await card.getByTestId('staff-line-unlink').click();
  await expect(card.getByTestId('staff-line-link')).toBeVisible();
});

test('the Owner and the Admin have no WhatsApp section on their account page', async ({ browser }, info) => {
  for (const who of ['owner', 'admin'] as const) {
    const { ctx, page } = await asPerson(browser, who, info);
    try {
      await page.goto('/account');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByTestId('staff-line')).toHaveCount(0);
    } finally { await ctx.close(); }
  }
});

test.describe('the Owner', () => {
  test.use({ who: 'owner' });
  test('switches "Prices on WhatsApp" (off by default) on the policy page; the switch saves at once', async ({ page }) => {
    await page.goto('/policy');
    const box = page.getByTestId('whatsapp-prices');
    const sw = box.getByRole('switch');
    await expect(sw).not.toBeChecked();
    await sw.click({ force: true });
    await expect(sw).toBeChecked();
    await expect(box.getByRole('status')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('whatsapp-prices').getByRole('switch')).toBeChecked();
    await page.getByTestId('whatsapp-prices').getByRole('switch').click({ force: true });
    await expect(page.getByTestId('whatsapp-prices').getByRole('switch')).not.toBeChecked();
    await expect(page.getByTestId('whatsapp-prices').getByRole('status')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('whatsapp-prices').getByRole('switch')).not.toBeChecked();
  });
});
