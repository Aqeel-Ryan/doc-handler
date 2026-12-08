import { createHash, createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { apiGet, apiSend, langOf } from './intake-support';
import { ORIGIN } from './support';

// Round 4.3, the WhatsApp CUSTOMER LINE in the inbox (decisions 27, 30, 33, 67 to 69): a chat in the same list as the mail; an RFQ chat with its tag and the right pane; the reply box with the 24-hour window;
// the quotation shown exactly as it goes on WhatsApp (the PDF, the words, "Accept" and "Ask a question") and sent through the one Send route. Meta is the browser stack's fake: the spec signs webhooks with the
// stack's app secret and posts them to the API; the worker sorts them (every 2 s); the fake door keeps what was sent (GET /__e2e/wa-outbox). The line is switched off again at the end, so no other spec sees chats.
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
const SECRET = process.env.WA_APP_SECRET ?? 'e2e-wa-app-secret';
const KEY = 'e2e-wa-line-key-0123456789abcdef';
const PID = '5550001';
const keyHash = (k: string) => createHash('sha256').update(`marsa:wa-key:${k}`).digest('hex');
const num = (l: string, n: number) => `9745${l === 'ar' ? '2' : '1'}00${String(n).padStart(5, '0')}`;
let ts = Math.floor(Date.now() / 1000) - 300;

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
async function webhook(from: string, wamid: string, m: Record<string, unknown>, profile: string) {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '97444440000', phone_number_id: PID }, contacts: [{ wa_id: from, profile: { name: profile } }], messages: [{ from, id: wamid, timestamp: String(ts++), ...m }] } }] }] });
  const r = await fetch(`${API}/webhooks/whatsapp/${KEY}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}` }, body });
  expect(r.status, await r.text()).toBe(200);
}
const sortedAs = (wamid: string) => withDb(async (c) => (await c.query(`SELECT sorted, rfq_id FROM wa_message WHERE wamid = $1`, [wamid])).rows[0] as { sorted: string | null; rfq_id: string | null } | undefined);
async function waitSorted(wamid: string): Promise<{ sorted: string | null; rfq_id: string | null }> {
  await expect.poll(async () => (await sortedAs(wamid))?.sorted ?? null, { timeout: 30_000 }).not.toBeNull();
  return (await sortedAs(wamid))!;
}
const outbox = async (page: Page) => ((await (await page.request.get(`${ORIGIN}/api/proxy/__e2e/wa-outbox`)).json()) as { messages: Array<{ kind: string; to: string; text: string | null; buttons: Array<{ id: string; title: string }>; document: string | null }> }).messages;
const chatRow = (page: Page, text: string) => page.getByTestId('chat-row').filter({ hasText: text });

test.beforeAll(async () => {
  await withDb(async (c) => {
    const line = (await c.query(
      `INSERT INTO whatsapp_connection (tenant_id, purpose, phone_number_id, last_four, status, enabled, created_by) VALUES (app_current_tenant(), 'customer', $1, '0001', 'connected', true, 'system:e2e')
       ON CONFLICT (tenant_id, purpose) DO UPDATE SET enabled = true, phone_number_id = EXCLUDED.phone_number_id RETURNING id`, [PID])).rows[0].id as string;
    await c.query(`INSERT INTO whatsapp_registry (key_hash, tenant_id, connection_id) VALUES ($1, app_current_tenant(), $2) ON CONFLICT DO NOTHING`, [keyHash(KEY), line]);
    await c.query(`UPDATE company_setting SET whatsapp_quiet_minutes = 0`);
  });
});
test.afterAll(async () => {
  await withDb(async (c) => { await c.query(`UPDATE whatsapp_connection SET enabled = false WHERE purpose = 'customer'`); await c.query(`UPDATE company_setting SET whatsapp_quiet_minutes = 2`); });
});

test('an ordinary chat is in the same list as the mail, shown as it is (no tag, no pane); a person writes the reply inside the 24-hour window', async ({ page }, info) => {
  const l = langOf(info);
  const from = num(l, 1), wamid = `wamid.e2e.plain.${l}.${Date.now()}`;
  await webhook(from, wamid, { type: 'text', text: { body: `Hello, are you open on Friday? (${l})` } }, `Plain Person ${l}`);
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
  const before = (await outbox(page)).length;
  await chat.getByTestId('wa-reply-text').fill('Yes, until 1 pm.');
  await chat.getByTestId('wa-reply-send').click();
  await expect(chat.getByTestId('wa-message').filter({ hasText: 'Yes, until 1 pm.' })).toHaveAttribute('data-direction', 'out');
  const sent = await outbox(page);
  expect(sent.length).toBe(before + 1);
  expect(sent.at(-1)).toMatchObject({ kind: 'text', to: from, text: 'Yes, until 1 pm.' });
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
  const from = num(l, 2), wamid = `wamid.e2e.rfq.${l}.${Date.now()}`;
  await webhook(from, wamid, { type: 'text', text: { body: 'Please quote 2 x 40HC from Shanghai to Hamad, ready 20 December' } }, `Rfq Person ${l}`);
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
  const before = (await outbox(page)).length;
  await draft.getByTestId('draft-send').click();
  await expect.poll(async () => (await outbox(page)).length, { timeout: 15_000 }).toBe(before + 1);
  const sent = (await outbox(page)).at(-1)!;
  expect(sent.kind).toBe('buttons');
  expect(sent.to).toBe(from);
  expect(sent.document).toMatch(/\.pdf$/);
  expect(sent.buttons.map((b) => b.title)).toEqual(['Accept', 'Ask a question']);
  expect(sent.buttons[0]!.id).toMatch(/^quote:[0-9a-f-]{36}:1:[0-9a-f]{12}:accept$/);
  const q = await apiGet<{ quotation: { status: string } }>(page, `/rfqs/${rfqId}/quotation`);
  expect(q.quotation.status).toBe('sent');
});

test('a photo and a voice note are kept (scanned, sealed) and shown in the chat: the photo as a picture, the voice note as a player; "Read" on the photo runs only on the press', async ({ page }, info) => {
  const l = langOf(info);
  const from = num(l, 3), stamp = Date.now();
  await webhook(from, `wamid.e2e.photo.${l}.${stamp}`, { type: 'image', image: { id: `e2e-photo-${l}-${stamp}`, mime_type: 'image/jpeg', caption: `Our cargo (${l})` } }, `Photo Person ${l}`);
  await webhook(from, `wamid.e2e.voice.${l}.${stamp}`, { type: 'audio', audio: { id: `e2e-voice-${l}-${stamp}`, mime_type: 'audio/ogg; codecs=opus', voice: true } }, `Photo Person ${l}`);
  // the worker downloads each file once, scans it and keeps it sealed
  const stored = () => withDb(async (c) => (await c.query(`SELECT count(*)::int AS n FROM wa_media w JOIN wa_message m ON m.id = w.message_id WHERE m.wamid = ANY($1) AND w.status = 'stored'`, [[`wamid.e2e.photo.${l}.${stamp}`, `wamid.e2e.voice.${l}.${stamp}`]])).rows[0].n as number);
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
