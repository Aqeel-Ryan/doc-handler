import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { apiGet, apiSend, langOf } from './intake-support';
import type { Inbound } from '../../tools/dev/meta-standin/client.ts';
import { connectLine, LINES, lineOff, meta } from './whatsapp-support';

// Round 4.3, the WhatsApp CUSTOMER LINE in the inbox (decisions 27, 30, 33, 67 to 69): a chat in the same list as the mail; an RFQ chat with its tag and the right pane; the reply box with the 24-hour window;
// the quotation shown exactly as it goes on WhatsApp (the PDF, the words, "Accept" and "Ask a question") and sent through the one Send route. Round 4.5: Meta is the META STAND-IN (e2e/run.ts): the Admin
// connects the line through the connection screen's routes, the stand-in posts the customer's messages and taps to the API as SIGNED webhooks, MARSA's sends go through the real Graph door to it
// (the PDF uploaded, then the message), and the spec reads what was sent from its outbox; the worker sorts the chats (every 2 s) and downloads files from it. The line is switched off again at the end.
const PID = LINES.customer.phoneNumberId;
const num = (l: string, n: number) => `9745${l === 'ar' ? '2' : '1'}00${String(n).padStart(5, '0')}`;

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
/** A customer's message, as Meta delivers it (the stand-in signs it with the line's app secret and posts it to the API). */
async function inbound(from: string, m: Omit<Inbound, 'phoneNumberId' | 'from'>) {
  const r = await meta.inbound({ phoneNumberId: PID, from, ...m });
  expect(r.webhook.status, r.webhook.body).toBe(200);
  return r.wamid;
}
const sortedAs = (wamid: string) => withDb(async (c) => (await c.query(`SELECT sorted, rfq_id FROM wa_message WHERE wamid = $1`, [wamid])).rows[0] as { sorted: string | null; rfq_id: string | null } | undefined);
async function waitSorted(wamid: string): Promise<{ sorted: string | null; rfq_id: string | null }> {
  await expect.poll(async () => (await sortedAs(wamid))?.sorted ?? null, { timeout: 30_000 }).not.toBeNull();
  return (await sortedAs(wamid))!;
}
/** What MARSA sent to Meta (the stand-in's outbox). */
const outbox = (to: string) => meta.outbox({ phoneNumberId: PID, to });
const chatRow = (page: Page, text: string) => page.getByTestId('chat-row').filter({ hasText: text });

test.beforeAll(async ({ browser }, info) => {
  await connectLine(browser, info, 'customer');
  await withDb(async (c) => { await c.query(`UPDATE company_setting SET whatsapp_quiet_minutes = 0`); });
});
test.afterAll(async ({ browser }, info) => {
  await lineOff(browser, info, 'customer');
  await withDb(async (c) => { await c.query(`UPDATE company_setting SET whatsapp_quiet_minutes = 2`); });
});

