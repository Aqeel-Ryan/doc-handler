import pg from 'pg';
import { asPerson, asPersonApi, expect, test } from './roles';
import { connectLine, LINES, lineOff, meta } from './whatsapp-support';

// Round 4.4, the WhatsApp STAFF LINE (decision 67): a coordinator links their OWN number from the account page with a one-time code, sent from the phone to the staff number; the page then shows the link;
// round 5.0 (decision 51): the updates are asked once on WhatsApp right after the link, and switched on the account page only while Aqeel is off. Unlink removes it. The Owner's "Prices on WhatsApp" switch on the policy page (off by default). A plain Owner and the Admin have no WhatsApp section on their account page.
// Round 4.5: Meta is the META STAND-IN (e2e/run.ts): the Admin connects the staff line through the connection screen's routes; the phone's message is posted by the stand-in as Meta's SIGNED webhook, and
// MARSA's answer ("Linked ...") goes through the real Graph door to the stand-in's outbox. The staff line is switched off again at the end, so no other spec sees it.
const PID = LINES.staff.phoneNumberId;

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });   // round 5.0: the app role may not delete an answer (user_choice)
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
  await withDb(async (c) => { await c.query(`DELETE FROM whatsapp_identity`); await c.query(`DELETE FROM user_choice WHERE key LIKE 'wa\\_alert\\_%'`); await c.query(`UPDATE company_setting SET whatsapp_prices_enabled = false`); });
  await connectLine(browser, info, 'staff');
});
test.afterAll(async ({ browser }, info) => {
  await withDb(async (c) => { await c.query(`DELETE FROM whatsapp_identity`); await c.query(`DELETE FROM user_choice WHERE key LIKE 'wa\\_alert\\_%'`); await c.query(`UPDATE company_setting SET whatsapp_prices_enabled = false`); });
  await lineOff(browser, info, 'staff');
});

test('a coordinator links their own number with a one-time code, answers the update questions asked once on WhatsApp, switches an update on the account page only while Aqeel is off, and unlinks', async ({ page, browser }, info) => {
  const phone = `9745530${info.project.name === 'ar' ? '2' : '1'}${String(Date.now() % 10_000).padStart(4, '0')}`;
  const setAqeel = (on: boolean) => asPersonApi(browser, 'admin', info, 'PATCH', '/settings/system', { aqeelEnabled: on });
  await withDb((c) => c.query(`DELETE FROM user_choice WHERE key LIKE 'wa\\_alert\\_%'`));   // each language project starts with nothing answered
  await page.goto('/account');
  const card = page.getByTestId('staff-line');
  await expect(card).toBeVisible();
  await card.getByTestId('staff-line-link').click();
  const shown = card.getByTestId('staff-line-code');
  await expect(shown).toBeVisible();
  const code = /([A-Z2-9]{4}-[A-Z2-9]{4})/.exec((await shown.textContent()) ?? '')?.[1];
  expect(code, 'the code is shown once').toBeTruthy();
  await fromPhone(phone, `link ${code}`);
  // MARSA's answer went back through the Graph door to the stand-in (the window is open: the person just wrote), then (round 5.0, decision 51) the first update question, asked once, with quick replies
  await expect.poll(async () => (await meta.outbox({ phoneNumberId: PID, to: phone })).some((m) => /^Linked to MARSA Spot as /.test(m.text ?? ''))).toBe(true);
  await expect.poll(async () => (await meta.outbox({ phoneNumberId: PID, to: phone })).at(-1)?.buttons.map((b) => b.id) ?? []).toEqual(['ask:rfq_new:on', 'ask:rfq_new:off', 'ask:rfq_new:rest']);
  const ask = (await meta.outbox({ phoneNumberId: PID, to: phone })).at(-1)!;
  // "Yes, send it" from the phone: saved; the next question follows
  expect((await meta.inbound({ phoneNumberId: PID, from: phone, type: 'interactive', buttonId: ask.buttons[0]!.id, title: ask.buttons[0]!.title, context: ask.wamid })).webhook.status).toBe(200);
  await expect.poll(async () => (await meta.outbox({ phoneNumberId: PID, to: phone })).at(-1)?.text ?? '').toMatch(/^Do you want a WhatsApp update when an RFQ waits and nobody has claimed it\?/);
  await page.reload();
  await expect(card.getByTestId('staff-line-linked')).toContainText(phone.slice(-4));
  // Aqeel is on: no switch on the page; the updates are changed by asking Aqeel
  await expect(card.getByTestId('staff-line-alerts')).toHaveCount(0);
  await expect(card.getByTestId('staff-line-alerts-ask')).toBeVisible();
  await setAqeel(false);
  try {
    await page.reload();
    const switches = card.getByTestId('staff-line-alerts').getByRole('switch');
    await expect(switches.first()).toBeChecked();   // the answer given on WhatsApp
    await expect(switches.nth(1)).not.toBeChecked();   // not answered yet: off
    await switches.nth(1).click({ force: true });   // the switch saves, then shows its new state
    await expect(switches.nth(1)).toBeChecked();
    await page.reload();
    await expect(card.getByTestId('staff-line-alerts').getByRole('switch').nth(1)).toBeChecked();
  } finally { await setAqeel(true); }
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
