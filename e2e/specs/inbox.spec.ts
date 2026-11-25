import fs from 'node:fs';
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
/** The To do tab, with one item open: its text in the middle and its actions in the details pane on the right. */
const goItem = async (page: import('@playwright/test').Page, l: Lang, id: string, q = '') => { await page.goto(`/inbox?tab=todo&item=${id}${q}`); await expectDirection(page, l); };
const side = (page: import('@playwright/test').Page) => page.locator('.mv-side');
const item = async (page: import('@playwright/test').Page, id: string) => (await api(page, 'GET', `/inbox/items/${id}`)).body as { item: { status: string; owner: { name: string } | null; handed_from: { name: string } | null; closed_reason: string | null; closed_category: string | null }; history: Array<{ kind: string; note: string | null; to_name: string | null }> };

test('the inbox page is in the right language and direction, and an item says who owns it', async ({ page }, info) => {
  const l = lang(info), s = state();
  await goItem(page, l, s.items[l].take!);
  const r = row(page, s.items[l].take!);
  await expect(r).toBeVisible();
  await expect(r).toContainText(s.subjects[l].take!);
  await expect(side(page).getByTestId('item-owner')).toHaveText('Kim');
  await page.screenshot({ path: `e2e/.results/inbox-${l}.png`, fullPage: true });
});

