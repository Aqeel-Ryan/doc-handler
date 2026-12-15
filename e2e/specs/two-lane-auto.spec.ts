import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiGet, apiSend, langOf } from './intake-support';
import { COMMON_MAILBOX, deliver } from './journey-support';
import { paneUrl, tag } from './review-support';

// Decision 7 (15 Dec 2026): a mail that states both legs plainly makes both lanes, with their modes and no review; decision 84: what partners charge where the lanes join is in the price.
// Screenshots go to SHOT_DIR when it is set (docs/records/change-2026-12-15/screens), so the change can be looked at later.
const SHOTS = process.env.SHOT_DIR;
let LANG = 'en';
async function shot(page: Page, name: string, of?: Locator) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${name}-${LANG}.png`);
  if (of) { await of.scrollIntoViewIfNeeded(); await of.screenshot({ path: file }); } else await page.screenshot({ path: file, fullPage: false });
}

const MAIL = (extra = '') => `Good morning,\n\nWe have one 40' open top of generator spares and enclosures, about 22 tons, loading in Hamburg. The plan is to go by sea to Jebel Ali and then truck it across the border to our yard in Doha, as there is no suitable vessel to Hamad until February. Can you quote the whole door-to-door movement, or give us sea and road separately if easier? Cargo ready 20 January, terms FCA Hamburg.${extra}\n\nRegards,\nAnil`;

test.describe.serial('two lanes made from the customer\'s own words', () => {
  let id = '';
  test.beforeEach(async ({ page: _page }, info) => { LANG = langOf(info); });

  test('the mail makes both lanes with their modes, asks no second-lane question, and the pane shows the whole journey', async ({ page }, info) => {
    const t = tag(langOf(info));
    const arrived = await deliver(COMMON_MAILBOX, { from: `anil@generators-${t}.test`, fromName: 'Anil Kumar', to: [COMMON_MAILBOX], subject: 'Hamburg to Doha project cargo', text: MAIL() });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    id = arrived.rfqId!;
    await apiSend(page, 'POST', `/rfqs/${id}/claim`);
    const lanes = (await apiGet<{ lanes: Array<{ seq: number; mode: string; origin: unknown; dest: unknown }> }>(page, `/rfqs/${id}`)).lanes;
    const has = (place: unknown, word: string) => JSON.stringify(place).includes(word);
    expect(lanes.map((l) => [l.seq, l.mode])).toEqual([[1, 'FCL'], [2, 'FTL']]);
    expect([has(lanes[0]!.origin, 'Hamburg'), has(lanes[0]!.dest, 'Jebel Ali'), has(lanes[1]!.origin, 'Jebel Ali'), has(lanes[1]!.dest, 'Doha')]).toEqual([true, true, true, true]);
    await page.goto(paneUrl(id, 'check_request'));
    await expect(page.getByTestId('check-request-page')).toBeVisible();
    await expect(page.getByTestId('lane-review')).toHaveCount(0);
    await expect(page.getByTestId('lanes')).toBeVisible();
    await shot(page, '01-check-request-two-lanes');
    await shot(page, '01b-lanes-card', page.getByTestId('lanes'));
  });

  test('the partner request asks for the charges where the lanes join, and a partner price with a transfer charge raises the freight by it', async ({ page }) => {
    const listed = await apiGet<unknown>(page, '/partners');
    const all = (Array.isArray(listed) ? listed : ((listed as { items?: unknown[]; partners?: unknown[] }).items ?? (listed as { partners?: unknown[] }).partners ?? [])) as Array<{ id: string; name: string }>;
    const partners = all.slice(0, 2);
    expect(partners.length).toBeGreaterThan(1);
    await apiSend(page, 'POST', `/rfqs/${id}/sourcing/start`, { partnerIds: partners.map((p) => p.id) });
    const src = await apiGet<{ requests: Array<{ body: string; subject: string }> }>(page, `/rfqs/${id}/sourcing`);
    const bodies = src.requests.map((r) => r.body).join('\n----\n');
    expect(bodies).toMatch(/charges at Jebel Ali/i);
    fs.mkdirSync(SHOTS ?? '.', { recursive: true });
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, `02-partner-request-text-${LANG}.txt`), src.requests.map((r) => `${r.subject}\n\n${r.body}`).join('\n\n=========\n\n'));
    await page.goto(paneUrl(id));
    await expect(page.getByTestId('deadline')).toBeVisible();
    await shot(page, '02-partner-requests');
    // two prices typed by hand, one per lane; each lists its charge at Jebel Ali
    const lane = (await apiGet<{ lanes: Array<{ id: string; seq: number }> }>(page, `/rfqs/${id}/sourcing`)).lanes;
    const [l1, l2] = [lane.find((l) => l.seq === 1)!.id, lane.find((l) => l.seq === 2)!.id];
    const base = { unit: 'lump_sum', transit_days: 20, valid_until: '2099-01-01' };
    await apiSend(page, 'POST', `/rfqs/${id}/sourcing/quotes`, { ...base, partnerId: partners[0]!.id, laneIds: [l1], currency: 'USD', unit_amount: 1200, hand_charges: [{ section: 'destination', label: 'Terminal handling', amount: 80, currency: 'USD' }] });
    await apiSend(page, 'POST', `/rfqs/${id}/sourcing/quotes`, { ...base, partnerId: partners[1]!.id, laneIds: [l2], currency: 'USD', unit_amount: 400, hand_charges: [{ section: 'origin', label: 'Border transfer fee', amount: 55, currency: 'USD' }, { section: 'destination', label: 'Unloading', amount: 90, currency: 'USD' }] });
    await apiSend(page, 'POST', `/rfqs/${id}/compare/run`, {});
    const view = await apiGet<{ options: Array<{ price: number | null; components: { freight: { amount: number | null; join?: number } } }> }>(page, `/rfqs/${id}/compare`);
    expect(view.options).toHaveLength(1);
    expect(view.options[0]!.components.freight.join).toBe(135);
    await page.goto(paneUrl(id, 'compare'));
    await expect(page.getByTestId('compare-table')).toBeVisible();
    await expect(page.getByTestId('part-join')).toContainText('135');
    await shot(page, '03-compare-with-transfer-charges');
    await shot(page, '03b-compare-what-is-priced', page.getByTestId('option-row').first());
  });

  test('removing the second lane puts lane 1 back to where the journey ends', async ({ page }) => {
    const detail = await apiGet<{ lanes: Array<{ id: string; seq: number }> }>(page, `/rfqs/${id}`);
    await apiSend(page, 'DELETE', `/rfqs/${id}/lanes/${detail.lanes.find((l) => l.seq === 2)!.id}`);
    const after = await apiGet<{ lanes: Array<{ seq: number; dest: unknown }> }>(page, `/rfqs/${id}`);
    expect(after.lanes).toHaveLength(1);
    expect(JSON.stringify(after.lanes[0]!.dest)).toContain('Doha');
  });

  test('a pasted request shows the second lane on the form, with one click to remove it', async ({ page }) => {
    await page.goto('/rfqs/new');
    await page.getByTestId('paste-box').fill(`Please quote Gulf Generators, contact Anil. ${MAIL().replace('Good morning,\n\n', '')}`);
    await page.getByTestId('paste-read').click();
    await expect(page.getByTestId('second-lane-read')).toBeVisible();
    await expect(page.getByTestId('second-lane-read')).toBeVisible();
    await shot(page, '04-paste-form-second-lane', page.locator('#lane-h').locator('xpath=ancestor::section[1]'));
    await page.getByTestId('second-lane-remove').click();
    await expect(page.getByTestId('second-lane-read')).toHaveCount(0);
  });
});
