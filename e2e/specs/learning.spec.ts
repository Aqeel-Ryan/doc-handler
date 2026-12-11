import { isBlank } from '@spot/kernel';
import { expect, test } from '@playwright/test';
import { asPerson } from './roles';
import { apiGet, apiSend, langOf, makeRfq, unique } from './intake-support';
import { say, toScreen } from './review-support';

// LEARNING, THE SUGGESTED STAGE (decision 46), in English first (decision 52): after 3 agreeing reviews from 2 different RFQs a place word is shown already filled in on "Check the request", marked "recommended, from 3
// earlier reviews" (a text mark, not colour alone), with an Edit button and the count; the screen's own button ("Looks right") accepts it; editing it is a correction that resets the entry. The Owner's list
// ("What Spot has learned") has Revoke and "Pause all learning". Set-up that is not what the test is about (the earlier reviews) goes through the real API as the signed-in person.

test.describe('learning: the suggested stage', () => {
  test.describe.configure({ timeout: 300_000, mode: 'serial' });
  test.beforeEach(async ({ page: _p }, info) => { test.skip(info.project.name === 'ar', 'English first (decision 52): the Arabic strings are covered by the parity test'); });

  const phrase = unique('Zorbtown Quay');
  type Rfq = { id: string };
  const confirm = (page: import('@playwright/test').Page, rfq: Rfq, locode = 'QAHMD') => apiSend(page, 'POST', `/rfqs/${rfq.id}/places/confirm`, { written: phrase, locode });
  const entryId = async (page: import('@playwright/test').Page) => (await apiGet<{ entries: Array<{ id: string; shown: string | null }> }>(page, '/learning/entries')).entries.find((e) => e.shown === phrase)?.id ?? '';
  /** An RFQ with this written destination (no code), whose origin and address are settled, so that "Looks right" has nothing else to refuse. */
  async function readyRfq(page: import('@playwright/test').Page): Promise<Rfq> {
    const r = await makeRfq(page, { dest: phrase });
    await apiSend(page, 'PATCH', `/rfqs/${r.id}`, { lane: { originText: 'Shanghai', originLocode: 'CNSHA' } });
    await apiSend(page, 'POST', `/rfqs/${r.id}/customer-address/confirm`);
    return r;
  }
  /** A new RFQ whose blind check does not withhold the entry (one use in ten is left empty on purpose). */
  async function rfqNotBlank(page: import('@playwright/test').Page, id: string): Promise<Rfq> {
    for (let i = 0; i < 100; i++) { const r = await readyRfq(page); if (!isBlank(id, r.id)) return r; }
    throw new Error('no RFQ');
  }

  test('three agreeing reviews from two RFQs: the place is shown recommended, with the mark, the count and Edit; "Looks right" accepts it; an edit is a correction', async ({ page }) => {
    const one = await readyRfq(page), two = await readyRfq(page), three = await readyRfq(page);
    await confirm(page, one); await confirm(page, one);   // one RFQ counts once
    await confirm(page, two);
    // two agreeing reviews: nothing yet
    const early = await readyRfq(page);
    await toScreen(page, early.id, 'check');
    await expect(page.getByTestId('recommended')).toHaveCount(0);
    await confirm(page, three);   // the third agreeing review, from a third RFQ
    const id = await entryId(page);
    expect(id).not.toBe('');

    const shown = await rfqNotBlank(page, id);
    await toScreen(page, shown.id, 'check');
    const box = page.getByTestId('recommended');
    await expect(box).toBeVisible();
    await expect(box).toHaveAttribute('data-shown-recorded', 'true');   // the screen reported what it drew: only then can the button accept it
    await expect(page.getByTestId('recommended-count')).toHaveText('1 field is recommended from earlier reviews');
    const item = box.getByTestId('recommended-item');
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId('recommended-mark')).toContainText('Recommended, from 3 earlier reviews');   // a text mark: not colour alone
    await expect(item.getByTestId('recommended-value')).toContainText('QAHMD');
    await expect(item.getByTestId('recommended-edit')).toBeVisible();
    await expect(item).toHaveCSS('border-top-style', 'dashed');
    // nothing is confirmed by being shown: the lane still has no code
    expect((await apiGet<{ lanes: Array<{ dest: { locode: string | null } }> }>(page, `/rfqs/${shown.id}`)).lanes[0]!.dest.locode).toBeNull();

    // the screen's own button accepts what is shown (no confirm click per field)
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    expect((await apiGet<{ lanes: Array<{ dest: { locode: string | null } }> }>(page, `/rfqs/${shown.id}`)).lanes[0]!.dest.locode).toBe('QAHMD');
    const acc = await apiGet<{ rows: Array<{ kind: string; acceptedAsShown?: number }> }>(page, '/reports/accuracy');
    expect(acc.rows.find((r) => r.kind === 'place')!.acceptedAsShown).toBeGreaterThanOrEqual(1);

    // a recommended value that is edited is a correction: the entry goes back to learning, and nothing is recommended for the same words any more
    const edited = await rfqNotBlank(page, id);
    await toScreen(page, edited.id, 'check');
    await expect(page.getByTestId('recommended-item')).toHaveCount(1);
    await expect(page.getByTestId('recommended')).toHaveAttribute('data-shown-recorded', 'true');
    await page.getByTestId('recommended-edit').click();   // takes the person to the RFQ's edit form
    await page.waitForURL(new RegExp(`rfq=${edited.id}.*#edit-h$`));   // the edit form under the same step of the pane (round 3.2)
    await confirm(page, edited, 'QADOH');   // the place the person picks there is another one
    const after = (await apiGet<{ entries: Array<{ shown: string | null; state: string; corrections: number; value: unknown }> }>(page, '/learning/entries')).entries.find((e) => e.shown === phrase)!;
    expect(after).toMatchObject({ state: 'learning', corrections: 1, value: 'QADOH' });
    await toScreen(page, edited.id, 'check');
    await expect(page.getByTestId('recommended')).toHaveCount(0);
    const next = await readyRfq(page);
    await toScreen(page, next.id, 'check');
    await expect(page.getByTestId('recommended')).toHaveCount(0);
  });

  test('the Owner\'s list: the entry is there with its value and counts; Revoke stops it; Pause all learning stops everything and says so', async ({ browser }, info) => {
    const { ctx, page } = await asPerson(browser, 'owner', info);
    try {
      await page.goto('/settings/learning');
      await expect(page.getByTestId('learning-page')).toBeVisible();
      const row = page.locator('[data-testid="learning-row"]').filter({ hasText: phrase });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('QADOH');
      await expect(row).toContainText('Places');
      // every kind's switch is OFF until the Owner turns it on
      for (const sw of await page.getByTestId('learning-switches').getByRole('checkbox').all()) await expect(sw).not.toBeChecked();
      // pause: the note shows, the entries are untouched
      await expect(page.getByTestId('learning-paused-note')).toHaveCount(0);
      await page.getByTestId('learning-pause').click();   // the server holds the state: the box follows the page's refresh
      await expect(page.getByTestId('learning-paused-note')).toBeVisible();
      await expect(page.getByTestId('learning-pause')).toBeChecked();
      await page.getByTestId('learning-pause').click();
      await expect(page.getByTestId('learning-pause')).not.toBeChecked();
      await expect(page.getByTestId('learning-paused-note')).toHaveCount(0);
      // revoke
      await row.getByTestId('learning-revoke').click();
      await expect(row.getByTestId('learning-state')).toHaveText('Revoked');
      await expect(row.getByTestId('learning-revoke')).toHaveCount(0);
    } finally { await ctx.close(); }
  });

  test('the Admin has no such page, and a coordinator sees the list but not the Owner\'s controls', async ({ browser, page }, info) => {
    const admin = await asPerson(browser, 'admin', info);
    try {
      const r = await admin.page.goto('/settings/learning');
      expect(r?.status()).toBe(404);
    } finally { await admin.ctx.close(); }
    await page.goto('/settings/learning');
    await expect(page.getByTestId('learning-list')).toBeVisible();
    await expect(page.getByTestId('learning-controls')).toHaveCount(0);
  });
});