test('an ordinary chat is in the same list as the mail, shown as it is (no tag, no pane); a person writes the reply inside the 24-hour window', async ({ page }, info) => {
  const l = langOf(info);
  const from = num(l, 1);
  const wamid = await inbound(from, { text: `Hello, are you open on Friday? (${l})`, profileName: `Plain Person ${l}` });
  expect((await waitSorted(wamid)).sorted).toBe('ordinary');
  await page.goto('/inbox');
  const row = chatRow(page, `Plain Person ${l}`);
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-kind', 'chat');
  await expect(row.getByTestId('row-tag')).toHaveCount(0);
  await expect(row.getByTestId('rfq-chip')).toHaveCount(0);
  await expect(page.getByTestId('mail-list').getByTestId('mail-row').first()).toBeVisible();   // the mail is in the same list
  await row.click();
  const chat = page.getByTestId('wa-chat');
  await expect(chat.getByTestId('wa-text')).toContainText('are you open on Friday?');
  await expect(page.getByTestId('rfq-panel')).toHaveCount(0);   // decision 13: no panel, no card
  await expect(chat.getByTestId('wa-reply')).toHaveAttribute('data-window', 'open');
  await expect(chat.getByTestId('wa-window')).toContainText(l === 'ar' ? 'النافذة مفتوحة' : 'Window open for');
  const before = (await outbox(from)).length;
  await chat.getByTestId('wa-reply-text').fill('Yes, until 1 pm.');
  await chat.getByTestId('wa-reply-send').click();
  await expect(chat.getByTestId('wa-message').filter({ hasText: 'Yes, until 1 pm.' })).toHaveAttribute('data-direction', 'out');
  const sent = await outbox(from);
  expect(sent.length).toBe(before + 1);
  expect(sent.at(-1)).toMatchObject({ type: 'text', to: from, text: 'Yes, until 1 pm.', failed: null });
  // outside the window: no free text, the reason is shown
  await withDb(async (c) => { await c.query(`UPDATE wa_party SET last_inbound_at = now() - interval '30 hours' WHERE id = (SELECT party_id FROM wa_message WHERE wamid = $1)`, [wamid]); });
  await page.reload();
  await chatRow(page, `Plain Person ${l}`).click();
  await expect(page.getByTestId('wa-reply')).toHaveAttribute('data-window', 'closed');
  await expect(page.getByTestId('wa-reply-text')).toHaveCount(0);
  await expect(page.getByTestId('wa-window')).toContainText(l === 'ar' ? 'النافذة مغلقة' : 'Window closed');
});

test('an RFQ chat carries its tag and opens the right pane; its quotation is shown exactly as it goes on WhatsApp and is sent through the one Send route', async ({ page }, info) => {
  const l = langOf(info);
  const from = num(l, 2);
  const wamid = await inbound(from, { text: 'Please quote 2 x 40HC from Shanghai to Hamad, ready 20 December', profileName: `Rfq Person ${l}` });
  const s = await waitSorted(wamid);
  expect(s.sorted).toBe('rfq');
  const rfqId = s.rfq_id!;
  const ref = await withDb(async (c) => (await c.query(`SELECT reference FROM rfq WHERE id = $1`, [rfqId])).rows[0].reference as string);
  // Sara takes it, picks a customer and the price is chosen (as a person would on the steps)
  await apiSend(page, 'POST', `/rfqs/${rfqId}/claim`);
  const cust = await apiSend<{ id: string }>(page, 'POST', '/customers', { name: `WhatsApp Buyer ${l} ${Date.now().toString(36)}`, contacts: [{ name: 'Rana' }] });
  const contact = await withDb(async (c) => {
    await c.query(`UPDATE customer SET name_confirmed = true WHERE id = $1`, [cust.id]);
    const k = (await c.query(`SELECT id FROM customer_contact WHERE customer_id = $1`, [cust.id])).rows[0].id as string;
    const o = (await c.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['P'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [rfqId])).rows[0].id;
    await c.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [rfqId, o]);
    return k;
  });
  await apiSend(page, 'POST', `/rfqs/${rfqId}/customer`, { customerId: cust.id, contactId: contact });
  await apiSend(page, 'POST', `/rfqs/${rfqId}/quotation`, { validUntil: '2099-12-31', marginPct: 15, language: 'en', showRouting: false });
  await withDb(async (c) => { await c.query(`UPDATE wa_party SET last_inbound_at = now() WHERE id = (SELECT party_id FROM wa_message WHERE wamid = $1)`, [wamid]); });

  await page.goto('/inbox');
  const row = page.locator(`[data-testid="chat-row"][data-rfq="${ref}"]`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('rfq-chip')).toContainText(ref);
  await expect(row.getByTestId('row-tag')).toBeVisible();   // decision 61: the tag, from the same work state as RFQ mail
  await row.click();
  await expect(page.getByTestId('wa-chat')).toHaveAttribute('data-rfq', ref);
  await expect(page.getByTestId('rfq-panel')).toBeVisible();   // the right pane, like RFQ mail

  // the quotation step of the pane: the WhatsApp preview, exactly as it will be sent
  await page.goto(`/inbox?rfq=${rfqId}&step=send_quotation`);
  const draft = page.locator('[data-testid="quotation-draft"][data-channel="whatsapp"]');
  await expect(draft).toBeVisible();
  await expect(draft.getByTestId('wa-preview-document')).toContainText('.pdf');
  await expect(draft.getByTestId('wa-preview-body')).toHaveValue(new RegExp(`Quotation ${ref} from .* is attached\\.`));
  await expect(draft.getByTestId('wa-preview-button')).toHaveText(['Accept', 'Ask a question']);
  const before = (await outbox(from)).length;
  await draft.getByTestId('draft-send').click();
  await expect.poll(async () => (await outbox(from)).length, { timeout: 15_000 }).toBe(before + 1);
  // what reached Meta: the interactive message, its header the PDF uploaded first, and the two reply buttons
  const sent = (await outbox(from)).at(-1)!;
  expect(sent.type).toBe('interactive');
  expect(sent.to).toBe(from);
  expect(sent.failed).toBeNull();
  expect(sent.document?.filename).toMatch(/\.pdf$/);
  expect(sent.buttons.map((b) => b.title)).toEqual(['Accept', 'Ask a question']);
  expect(sent.buttons[0]!.id).toMatch(/^quote:[0-9a-f-]{36}:1:[0-9a-f]{12}:accept$/);
  const q = await apiGet<{ quotation: { status: string } }>(page, `/rfqs/${rfqId}/quotation`);
  expect(q.quotation.status).toBe('sent');
  // the customer taps Accept on their phone: back through the stand-in as Meta's tap, a plain yes that waits for the person (ask-once choice 3 not answered)
  await inbound(from, { type: 'interactive', buttonId: sent.buttons[0]!.id, title: 'Accept', context: sent.wamid });
  await expect.poll(async () => withDb(async (c) => (await c.query(`SELECT source FROM customer_answer WHERE rfq_id = $1 AND intent = 'accept' AND plain_yes`, [rfqId])).rows[0]?.source ?? null), { timeout: 30_000 }).toBe('whatsapp_button');
});