test('search finds an item by its subject and hides the others', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/inbox?tab=todo&q=${encodeURIComponent(s.subjects[l].handPerson!.slice(0, 12))}`);
  await expect(row(page, s.items[l].handPerson!)).toBeVisible();
  await expect(row(page, s.items[l].take!)).toHaveCount(0);
});

test('take it: the Owner takes an item from Kim, and it is recorded', async ({ page }, info) => {
  const l = lang(info), s = state(), id = s.items[l].take!;
  await goItem(page, l, id);
  await side(page).getByTestId('take').click();
  await expect(side(page).getByTestId('item-owner')).toHaveText('Owner');
  await expect(side(page).getByTestId('take')).toHaveCount(0);
  const it = await item(page, id);
  expect(it.item.owner?.name).toBe('Owner');
  expect(it.history.map((h) => h.kind)).toEqual(['created', 'taken']);
});

test('hand over to a person, with a note: they own it, they are told, and they can open it', async ({ page, browser }, info) => {
  const l = lang(info), s = state(), id = s.items[l].handPerson!;
  await goItem(page, l, id);
  await side(page).getByTestId('hand-over').click();
  await side(page).locator('select[name=hand-to]').selectOption(s.users.sam.id);
  await side(page).locator('input[name=note]').fill('Sam knows this customer');
  await side(page).getByTestId('confirm-hand-over').click();
  await expect(side(page).getByTestId('item-owner')).toHaveText('Sam');
  const it = await item(page, id);
  expect(it.history.at(-1)).toMatchObject({ kind: 'handed_over', note: 'Sam knows this customer', to_name: 'Sam' });
  // Sam signs in on another browser session: it is in "Mine", and an alert tells them.
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, storageState: authFile('sam', l) });
  const sam = await ctx.newPage();
  await goInbox(sam, l, '?tab=todo&scope=mine');
  await expect(row(sam, id)).toBeVisible();
  const alerts = (await api(sam, 'GET', '/alerts')).body as Array<{ kind: string; data: { note: string | null } }>;
  expect(alerts.some((a) => a.kind === 'mail_handed_over' && a.data.note === 'Sam knows this customer')).toBe(true);
  if (l === 'en') { await sam.goto('/tasks?segment=other'); await expect(sam.getByText('A mail was handed to you').first()).toBeVisible(); }
  await ctx.close();
});

test('hand over to a team: it goes to a member of the team, not to the person handing it over', async ({ page }, info) => {
  const l = lang(info), s = state(), id = s.items[l].handTeam!;
  await goItem(page, l, id);
  await expect(side(page).getByTestId('item-summary')).toContainText(s.subjects[l].handTeam!);
  await expect(side(page).getByTestId('item-suggested')).toContainText('Sales desk'); // the team suggested for a booking request
  await side(page).getByTestId('hand-over').click();
  await expect(side(page).locator('select[name=hand-to]')).toHaveValue(`team:${s.teamId}`); // and it is already chosen
  await side(page).getByTestId('confirm-hand-over').click();
  await expect(async () => {
    const owner = (await item(page, id)).item.owner?.name;
    expect(['Kim', 'Lee', 'Sam']).toContain(owner);
  }).toPass();
});

test('hand back: the person it was handed to returns it, and the Owner has it again', async ({ page, browser }, info) => {
  const l = lang(info), s = state(), id = s.items[l].handBack!;
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL, storageState: authFile('kim', l) });
  const kim = await ctx.newPage();
  await goInbox(kim, l, `?tab=todo&scope=mine&item=${id}`);
  await expect(row(kim, id)).toBeVisible();
  await side(kim).getByTestId('hand-back').click();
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
    await goItem(page, l, id);
    await side(page).getByTestId('close').click();
    await side(page).locator('select[name=close-reason]').selectOption(reason);
    if (category) await side(page).locator('select[name=close-category]').selectOption(category);
    else await expect(side(page).locator('select[name=close-category]')).toHaveCount(0);
    await side(page).locator('input[name=note]').fill('closed by the end-to-end test');
    await side(page).getByTestId('confirm-close').click();
    await expect(row(page, id)).toHaveCount(0); // gone from the open list
    const it = await item(page, id);
    expect(it.item).toMatchObject({ closed_reason: reason, closed_category: category });
    expect(it.item.status).toBe(reason === 'handled' ? 'resolved' : 'dismissed');
    await goInbox(page, l, '?tab=todo&status=closed');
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

test('start a booking from an Inbox item, choose the client, and book it (native mode)', async ({ page }, info) => {
  const l = lang(info), s = state(), id = s.items[l].bookReady!;
  await goItem(page, l, id);
  await side(page).getByTestId('start-booking').click();
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expectDirection(page, l);
  await expect(page.getByTestId('booking-reference')).toHaveText(/^BK-\d{2}-\d{5}$/);
  // The cargo and parties were read from the mail; only the client is left, and it is a person's choice.
  await expect(page.locator('input[name=consignee_name]')).toHaveValue('Qatar Sample Imports WLL');
  await expect(page.locator('input[name=incoterm]')).toHaveValue('FOB');
  await expect(page.getByTestId('missing-list').locator('li')).toHaveCount(1);
  await expect(page.getByTestId('client-chooser')).toBeVisible();
  await page.locator('input[name=client-cr]').fill(l === 'en' ? '55012' : '55013'); // the body of the mail carries the same number
  await page.getByTestId('create-client').click();
  await expect(page.getByTestId('booking-status')).toHaveText('ready');
  await expect(page.getByTestId('all-there')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/booking-${l}.png`, fullPage: true });
  await page.getByTestId('book').click();
  await expect(page.getByTestId('booking-status')).toHaveText('pushed');
  await expect(page.getByTestId('history').locator('li').last()).toContainText('native');
  // A booked booking is not on any of the three tabs of work.
  await page.goto('/bookings?tab=ready');
  await expect(page.getByTestId('booking-row')).toHaveCount(0);
});

test('a booking with gaps: the questions, a drafted email for the client, "I sent it", then it waits on the client', async ({ page }, info) => {
  const l = lang(info), s = state(), id = s.items[l].bookGaps!;
  await goItem(page, l, id);
  await side(page).getByTestId('start-booking').click();
  await page.waitForURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('missing-list').locator('li[data-who=client]').first()).toBeVisible();
  await expect(page.getByTestId('draft')).toContainText('Who is the consignee');
  const url = page.url();
  await page.getByTestId('mark-asked').click();
  await expect(page.getByTestId('draft')).toContainText(new Date().toISOString().slice(0, 4));
  // Everything the client owes was asked, but a person still has to choose the client: it stays on To review until they do.
  await page.goto('/bookings?tab=to_review');
  await expect(page.locator(`[data-booking-id="${url.split('/').pop()}"]`)).toBeVisible();
  await expect(page.getByTestId('tab-todo')).toBeVisible();
  await page.goto(url);
  await page.locator('input[name=client-name]').fill('Delta Polymers Ltd');
  await page.getByTestId('create-client').click();
  await expect(page.getByTestId('client-chooser')).toHaveCount(0); // the client is set
  await page.goto('/bookings?tab=waiting_client');
  await expect(page.locator(`[data-booking-id="${url.split('/').pop()}"]`)).toBeVisible();
});

