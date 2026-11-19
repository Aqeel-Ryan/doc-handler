import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { api, authFile, expectDirection, row, state, type Lang } from '../support';

/**
 * The Inbox journeys, in a real browser, in English and in Arabic (right to left): take, hand over to a person and to a team, hand back,
 * close with each reason, the unmet-requests report. Each language runs against its own items (e2e/seed.ts), so the two runs never meet.
 * Every step is checked in the page AND in the database through the API: a button that looks right but changed nothing fails here.
 */
test.describe.configure({ mode: 'serial' });

const lang = (info: { project: { name: string } }) => info.project.name as Lang;
const goInbox = async (page: import('@playwright/test').Page, l: Lang, q = '') => { await page.goto(`/inbox${q}`); await expectDirection(page, l); };
const item = async (page: import('@playwright/test').Page, id: string) => (await api(page, 'GET', `/inbox/items/${id}`)).body as { item: { status: string; owner: { name: string } | null; handed_from: { name: string } | null; closed_reason: string | null; closed_category: string | null }; history: Array<{ kind: string; note: string | null; to_name: string | null }> };

test('the inbox page is in the right language and direction, and an item says who owns it', async ({ page }, info) => {
  const l = lang(info), s = state();
  await goInbox(page, l);
  const r = row(page, s.items[l].take!);
  await expect(r).toBeVisible();
  await expect(r).toContainText(s.subjects[l].take!);
  await expect(r.getByTestId('item-owner')).toHaveText('Kim');
  await page.screenshot({ path: `e2e/.results/inbox-${l}.png`, fullPage: true });
});

