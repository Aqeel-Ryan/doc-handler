import { expect, type Locator, type Page } from '@playwright/test';
import pg from 'pg';
import { apiGet } from './intake-support';

/**
 * Helpers for the inbox specs of step 3b (inbox-rfq.spec.ts): the fake mail provider's own record (GET /__e2e/inbox/state: every mail's read state and every write that was asked of it), the arrival
 * of a mail (POST /__e2e/inbox/add) and a few locators. The mail the seed puts in Sara's mailbox for the RFQ scenarios is described in apps/api/src/modules/inbox/fake-inbox.ts and e2e/seed.ts.
 */
export const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
export interface FakeState {
  boxes: Record<string, { unread: number; messages: Array<{ id: string; subject: string; folder: string; read: boolean; flagged: boolean }> }>;
  writes: Array<{ address: string; id: string; op: string }>; reads: { lists: number; opens: number; folders: number; attachments: number; changes: number }; down: boolean;
}
export const state = async (): Promise<FakeState> => (await fetch(`${API}/__e2e/inbox/state`)).json() as Promise<FakeState>;
export const resetFake = async () => { await fetch(`${API}/__e2e/inbox/reset`, { method: 'POST' }); await fetch(`${API}/__e2e/inbox/down`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":false}' }); };
export const arrive = async (m: { address?: string; subject?: string; from?: string; text?: string; id?: string; webLink?: string }): Promise<string> => {
  const r = await fetch(`${API}/__e2e/inbox/add`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) });
  expect(r.status).toBe(200);
  return ((await r.json()) as { id: string }).id;
};
export const flagsOf = (s: FakeState, address: string) => Object.fromEntries(s.boxes[address]!.messages.map((m) => [m.id, `${m.read ? 'r' : 'u'}${m.flagged ? 'f' : ''}:${m.folder}`]));

export const rows = (page: Page) => page.getByTestId('mail-row');
/** A row by a piece of its subject (every seeded subject carries its language: "(bunch en)", "(make ar)"). */
export const rowOf = (page: Page, text: string) => page.getByTestId('mail-row').filter({ hasText: text }).first();
/** Finds the row, asking for older mail when it is not on the first page. */
export async function findRow(page: Page, text: string): Promise<Locator> {
  const r = rowOf(page, text);
  for (let i = 0; i < 12 && !(await r.count()); i++) { const older = page.getByTestId('older'); if (!(await older.count())) break; await older.click(); await page.waitForTimeout(300); }
  await expect(r).toBeVisible();
  return r;
}
export const goInbox = async (page: Page) => { await page.goto('/inbox'); await expect(rows(page).first()).toBeVisible(); };

export interface RfqItem { id: string; reference: string; customer: string | null }
/** The RFQ of a seeded customer, by name (Sara's board). */
export async function rfqOfCustomer(page: Page, customer: string): Promise<RfqItem> {
  const list = await apiGet<{ items: RfqItem[] }>(page, '/rfqs?scope=mine&tab=all');
  const hit = list.items.find((i) => i.customer === customer);
  if (!hit) throw new Error(`no RFQ for ${customer}`);
  return hit;
}
export const mailboxIdOf = async (page: Page, address: string): Promise<string> => {
  const list = await apiGet<{ items: Array<{ id: string; address: string }> }>(page, '/inbox/mailboxes');
  return list.items.find((m) => m.address === address)!.id;
};

/** What a screenshot holds, worked out in the browser (a canvas): the white page the viewer draws, and the ink on it. No image library is needed. */
export interface Ink { width: number; height: number; whiteBox: { x0: number; y0: number; x1: number; y1: number } | null; whiteShare: number; inkShare: number }
export async function inkOf(host: Page, png: Buffer, o: { fromX?: number } = {}): Promise<Ink> {
  return host.evaluate(async ({ b64, fromX }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const x0min = Math.floor(c.width * (fromX ?? 0));
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = x0min; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i]! >= 245 && d[i + 1]! >= 245 && d[i + 2]! >= 245) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) return { width: c.width, height: c.height, whiteBox: null, whiteShare: 0, inkShare: 0 };
    let ink = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = (y * c.width + x) * 4; if ((d[i]! + d[i + 1]! + d[i + 2]!) / 3 < 110) ink++; }
    const area = (x1 - x0 + 1) * (y1 - y0 + 1);
    return { width: c.width, height: c.height, whiteBox: { x0, y0, x1, y1 }, whiteShare: area / (c.width * c.height), inkShare: ink / area };
  }, { b64: png.toString('base64'), fromX: o.fromX ?? 0 });
}

/** Forgets when anyone last looked at an RFQ (the seed's RFQs start "never opened" again): the panel's "changed since" and the next step depend on it. Direct to the database, test only. */
export async function resetLooked(): Promise<void> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });   // the app role may not delete these rows
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    await c.query(`DELETE FROM rfq_user_view`);
    await c.query('COMMIT');
  } finally { await c.end(); }
}