test('import clients: choose a file, check the columns, read the report, save; the same file again adds nothing', async ({ page }, info) => {
  const l = lang(info);
  const csv = `Company,CR,Email\nImport ${l} Alpha Trading,I-${l}-1,a@alpha-${l}.example\nImport ${l} Beta Trading,I-${l}-2,\n,I-${l}-3,\n`;
  const file = { name: 'clients.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
  await page.goto('/clients/import');
  await expectDirection(page, l);
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('import-check').click();
  await expect(page.getByTestId('mapping')).toBeVisible();
  await expect(page.locator('select[name=map-name]')).toHaveValue('0'); // guessed from the header
  await expect(page.locator('select[name=map-cr_no]')).toHaveValue('1');
  await page.getByTestId('import-validate').click();
  await expect(page.getByTestId('report-summary')).toContainText('3');
  await expect(page.locator('tr[data-status=skip]')).toHaveCount(1); // the row with no name
  await page.screenshot({ path: `e2e/.results/import-${l}.png`, fullPage: true });
  await page.getByTestId('import-commit').click();
  await expect(page.getByTestId('import-done')).toBeVisible();
  await page.goto('/clients');
  await expect(page.getByTestId('client-row').filter({ hasText: `Import ${l} Alpha Trading` })).toHaveCount(1);
  // The same file again: the report says every row is skipped, so there is nothing to save.
  await page.goto('/clients/import');
  await page.getByTestId('import-file').setInputFiles(file);
  await page.getByTestId('import-check').click();
  await page.getByTestId('import-validate').click();
  await expect(page.locator('tr[data-status=skip]')).toHaveCount(3);
  await expect(page.getByTestId('import-commit')).toHaveCount(0);
});

test('duplicates: the pair with the same CR number is listed first, a person confirms the merge, it is logged, and undo puts it back', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/clients/duplicates');
  await expectDirection(page, l);
  const pair = page.locator('[data-testid=dup-pair]').filter({ hasText: `Dup ${l} Trading Alpha` }).filter({ hasText: `Dup ${l} Trading Omega` });
  await expect(pair).toHaveAttribute('data-kind', 'number');
  expect(await page.locator('[data-testid=dup-pair]').first().getAttribute('data-kind')).toBe('number');
  await pair.getByTestId('merge').click();
  await expect(pair.getByTestId('confirm-merge')).toBeVisible(); // nothing happened yet: it asks first
  await pair.getByTestId('confirm-merge').click();
  await expect(page.locator('[data-testid=dup-pair]').filter({ hasText: `Dup ${l} Trading Alpha` }).filter({ hasText: `Dup ${l} Trading Omega` })).toHaveCount(0);
  const log = page.getByTestId('merge-log').locator('li').filter({ hasText: `Dup ${l} Trading` });
  await expect(log).toHaveCount(1);
  await page.screenshot({ path: `e2e/.results/merge-${l}.png`, fullPage: true });
  await log.getByTestId('undo-merge').click();
  await expect(page.locator('[data-testid=dup-pair]').filter({ hasText: `Dup ${l} Trading Alpha` }).filter({ hasText: `Dup ${l} Trading Omega` })).toHaveCount(1);
});

