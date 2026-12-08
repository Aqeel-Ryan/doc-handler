import pg from 'pg';
import { asPerson, expect, test } from './roles';
import { connectLine, LINES, lineOff, meta } from './whatsapp-support';

// Round 4.4, the WhatsApp STAFF LINE (decision 67): a coordinator links their OWN number from the account page with a one-time code, sent from the phone to the staff number; the page then shows the link
// and the updates to switch on; Unlink removes it. The Owner's "Prices on WhatsApp" switch on the policy page (off by default). A plain Owner and the Admin have no WhatsApp section on their account page.
// Round 4.5: Meta is the META STAND-IN (e2e/run.ts): the Admin connects the staff line through the connection screen's routes; the phone's message is posted by the stand-in as Meta's SIGNED webhook, and
// MARSA's answer ("Linked ...") goes through the real Graph door to the stand-in's outbox. The staff line is switched off again at the end, so no other spec sees it.
const PID = LINES.staff.phoneNumberId;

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
/** A message from the person's own phone to the staff number, as Meta delivers it (signed by the stand-in). */
async function fromPhone(from: string, body: string) {
  const r = await meta.inbound({ phoneNumberId: PID, from, profileName: 'Staff Phone', text: body });
  expect(r.webhook.status, r.webhook.body).toBe(200);
}

test.beforeAll(async ({ browser }, info) => {
  await withDb(async (c) => { await c.query(`DELETE FROM whatsapp_identity`); await c.query(`DELETE FROM whatsapp_alert_pref`); await c.query(`UPDATE company_setting SET whatsapp_prices_enabled = false`); });
  await connectLine(browser, info, 'staff');
});
test.afterAll(async ({ browser }, info) => {
  await withDb(async (c) => { await c.query(`DELETE FROM whatsapp_identity`); await c.query(`DELETE FROM whatsapp_alert_pref`); await c.query(`UPDATE company_setting SET whatsapp_prices_enabled = false`); });
  await lineOff(browser, info, 'staff');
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
  // MARSA's answer went back through the Graph door to the stand-in (the window is open: the person just wrote)
  await expect.poll(async () => (await meta.outbox({ phoneNumberId: PID, to: phone })).at(-1)?.text ?? null).toMatch(/^Linked to MARSA Spot as /);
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