test('a photo and a voice note are kept (scanned, sealed) and shown in the chat: the photo as a picture, the voice note as a player; "Read" on the photo runs only on the press', async ({ page }, info) => {
  const l = langOf(info);
  const from = num(l, 3);
  const photo1 = await inbound(from, { type: 'image', file: 'photo', caption: `Our cargo (${l})`, profileName: `Photo Person ${l}` });
  const voice1 = await inbound(from, { type: 'voice', file: 'voice', profileName: `Photo Person ${l}` });
  // the worker downloads each file once from the stand-in (the lookup, then the short-lived address on an allowed host), scans it and keeps it sealed
  const stored = () => withDb(async (c) => (await c.query(`SELECT count(*)::int AS n FROM wa_media w JOIN wa_message m ON m.id = w.message_id WHERE m.wamid = ANY($1) AND w.status = 'stored'`, [[photo1, voice1]])).rows[0].n as number);
  await expect.poll(stored, { timeout: 30_000 }).toBe(2);
  await page.goto('/inbox');
  await chatRow(page, `Photo Person ${l}`).click();
  const chat = page.getByTestId('wa-chat');
  const photo = chat.getByTestId('wa-photo');
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await expect(chat.getByTestId('wa-voice')).toHaveCount(1);
  await expect(chat.locator('[data-testid="wa-media"][data-kind="audio"]').getByTestId('wa-read')).toHaveCount(0);   // a voice note is never read
  await expect(chat.getByTestId('wa-read-result')).toHaveCount(0);   // nothing was read by itself
  await chat.locator('[data-testid="wa-media"][data-kind="image"]').getByTestId('wa-read').click();
  const result = chat.getByTestId('wa-read-result');
  await expect(result).toHaveAttribute('data-status', 'read');
  await expect(result).toContainText('Shanghai');
});