test('port events: import a CSV, the event waits, a person confirms it, and it is on the shipment timeline', async ({ page }, info) => {
  const l = lang(info), s = state();
  const booking = l === 'en' ? '555100201' : '555100202';
  await page.goto('/tracking/events');
  await expectDirection(page, l);
  await page.getByTestId('events-file').setInputFiles({ name: 'events.csv', mimeType: 'text/csv', buffer: Buffer.from(`Event,Date,Booking\nDischarge,2026-11-12,${booking}\nTeleport,2026-11-12,${booking}\n`) });
  await expect(page.getByTestId('events-message')).toBeVisible();
  await expect(page.getByTestId('events-problems').locator('li')).toHaveCount(1); // the row with an event MARSA does not know
  const ev = page.getByTestId('port-event').filter({ hasText: `TRK-${l.toUpperCase()}-1` });
  await expect(ev).toHaveAttribute('data-kind', 'discharged');
  await page.screenshot({ path: `e2e/.results/port-events-${l}.png`, fullPage: true });
  await ev.getByTestId('confirm-event').click();
  await expect(page.getByTestId('port-event').filter({ hasText: `TRK-${l.toUpperCase()}-1` })).toHaveCount(0);
  await page.goto(`/tracking/shipments/${s.ships[l]}`);
  await expect(page.getByTestId('timeline').locator('li[data-kind=discharged]')).toHaveCount(1);
});

test('a milestone entered by hand: a hold is on the timeline; the same fact again says it is already on record', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/tracking/shipments/${s.ships[l]}`);
  await expectDirection(page, l);
  await page.locator('select[name=kind]').selectOption('customs_held');
  await page.locator('input[name=when]').fill('2026-11-13T09:00');
  await page.locator('input[name=cause]').fill('documents under review');
  await page.getByTestId('add-milestone').click();
  await expect(page.getByTestId('timeline').locator('li[data-kind=customs_held]')).toHaveCount(1);
  await page.getByTestId('add-milestone').click();
  await expect(page.getByTestId('ship-message')).toBeVisible();
  await expect(page.getByTestId('timeline').locator('li[data-kind=customs_held]')).toHaveCount(1); // still one
  await page.screenshot({ path: `e2e/.results/timeline-${l}.png`, fullPage: true });
  // the hold raised an alert, in the person's language
  await page.goto('/tasks?segment=other');
  const row = page.locator('li[data-kind=customs_hold]').first();
  await expect(row).toBeVisible();
  if (l === 'ar') await expect(row).toContainText(/[\u0600-\u06FF]/); else await expect(row).toContainText('Held by customs');
  await page.screenshot({ path: `e2e/.results/alerts-${l}.png`, fullPage: true });
});

test('a pre-notification is prepared and exported as a pack for the port system (nothing is sent)', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/tracking/shipments/${s.ships[l]}`);
  await page.locator('input[name=pre-container]').fill('MSKU1234565');
  await page.locator('input[name=pre-pin]').fill('4455');
  await page.locator('input[name=pre-plate]').fill('TRK 4471');
  await page.locator('input[name=pre-terminal]').fill('Hamad Port');
  await page.getByTestId('prepare-pre').click();
  await expect(page.getByTestId('prenotifications').locator('li[data-status=prepared]')).toHaveCount(1);
  await page.getByTestId('export-pre').click();
  await expect(page.getByTestId('pack')).toContainText('Container: MSKU1234565');
  await expect(page.getByTestId('pack')).toContainText('PIN: 4455');
  await expect(page.getByTestId('prenotifications').locator('li[data-status=exported]')).toHaveCount(1);
});

test('a customer\'s notice channel: WhatsApp needs a valid number, and the choice is kept', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/clients');
  await expectDirection(page, l);
  const row = page.getByTestId('client-row').filter({ hasText: `Notice Client ${l.toUpperCase()}` });
  await row.locator('select[name^="notice-"]').selectOption('whatsapp');
  await row.getByTestId('save-notice').click();
  await expect(row.getByRole('alert')).toBeVisible(); // no number yet
  await row.locator('input[name^=number-]').fill('+974 5551 2345');
  await row.getByTestId('save-notice').click();
  await expect(row.getByTestId('notice-saved')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('client-row').filter({ hasText: `Notice Client ${l.toUpperCase()}` }).locator('select[name^="notice-"]')).toHaveValue('whatsapp');
  await page.screenshot({ path: `e2e/.results/notice-pref-${l}.png`, fullPage: true });
});

