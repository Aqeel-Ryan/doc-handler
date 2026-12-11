import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { asPerson, system } from './roles';
import pg from 'pg';
import { apiGet, apiSend, langOf, makeRfq } from './intake-support';
import { expectNoSidewaysScroll } from './support';

// Aqeel in the dock. The stack has no model: starters run on the rules, and E2E_FAKE_AQEEL plans a few fixed sentences so cards can be shown. Mail goes to the fake door.
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
interface Mail { to: string[]; subject: string; text: string }
const outbox = async (): Promise<Mail[]> => ((await (await fetch(`${API}/__e2e/outbox`)).json()) as { mails: Mail[] }).mails;

async function fresh(page: Page) {
  await page.goto('/rfqs');
  await apiSend(page, 'DELETE', '/aqeel/conversation');
}
async function openDock(page: Page) {
  await page.getByTestId('aqeel-open').click();
  await expect(page.getByTestId('assistant-dock')).toBeVisible();
}
async function ask(page: Page, text: string) {
  await page.getByTestId('assistant-input').fill(text);
  await page.getByTestId('assistant-input').press('Enter');
}
async function seeded(page: Page, info: TestInfo) {
  const list = await apiGet<{ items: Array<{ id: string; reference: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === `Aqeel Send ${langOf(info)}`);
  expect(row, 'the seed holds the Aqeel Send RFQ').toBeTruthy();
  return row!;
}
/** Every changing call the page makes through the proxy, as "METHOD path". */
function changes(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') seen.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  return seen;
}

test('the dock opens, minimises with Escape, keeps the conversation across pages, and a starter answers with record links', async ({ page }, info) => {
  await fresh(page);
  await expect(page.getByTestId('aqeel-open')).toHaveAccessibleName(langOf(info) === 'ar' ? 'اسأل عقيل' : 'Ask Aqeel');
  await openDock(page);
  await expect(page.getByTestId('assistant-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('assistant-dock')).toHaveCount(0);
  await expect(page.getByTestId('aqeel-open')).toBeFocused();
  await openDock(page);
  await page.locator('[data-starter="my_rfqs"]').click();
  await expect(page.getByTestId('assistant-answer')).toContainText('RFQ-');
  const records = page.getByTestId('assistant-records').locator('a');
  await expect(records.first()).toHaveAttribute('href', /^\/inbox\?rfq=[0-9a-f-]{36}(&step=\w+)?$/);   // the RFQ's pane in the inbox (round 3.2)
  const href = (await records.first().getAttribute('href'))!;
  await records.first().click();
  await page.waitForURL((u) => `${u.pathname}${u.search}` === href);
  await expect(page.getByTestId('assistant-answer')).toBeVisible();   // still there on the next page
  await page.getByTestId('assistant-minimise').click();
  await page.goto('/rfqs');   // the focused mail view hides the launcher
  await openDock(page);
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);
  await page.reload();
  await openDock(page);
  await expect(page.getByTestId('assistant-turn')).toHaveCount(1);   // read back from the server
  await page.getByTestId('assistant-input').fill('Unsent text');
  await page.getByTestId('assistant-close').click();
  await expect(page.getByTestId('assistant-dock')).toHaveCount(0);
  await openDock(page);
  await expect(page.getByTestId('assistant-empty')).toBeVisible();
  await expect(page.getByTestId('assistant-input')).toHaveValue('');
  await expect(page.getByTestId('assistant-input')).toHaveCSS('text-align', 'start');
  expect(await page.getByTestId('assistant-input').evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await page.locator('[data-starter="my_rfqs"]').click();
  await expect(page.getByTestId('assistant-answer')).toBeVisible();
  await page.getByTestId('assistant-new').click();
  await expect(page.getByTestId('assistant-empty')).toBeVisible();
});

test('a pass-on card calls the normal route once; a second click on the same card says it was used', async ({ page, context }, info) => {
  await fresh(page);
  const rfq = await makeRfq(page);   // its own RFQ: no other spec touches it
  await openDock(page);
  await ask(page, `pass ${rfq.reference} to Omar`);
  const card = page.getByTestId('assistant-card');
  await expect(card).toHaveAttribute('data-state', 'pending');
  await expect(card).toContainText(rfq.reference);
  await expect(card).toContainText('Omar Coordinator');
  // a second tab holding the same card, still live
  const other = await context.newPage();
  await other.goto('/rfqs');
  await openDock(other);
  await expect(other.getByTestId('card-confirm')).toBeVisible();
  const calls = changes(page);
  await card.getByTestId('card-confirm').click();
  await expect(card).toHaveAttribute('data-state', 'confirmed');
  await expect(card.getByTestId('card-confirm')).toHaveCount(0);
  expect(calls).toEqual([`POST /api/proxy/rfqs/${rfq.id}/pass-on`]);
  await other.getByTestId('card-confirm').click();
  await expect(other.getByTestId('card-note')).toContainText(langOf(info) === 'ar' ? 'لم يعد بالإمكان استخدام هذه البطاقة' : 'This card can no longer be used');
  await expect(other.getByTestId('assistant-card')).toHaveAttribute('data-state', 'confirmed');
  await other.close();
});

test('a send card shows the whole message, and pressing Send sends exactly that one mail through the normal Send route', async ({ page }, info) => {
  await fresh(page);
  const rfq = await seeded(page, info);
  const to = `buyer@aqeel-send-${langOf(info)}.test`;
  const before = (await outbox()).length;
  await openDock(page);
  await ask(page, `send the draft on ${rfq.reference}`);
  const card = page.getByTestId('assistant-card');
  await expect(card).toHaveAttribute('data-action', 'send');
  await expect(card).toContainText(to);
  await expect(card).toContainText('sara@e2e.test');
  await expect(card.getByTestId('card-body')).toContainText('What are the goods?');
  const shown = (await card.getByTestId('card-body').innerText()).trim();
  expect((await outbox()).length).toBe(before);   // showing a card sends nothing
  const calls = changes(page);
  await card.getByTestId('card-confirm').click();
  await expect(card).toHaveAttribute('data-state', 'confirmed');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatch(new RegExp(`^POST /api/proxy/rfqs/${rfq.id}/messages/[0-9a-f-]{36}/send$`));
  const mails = await outbox();
  expect(mails.length).toBe(before + 1);
  expect(mails.at(-1)!.to).toEqual([to]);
  expect(mails.at(-1)!.text.replace(/\r/g, '').trim()).toBe(shown);
});

/** The polish step is off by default and has no screen or route (SPOT-PLAN.md): the one test that runs it switches it on in the database, and off again. */
async function setPolish(on: boolean) {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    const tenant = (await c.query(`SELECT tenant_id FROM company_directory LIMIT 1`)).rows[0].tenant_id as string;
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    await c.query(`UPDATE company_setting SET aqeel_polish_enabled = $1`, [on]);
    await c.query('COMMIT');
  } finally { await c.end(); }
}
async function polishRfq(page: Page, lang: string) {
  const list = await apiGet<{ items: Array<{ id: string; reference: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  return list.items.find((r) => r.customer === `Aqeel Polish ${lang}`)!;
}
const polishNote = (lang: string) => (lang === 'ar' ? 'نحتاج 14 يوم سماح في الوجهة' : 'we need 14 free days at destination');
const polishedNote = (lang: string) => `${lang === 'ar' ? 'نرجو التكرم بالعلم:' : 'Kindly note:'} ${polishNote(lang)}`;

test('polish off (the default): the note goes into the draft as typed, and there is no “Use my words as typed”', async ({ page }, info) => {
  await fresh(page);
  const lang = langOf(info);
  const rfq = await polishRfq(page, lang);
  await openDock(page);
  await ask(page, `follow up on ${rfq.reference}: ${polishNote(lang)}`);
  const body = page.getByTestId('assistant-draft').locator('pre');
  await expect(body).toContainText(polishNote(lang));
  await expect(body).not.toContainText(polishedNote(lang));
  await expect(page.getByTestId('assistant-use-typed')).toHaveCount(0);
});

test('with the hidden setting on: a note is tidied, and “Use my words as typed” puts the typed words back in the draft', async ({ page }, info) => {
  await setPolish(true);
  try {
    await fresh(page);
    const lang = langOf(info);
    const rfq = await polishRfq(page, lang);
    const note = polishNote(lang), polished = polishedNote(lang);
    await openDock(page);
    await ask(page, `follow up on ${rfq.reference}: ${note}`);
    const body = page.getByTestId('assistant-draft').locator('pre');
    await expect(body).toContainText(polished);
    await page.getByTestId('assistant-use-typed').click();
    await expect(body).not.toContainText(polished);
    await expect(body).toContainText(note);
    await expect(page.getByTestId('assistant-use-typed')).toHaveCount(0);
  } finally { await setPolish(false); }
});

test('pasted text gives a New-RFQ card that shows what it will create, and creates it once pressed', async ({ page }) => {
  await fresh(page);
  await openDock(page);
  const paste = `New request\nPlease quote 2 x 40HC of ceramic tiles from Shanghai to Hamad, FOB.\n${'We look forward to your offer. '.repeat(14)}`;
  await ask(page, paste);
  const card = page.getByTestId('assistant-card');
  await expect(card).toHaveAttribute('data-action', 'create_rfq');
  await expect(card).toContainText('FCL');
  await expect(card).toContainText('40HC');
  const calls = changes(page);
  await card.getByTestId('card-confirm').click();
  await expect(card).toHaveAttribute('data-state', 'confirmed');
  expect(calls).toEqual(['POST /api/proxy/rfqs']);
  await card.getByTestId('card-created').click();
  await page.waitForURL(/\/inbox\?rfq=[0-9a-f-]{36}&step=check_request$/);   // its pane in the inbox, on "Check the request" (round 3.2)
});

test('at the daily limit (the Admin sets it) free typing stops and the buttons still work', async ({ page, browser }, info) => {
  await fresh(page);
  await system(browser, info, { aqeelDailyQuestions: 0 });
  try {
    await page.reload();
    await openDock(page);
    await expect(page.getByTestId('assistant-cap')).toBeVisible();
    await expect(page.getByTestId('assistant-input')).toBeDisabled();
    await page.locator('[data-starter="needs_me"]').click();
    await expect(page.getByTestId('assistant-answer')).toBeVisible();
  } finally {
    await system(browser, info, { aqeelDailyQuestions: 60 });
  }
});

test('the Admin switches Aqeel off under Caps and the launcher goes for a coordinator; on again and it returns; the Owner has no such switch', async ({ page, browser }, info) => {
  await expect(async () => { await page.goto('/rfqs'); await expect(page.getByTestId('aqeel-open')).toBeVisible({ timeout: 3000 }); }).toPass();
  const admin = await asPerson(browser, 'admin', info);
  try {
    await admin.page.goto('/system/caps');
    const box = admin.page.getByTestId('aqeel-settings');
    await expect(box.getByTestId('aqeel-usage')).toBeVisible();
    await box.locator('input[name="aqeelEnabled"]').uncheck();
    await box.getByTestId('aqeel-save').click();
    await expect(admin.page.locator('.status-line.ok').first()).toBeVisible();
    await page.goto('/rfqs');
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.getByTestId('aqeel-open')).toHaveCount(0);
    await admin.page.goto('/system/caps');
    await admin.page.getByTestId('aqeel-settings').locator('input[name="aqeelEnabled"]').check();
    await admin.page.getByTestId('aqeel-settings').getByTestId('aqeel-save').click();
    await expect(admin.page.locator('.status-line.ok').first()).toBeVisible();
    await page.goto('/rfqs');
    await expect(page.getByTestId('aqeel-open')).toBeVisible();
  } finally {
    await system(browser, info, { aqeelEnabled: true });
    await admin.ctx.close();
  }
  const owner = await asPerson(browser, 'owner', info);
  await owner.page.goto('/policy');
  await expect(owner.page.getByTestId('aqeel-settings')).toHaveCount(0);
  await expect(owner.page.getByTestId('aqeel-open')).toHaveCount(0);   // the Owner works no RFQs: Aqeel has nothing to do there
  await owner.ctx.close();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test('the dock is a full sheet, nothing scrolls sideways, and a record link puts it away', async ({ page }, info) => {
    await fresh(page);
    await openDock(page);
    await expect(page.locator('html')).toHaveAttribute('dir', langOf(info) === 'ar' ? 'rtl' : 'ltr');
    const box = (await page.getByTestId('assistant-dock').boundingBox())!;
    expect([Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)]).toEqual([0, 0, 390, 800]);
    await page.locator('[data-starter="my_rfqs"]').click();
    await expect(page.getByTestId('assistant-records')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `e2e/.results/aqeel-phone-${langOf(info)}.png` });
    await page.getByTestId('assistant-records').locator('a').first().click();
    await expect(page.getByTestId('assistant-dock')).toHaveCount(0);
    await expect(page.getByTestId('inbox')).toHaveAttribute('data-focus', '');
    await expect(page.getByTestId('aqeel-open')).toBeHidden();
  });
});