test('search finds an item by its subject and hides the others', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/inbox?q=${encodeURIComponent(s.subjects[l].handPerson!.slice(0, 12))}`);
  await expect(row(page, s.items[l].handPerson!)).toBeVisible();
  await expect(row(page, s.items[l].take!)).toHaveCount(0);
});

test('take it: the Owner takes an item from Kim, and it is recorded', async ({ page }, info) => {
  const l = lang(info), s = state(), id = s.items[l].take!;
  await goInbox(page, l);
  await row(page, id).getByTestId('take').click();
  await expect(row(page, id).getByTestId('item-owner')).toHaveText('Owner');
  await expect(row(page, id).getByTestId('take')).toHaveCount(0);
  const it = await item(page, id);
  expect(it.item.owner?.name).toBe('Owner');
  expect(it.history.map((h) => h.kind)).toEqual(['created', 'taken']);
});

test('hand over to a person, with a note: they own it, they are told, and they can open it', async ({ page, browser }, info) => {
  const l = lang(info), s = state(), id = s.items[l].handPerson!;
  await goInbox(page, l);
  await row(page, id).getByTestId('hand-over').click();
  await row(page, id).locator('select[name=hand-to]').selectOption(s.users.sam.id);
  await row(page, id).locator('input[name=note]').fill('Sam knows this customer');
  await row(page, id).getByTestId('confirm-hand-over').click();
  await expect(row(page, id).getByTestId('item-owner')).toHaveText('Sam');
  const it = await item(page, id);
  expect(it.history.at(-1)).toMatchObject({ kind: 'handed_over', note: 'Sam knows this customer', to_name: 'Sam' });
  // Sam signs in on another browser session: it is in "Mine", and an alert tells them.
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, storageState: authFile('sam', l) });
  const sam = await ctx.newPage();
  await goInbox(sam, l, '?scope=mine');
  await expect(row(sam, id)).toBeVisible();
  const alerts = (await api(sam, 'GET', '/alerts')).body as Array<{ kind: string; data: { note: string | null } }>;
  expect(alerts.some((a) => a.kind === 'mail_handed_over' && a.data.note === 'Sam knows this customer')).toBe(true);
  if (l === 'en') { await sam.goto('/alerts'); await expect(sam.getByText('A mail was handed to you')).toBeVisible(); }
  await ctx.close();
});

test('hand over to a team: it goes to a member of the team, not to the person handing it over', async ({ page }, info) => {
  const l = lang(info), s = state(), id = s.items[l].handTeam!;
  await goInbox(page, l);
  await expect(row(page, id).getByTestId('item-summary')).toContainText(s.subjects[l].handTeam!);
  await expect(row(page, id).getByTestId('item-suggested')).toContainText('Sales desk'); // the team suggested for a booking request
  await row(page, id).getByTestId('hand-over').click();
  await expect(row(page, id).locator('select[name=hand-to]')).toHaveValue(`team:${s.teamId}`); // and it is already chosen
  await row(page, id).getByTestId('confirm-hand-over').click();
  await expect(async () => {
    const owner = (await item(page, id)).item.owner?.name;
    expect(['Kim', 'Lee', 'Sam']).toContain(owner);
  }).toPass();
});

test('hand back: the person it was handed to returns it, and the Owner has it again', async ({ page, browser }, info) => {
  const l = lang(info), s = state(), id = s.items[l].handBack!;
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, storageState: authFile('kim', l) });
  const kim = await ctx.newPage();
  await goInbox(kim, l, '?scope=mine');
  await expect(row(kim, id)).toBeVisible();
  await row(kim, id).getByTestId('hand-back').click();
  await expect(row(kim, id)).toHaveCount(0); // it is not Kim's now, and an unmatched item is not hers to see
  await ctx.close();
  await page.goto('/inbox');
  expect((await item(page, id)).item.owner?.name).toBe('Owner');
});

const REASONS: Array<[string, string, string | null]> = [
  ['closeHandled', 'handled', null], ['closeNotShipment', 'not_shipment', null], ['closeDuplicate', 'duplicate', null], ['closeNotMarsa', 'not_marsa', 'customs_advice'],
];
for (const [journey, reason, category] of REASONS) {
  test(`close with the reason "${reason}"${category ? ' and a category' : ''}`, async ({ page }, info) => {
    const l = lang(info), s = state(), id = s.items[l][journey]!;
    await goInbox(page, l);
    await row(page, id).getByTestId('close').click();
    await row(page, id).locator('select[name=close-reason]').selectOption(reason);
    if (category) await row(page, id).locator('select[name=close-category]').selectOption(category);
    else await expect(row(page, id).locator('select[name=close-category]')).toHaveCount(0);
    await row(page, id).locator('input[name=note]').fill('closed by the end-to-end test');
    await row(page, id).getByTestId('confirm-close').click();
    await expect(row(page, id)).toHaveCount(0); // gone from the open list
    const it = await item(page, id);
    expect(it.item).toMatchObject({ closed_reason: reason, closed_category: category });
    expect(it.item.status).toBe(reason === 'handled' ? 'resolved' : 'dismissed');
    await goInbox(page, l, '?status=closed');
    await expect(row(page, id)).toBeVisible();
  });
}

test('closing as "not something MARSA does" needs a category (the page offers it, the API insists)', async ({ page }, info) => {
  const l = lang(info), id = state().items[l].take!;
  const r = await api(page, 'POST', `/inbox/items/${id}/close`, { reason: 'not_marsa' });
  expect(r.status).toBe(400);
});

test('the unmet-requests report counts what was closed as "not something MARSA does", by kind', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/inbox/unmet');
  await expectDirection(page, l);
  await expect(page.getByTestId('unmet-table').locator('tr[data-category=customs_advice] td').nth(1)).not.toHaveText('0');
  const intro = await page.getByTestId('unmet-intro').innerText();
  if (l === 'ar') expect(intro).toMatch(/[؀-ۿ]/); else expect(intro).toContain('Not something MARSA does');
  await page.screenshot({ path: `e2e/.results/unmet-${l}.png`, fullPage: true });
});

test('open a document and see where a value was read, with boxes drawn on the page', async ({ page }, info) => {
  const l = lang(info);
  const ref = `E2E-${l}-${Date.now()}`;
  const made = await api(page, 'POST', '/shipments', { reference: ref });
  expect(made.status).toBeLessThan(300);
  const sid = made.body.id as string;
  await page.goto(`/shipments/${sid}`);
  await expectDirection(page, l);
  await page.setInputFiles('input[type=file][multiple]', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test-corpus-synthetic/shipments/MRS-4471_ABC/MRS-4471_04_commercial_invoice.pdf'));
  // The worker reads it from the recorded model answers; wait until it has fields.
  let docId = '';
  await expect(async () => {
    const f = (await api(page, 'GET', `/shipments/${sid}`)).body as { documents: Array<{ id: string; status?: string }> };
    expect(f.documents.length).toBeGreaterThan(0);
    docId = f.documents[0]!.id;
    const rv = (await api(page, 'GET', `/documents/${docId}/review`)).body as { fields: Array<{ value_raw: string | null }> };
    expect(rv.fields.filter((x) => x.value_raw).length).toBeGreaterThan(3);
  }).toPass({ timeout: 80_000 });
  await page.goto(`/review/${docId}`);
  await expectDirection(page, l);
  const rowEl = page.getByTestId('field-row').filter({ hasText: /\S/ }).first();
  await rowEl.click();
  const ev = page.getByTestId('evidence');
  await expect(ev).toBeVisible();
  await expect(ev).toContainText(l === 'ar' ? 'أين قُرئت' : 'Where this was read');
  await ev.locator('input[type=checkbox]').check();
  await expect(page.locator('.hl-all').first()).toBeVisible(); // boxes are drawn on the page
  await page.screenshot({ path: `e2e/.results/evidence-${l}.png`, fullPage: true });
});