// LEARNING.md section 8, test 16 (round 3.5): "From N earlier reviews" and "Stop recommending this" (plan 3.9 "Undo and stop doing this") on the pane's "Check the request" step, IN BOTH LANGUAGES: the stop asks
// once more, revokes the entry (the Owner's list then says Revoked), and the field is no longer recommended on this RFQ or the next.
test.describe('learning: stop recommending this, from the RFQ\'s step', () => {
  test.describe.configure({ timeout: 300_000, mode: 'serial' });
  test('a recommended place carries its count; Stop asks once more, then the entry is revoked and nothing is recommended any more', async ({ page }, info) => {
    const lang = langOf(info);
    const phrase = unique(`Quorvel Wharf ${lang}`);
    const ready = async () => {
      const r = await makeRfq(page, { dest: phrase });
      await apiSend(page, 'PATCH', `/rfqs/${r.id}`, { lane: { originText: 'Shanghai', originLocode: 'CNSHA' } });
      await apiSend(page, 'POST', `/rfqs/${r.id}/customer-address/confirm`);
      return r;
    };
    for (let i = 0; i < 3; i++) { const r = await ready(); await apiSend(page, 'POST', `/rfqs/${r.id}/places/confirm`, { written: phrase, locode: 'QAHMD' }); }
    const id = (await apiGet<{ entries: Array<{ id: string; shown: string | null }> }>(page, '/learning/entries')).entries.find((e) => e.shown === phrase)!.id;
    let rfq = await ready(); while (isBlank(id, rfq.id)) rfq = await ready();
    await toScreen(page, rfq.id, 'check');
    const item = page.getByTestId('recommended-item');
    await expect(item).toHaveCount(1);
    await expect(item.getByTestId('recommended-mark')).toContainText(say(lang, 'Recommended, from 3 earlier reviews', 'موصى به، بناءً على مراجعات سابقة (العدد: 3)'));
    await item.getByTestId('recommended-stop').click();
    await expect(item.getByTestId('recommended-stop-ask')).toContainText(say(lang, 'Spot will not recommend this again, for anyone.', 'لن يوصي Spot بهذا مرة أخرى لأي أحد.'));
    await item.getByTestId('recommended-stop-no').click();   // kept: nothing changed
    await expect(item.getByTestId('recommended-stop-ask')).toHaveCount(0);
    await item.getByTestId('recommended-stop').click();
    await item.getByTestId('recommended-stop-yes').click();
    await expect(page.getByTestId('recommended-item')).toHaveCount(0);
    const e = (await apiGet<{ entries: Array<{ id: string; state: string }> }>(page, '/learning/entries')).entries.find((x) => x.id === id)!;
    expect(e.state).toBe('revoked');
    // the lane was not given the place: the person answers it
    expect((await apiGet<{ lanes: Array<{ dest: { locode: string | null } }> }>(page, `/rfqs/${rfq.id}`)).lanes[0]!.dest.locode).toBeNull();
    const next = await ready();
    await toScreen(page, next.id, 'check');
    await expect(page.getByTestId('recommended-item')).toHaveCount(0);
  });
});