test('sanctions: import a list, the party comes up, the shipment is blocked, a named person decides it with a reason, and it is free', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto('/sanctions');
  await expectDirection(page, l);
  if (l === 'en') await expect(page.getByTestId('no-lists')).toBeVisible();
  const csv = `ref,type,name,name_ar,aliases\nSYN-001-${l},individual,${l === 'en' ? 'Quentin Vandermeer Ltd' : 'Unrelated Person'},${l === 'ar' ? 'سامي الفارس' : ''},\nSYN-009,individual,Someone Else Entirely,,\n,,,,\n`;
  await page.getByTestId('upload-file').setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.locator('input[name=name]').fill('Synthetic list');
  await page.locator('input[name=version]').fill('v1');
  await page.locator('input[name=list_date]').fill('2026-11-01');
  await page.getByTestId('upload-preview').click();
  await expect(page.getByTestId('upload-message')).toBeVisible();
  await page.getByTestId('upload-import').click();
  await expect(page.getByTestId('list-row').first()).toBeVisible();
  await expect(page.getByTestId('sanction-hit').first()).toBeVisible(); // the new list was screened against live shipments at once
  await page.screenshot({ path: `e2e/.results/sanctions-${l}.png`, fullPage: true });
  await page.goto(`/shipments/${s.sx[l].shipment}`);
  await expect(page.getByTestId('sanctions-panel')).toHaveAttribute('data-blocked', 'yes');
  await page.screenshot({ path: `e2e/.results/sanctions-shipment-${l}.png`, fullPage: true });
  await page.locator('input[name^=note-]').first().fill('Different person: date of birth does not match.');
  await page.getByTestId('hit-false-positive').first().click();
  await expect(page.getByTestId('sanctions-panel')).toHaveAttribute('data-blocked', 'no');
});

test('customs screen: with no rule uploaded it says "No rule configured"; upload rules and the documents appear; the declaration pack downloads', async ({ page }, info) => {
  const l = lang(info), s = state();
  await page.goto(`/jobs/${s.sx[l].job}`);
  await expect(page.getByTestId('no-rule')).toHaveText('No rule configured');
  await page.goto('/customs-rules');
  await expectDirection(page, l);
  const rules = `hs,direction,regime,documents,permits\n${l === 'en' ? '847130' : '847140'},import,clearance,Commercial invoice|Packing list,Example permit\n`;
  await page.getByTestId('upload-file').setInputFiles({ name: 'rules.csv', mimeType: 'text/csv', buffer: Buffer.from(rules) });
  await page.locator('input[name=name]').fill(`Example rules ${l}`);
  await page.locator('input[name=version]').fill('2026-11');
  await page.getByTestId('upload-import').click();
  await expect(page.getByTestId('rule-set').first()).toBeVisible();
  await page.goto(`/jobs/${s.sx[l].job}`);
  await expect(page.getByTestId('customs-rules')).toContainText('Commercial invoice');
  await expect(page.getByTestId('no-rule')).toHaveCount(0);
  await page.screenshot({ path: `e2e/.results/customs-rules-${l}.png`, fullPage: true });
});

