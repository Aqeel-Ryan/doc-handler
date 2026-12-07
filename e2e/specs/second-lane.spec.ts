import { expect, test, type Page } from '@playwright/test';
import { apiGet, langOf } from './intake-support';
import { lookBack, paneUrl } from './review-support';

async function openRfqOf(page: Page, customer: string) {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  await page.goto(paneUrl(row!.id, 'compare'));   // the lanes and their reviews are on "Compare prices", in the RFQ's pane (round 3.2)
  await expect(page.getByTestId('review-price-page').or(page.getByTestId('check-request-page'))).toBeVisible();   // no price yet: still "Check the request", where the lanes and their reviews are too
  return row!.id;
}

/** Types a place and settles it: a sure match is taken as it is; when the field is in doubt, the first suggestion is clicked. */
async function placeIn(page: Page, name: string, text: string) {
  const field = page.getByTestId(`place-${name}`);
  await field.locator(`input[name="${name}"]`).fill(text);
  await field.locator(`input[name="${name}"]`).blur();
  const settled = field.locator(`[data-testid="${name}-known"], [data-testid="${name}-assumed"], [data-testid="place-option"]`).first();
  await expect(settled).toBeVisible();
  if (await field.getByTestId('place-option').count()) await field.getByTestId('place-option').first().click();
  await expect(field.locator(`[data-testid="${name}-known"], [data-testid="${name}-assumed"]`).first()).toBeVisible();
}

test.describe.serial('the second-lane review and the second lane', () => {
  test('the review card shows the partner\'s own words and both answers; "no, one lane is enough" is recorded with who and when, and can be changed until a quotation is sent', async ({ page }, info) => {
    const lang = langOf(info);
    const id = await openRfqOf(page, `Review Stops One ${lang}`);
    const card = page.getByTestId('lane-review');
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-kind', 'price_stops_short');
    await expect(card).toContainText('Jebel Ali');
    await expect(card.getByTestId('review-evidence')).toContainText('Rate to Jebel Ali only');
    await expect(card.getByTestId('review-one-lane')).toBeVisible();
    await expect(card.getByTestId('review-add-lane')).toBeVisible();
    await card.getByTestId('review-one-lane').click();
    const done = page.getByTestId('review-answered');
    await expect(done).toBeVisible();
    await expect(done).toHaveAttribute('data-answer', 'one_lane_enough');
    await expect(done).toContainText('Sara Coordinator');
    await expect(page.getByTestId('lane-review')).toHaveCount(0);
    expect((await apiGet<{ reviews: Array<{ state: string; answer: string; answeredByName: string }> }>(page, `/rfqs/${id}/lanes-review`)).reviews[0]).toMatchObject({ state: 'answered', answer: 'one_lane_enough', answeredByName: 'Sara Coordinator' });
    // change my answer: the card is open again
    await done.getByTestId('review-change').click();
    await expect(page.getByTestId('lane-review')).toBeVisible();
    await expect(page.getByTestId('review-answered')).toHaveCount(0);
  });

  test('an RFQ with an open review needs its person: it is under "Needs me" (decision 62, in place of the board\'s mark and To do)', async ({ page }, info) => {
    const lang = langOf(info);
    const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
    const row = list.items.find((r) => r.customer === `Review Stops One ${lang}`)!;
    const work = (await apiGet<{ items: Array<{ work: { needsMe: boolean } }> }>(page, `/inbox/work?ids=${row.id}`)).items[0]!.work;
    expect(work.needsMe).toBe(true);
    await page.goto('/inbox?folder=needs_me');
    let r = page.locator(`[data-testid="smart-row"][data-rfq-id="${row.id}"]`);
    for (let i = 0; i < 10 && !(await r.count()) && (await page.getByTestId('smart-more').count()); i++) { await page.getByTestId('smart-more').click(); await page.waitForTimeout(500); r = page.locator(`[data-testid="smart-row"][data-rfq-id="${row.id}"]`); }
    await expect(r).toHaveCount(1);
    await expect(r.getByTestId('row-tag')).toHaveAttribute('data-needs-me', '');
  });

  test('"Yes, add a lane" opens the add-lane form with "from" pre-filled with the place the rate stops at; the lane is added by hand and joins; then it can be removed', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Review Stops Add ${lang}`);
    await page.getByTestId('review-add-lane').click();
    const form = page.getByTestId('add-lane-form');
    await expect(form).toBeVisible();
    await expect(form.getByTestId('place-lane2From')).toContainText('Jebel Ali');          // pre-filled, not created
    await expect(page.getByTestId('lane-2')).toHaveCount(0);
    await form.getByTestId('mode-FTL').click();
    await placeIn(page, 'lane2Dest', 'Doha');
    await form.locator('input[name="eq-trucks"]').fill('1');
    await expect(form.getByTestId('first-lane-follows')).toBeVisible();                       // lane 1 will end at Jebel Ali too
    await form.getByTestId('add-lane-save').click();
    await expect(page.getByTestId('lane-2')).toBeVisible();
    await expect(page.getByTestId('lane-2')).toContainText('Doha');
    await expect(page.getByTestId('lane')).toContainText('Jebel Ali');                        // the lanes join
    await expect(page.getByTestId('review-answered')).toHaveAttribute('data-answer', 'add_lane');
    await expect(page.getByTestId('add-second-lane')).toHaveCount(0);                         // two lanes at most
    // remove it again
    await page.getByTestId('remove-second-lane').click();
    await page.getByTestId('remove-yes').click();
    await expect(page.getByTestId('lane-2')).toHaveCount(0);
    await expect(page.getByTestId('second-lane-needed')).toBeVisible();                       // "You said a second lane is needed: add it"
  });

  test('the customer\'s own words raise a review that does not make a lane; the add form locks "from" to where lane 1 ends until it is unlocked', async ({ page }, info) => {
    const lang = langOf(info);
    await openRfqOf(page, `Review Leg ${lang}`);
    const card = page.getByTestId('lane-review');
    await expect(card).toHaveAttribute('data-kind', 'customer_named_second_leg');
    await expect(card.getByTestId('review-evidence')).toContainText('then truck to Doha');
    await expect(page.getByTestId('lane-2')).toHaveCount(0);
    await page.getByTestId('add-second-lane').click();
    const form = page.getByTestId('add-lane-form');
    await expect(form.getByTestId('from-locked')).toContainText('QAHMD');
    await form.getByTestId('unlock-from').click();
    await expect(form.getByTestId('place-lane2From')).toBeVisible();
    await form.getByRole('button', { name: /Cancel|إلغاء/ }).click();
    await card.getByTestId('review-one-lane').click();
    // answered, the request needs nothing more: the pane moves on to the partners' step; the answer stays on "Check the request"
    await expect(page.getByTestId('review-answered').or(page.getByTestId('pane-ask-partners'))).toBeVisible();
    if (await page.getByTestId('pane-ask-partners').count()) await lookBack(page, 'check_request');
    await expect(page.getByTestId('review-answered')).toBeVisible();
    await expect(page.getByTestId('lane-2')).toHaveCount(0);
  });
});