test('rate sheets: read a CSV, map the columns, see the bad row, import it, then build a quote from it on a job', async ({ page }, info) => {
  const l = lang(info), s = state();
  const origin = l === 'en' ? 'Jebel Ali, AE' : 'Shanghai, CN';
  const csv = `Service,POL,POD,Equipment,Rate,Cur,Valid to,Remarks\nFCL,"${origin}",Hamad Port QA,40HC,1500,USD,2027-03-31,sheet ${l}\nXYZ,"${origin}",Hamad Port QA,40HC,1000,USD,2027-03-31,bad mode\n`;
  await page.goto('/rates');
  await expectDirection(page, l);
  await page.getByTestId('rate-file').setInputFiles({ name: `rates-${l}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('rate-read').click();
  await expect(page.locator('select[name="map-amount"]')).toBeVisible();
  await page.getByTestId('rate-check').click();
  await expect(page.getByTestId('rate-report')).toBeVisible();
  await expect(page.getByTestId('rate-skipped').locator('li')).toHaveCount(1); // the bad mode
  await page.locator('input[name="sheet-name"]').fill(`E2E sheet ${l}`);
  await page.locator('input[name="sheet-label"]').fill('2026-11');
  await page.screenshot({ path: `e2e/.results/rates-${l}.png`, fullPage: true });
  await page.getByTestId('rate-import').click();
  await expect(page.getByTestId('rate-message')).toBeVisible();
  await expect(page.getByTestId('rate-sheet').filter({ hasText: `E2E sheet ${l}` })).toHaveCount(1);
  await page.goto(`/jobs/${s.qj[l]}`);
  await page.getByTestId('build-from-sheets').click();
  await expect(page.getByTestId('build-result')).toContainText('E2E Lines');
  await expect(page.getByTestId('build-result')).toContainText('3,000'); // 2 x 1,500
  await expect(page.getByTestId('build-result')).toContainText('incomplete, not cheaper'); // FOB needs destination charges and this sheet has none
  await page.screenshot({ path: `e2e/.results/quote-build-${l}.png`, fullPage: true });
});

test('an emailed air enquiry becomes a quote: the job the mail made, an air weight-break sheet, and the build shows the pieces, the chargeable weight and the rounding', async ({ page }, info) => {
  const l = lang(info), s = state();
  const csv = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../fixtures/rates/sample-air-rates.csv'), 'utf8').replace('made-up rate', `made-up rate ${l}`); // the importer refuses the same file twice, so each language's copy differs
  await page.goto('/rates');
  await expectDirection(page, l);
  await page.getByTestId('rate-file').setInputFiles({ name: `air-rates-${l}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('rate-read').click();
  await expect(page.locator('select[name="map-amount"]')).toBeVisible();
  await page.getByTestId('rate-check').click();
  await expect(page.getByTestId('rate-report')).toBeVisible();
  await page.locator('input[name="sheet-name"]').fill(`E2E air sheet ${l}`);
  await page.locator('input[name="sheet-label"]').fill('2026-11');
  await page.getByTestId('rate-import').click();
  await expect(page.getByTestId('rate-sheet').filter({ hasText: `E2E air sheet ${l}` })).toHaveCount(1);
  await page.goto(`/jobs/${s.aj[l]}`);
  await expectDirection(page, l);
  await page.getByTestId('build-from-sheets').click();
  const res = page.getByTestId('build-result');
  if (l === 'en') {
    // 3 pallets 120x80x100 + 2 cartons 60x50x40 = 3.12 CBM = 520 kg volumetric, above the 500 kg actual; 520 x 3.90 = 2,028 at the 500 kg break
    await expect(res).toContainText('Volume from 5 pieces: 3 x 120 x 80 x 100 cm; 2 x 60 x 50 x 40 cm');
    await expect(res).toContainText('Chargeable weight 520 kg: volumetric');
    await expect(res).toContainText('2,028');
  } else {
    // 3 pallets 120x80x100 = 480 kg volumetric, below the 1,200 kg actual; 1,200 x 3.50 = 4,200 at the 1000 kg break
    await expect(res).toContainText('Chargeable weight 1200 kg: actual');
    await expect(res).toContainText('4,200');
  }
  await page.screenshot({ path: `e2e/.results/air-quote-${l}.png`, fullPage: true });
});

test('margin rules, branding and the archive pages work in both languages', async ({ page }, info) => {
  const l = lang(info);
  await page.goto('/margin-rules');
  await expectDirection(page, l);
  await page.locator('select[name="rule-mode"]').selectOption(l === 'en' ? 'FCL' : 'LCL');
  await page.locator('input[name="rule-pct"]').fill(l === 'en' ? '8' : '9');
  await page.getByTestId('add-rule').click();
  await expect(page.getByTestId('margin-rule').filter({ hasText: l === 'en' ? '8%' : '9%' })).toHaveCount(1);
  await page.goto('/settings/branding');
  await page.locator('input[name="brand-name-ar"]').fill('شركة الاختبار');
  await page.getByTestId('save-branding').click();
  await expect(page.getByTestId('branding-message')).toBeVisible();
  await page.goto('/quotes/archive');
  await expectDirection(page, l);
  await expect(page.getByTestId('archive-stats')).toBeVisible();
  await page.screenshot({ path: `e2e/.results/archive-${l}.png`, fullPage: true });
});
