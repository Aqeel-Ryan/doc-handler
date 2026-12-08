import { expect, type Page } from '@playwright/test';
import { apiGet, apiSend } from './intake-support';
import { expectNoSidewaysScroll, type Lang } from './support';
import { COMMON_MAILBOX, deliver, sendOne, type MailIn, type OutMail } from './journey-support';

/**
 * Helpers for the review screens spec (review-screens.spec.ts). Copied from journeys.spec.ts (not imported from a spec): the words, the customer's enquiry, the two screens, "Looks right",
 * and the set-up steps that are not what the test is about (a partner's typed price, the comparison and the choice) done through the real API as the signed-in person.
 */
export const SEAWAY = { name: 'E2E Seaway Lines', email: 'rates@e2e-seaway.test' };
export const tag = (lang: Lang) => `${lang}${Date.now().toString(36).slice(-5)}`;
export const isAr = (lang: Lang) => lang === 'ar';
/** Words as the page shows them in each language. */
export const say = (lang: Lang, en: string, arText: string) => (isAr(lang) ? arText : en);

/** A customer's enquiry for one 40HC, Shanghai to Hamad, FOB (the customer is the buyer: a freight-only price leaves the destination charges unpriced). */
export const enquiry = (lang: Lang, more = '') => (isAr(lang)
  ? `السادة المحترمون،\nنرجو تسعير حاوية واحدة 40HC من شنغهاي إلى حمد.\nالبضاعة: بلاط سيراميك، 18 طن، FOB.\n${more}\nمع التحية،\nأحمد صالح`
  : `Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 18 tons. FOB.\n${more}\nRegards,\nAhmed Saleh`);

export interface MadeRfq { id: string; reference: string; customerMail: string; customer: string }

/** A mail from a new customer to the common mailbox becomes an RFQ through the real intake; the signed-in person claims it (as a coordinator does) so that it is theirs to work. */
export async function mailRfq(page: Page, lang: Lang, t: string, o: { more?: string; subject?: string; customerMail?: string; claim?: boolean; /** the whole enquiry text (another destination) */ text?: string } = {}): Promise<MadeRfq> {
  const customerMail = o.customerMail ?? `ahmed@brightline-${t}.test`;
  const arrived = await deliver(COMMON_MAILBOX, { from: customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: o.subject ?? `RFQ Shanghai to Hamad ${t}`, text: o.text ?? enquiry(lang, o.more ?? '') } as MailIn);
  expect(arrived.outcome, arrived.reason).toBe('rfq');
  const id = arrived.rfqId!;
  if (o.claim !== false) await apiSend(page, 'POST', `/rfqs/${id}/claim`);
  const d = await apiGet<{ rfq: { customer: { name: string } | null } }>(page, `/rfqs/${id}`);
  return { id, reference: arrived.reference!, customerMail, customer: d.rfq.customer?.name ?? '' };
}

/** The two review steps (decision 23), now in the inbox's right pane (decisions 60 to 63): `/inbox?rfq=<id>&step=check_request|compare`, the same mail screen. "check" is the first step; "price" is the compare step
 * (or the current step when the work has not reached it yet; the pane never opens a later step). */
export const paneUrl = (id: string, step?: string) => `/inbox?rfq=${id}${step ? `&step=${step}` : ''}`;
export async function toScreen(page: Page, id: string, which: 'check' | 'price') {
  // "price" asks for "Set the price": the options, the answers and the quotation draft together, as the old "Review the price" showed them. The pane opens the RFQ's current step when the work is not that
  // far yet: "Compare prices" (the same options and answers), or still "Ask the partners" while a request is unsent.
  await page.goto(paneUrl(id, which === 'check' ? 'check_request' : 'price_quotation'));
  await expect(page.getByTestId('rfq-pane')).toBeVisible();
  await expect(which === 'check' ? page.getByTestId('check-request-page') : page.getByTestId('review-price-page').or(page.getByTestId('pane-ask-partners'))).toBeVisible();
}

/** Opens a seeded RFQ by its customer's name, in the pane: on "Check the request", on "Review the price" (compare), or the read-only details page ("rfq"). Returns its id. */
export async function openRfqOf(page: Page, customer: string, which: 'check' | 'price' | 'rfq' = 'price'): Promise<string> {
  const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
  const row = list.items.find((r) => r.customer === customer);
  expect(row, `the seed holds an RFQ for ${customer}`).toBeTruthy();
  if (which === 'rfq') {
    await page.goto(`/rfqs/${row!.id}`);
    await expect(page.getByTestId('rfq-page')).toBeVisible();
  } else await toScreen(page, row!.id, which);
  return row!.id;
}

/** The end of every test: still in the person's language and direction, and nothing scrolls sideways. */
export async function finish(page: Page, lang: Lang) {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', isAr(lang) ? 'rtl' : 'ltr');
  await expectNoSidewaysScroll(page);
}

/**
 * "Check the request": the customer's name (from the mail: "not confirmed") and the address, answered by the person with a tick; nothing posts yet. `askPartners` / `looksRight` posts them with the one button.
 * Where the partners were asked already, `saveAnswers` posts the ticks without asking again.
 */
export async function tickName(page: Page, lang: Lang) {
  await expect(page.getByTestId('name-confirm')).toContainText(say(lang, 'Customer name not confirmed', 'اسم العميل غير مؤكد'));
  await page.getByTestId('name-ok').check();
}
export async function tickAddress(page: Page) { await page.getByTestId('address-ok').check(); }
/** The person presses "Save these answers" (the partners were asked before): the ticks are posted and the notices go. */
export async function saveAnswers(page: Page) {
  await page.getByTestId('check-save').click();
  await expect(page.getByTestId('check-save')).toHaveCount(0);
}
/** The name ticked and posted on a screen where the partners were asked already. */
export async function confirmName(page: Page, lang: Lang) {
  await tickName(page, lang);
  await saveAnswers(page);
  await expect(page.getByTestId('name-confirm')).toHaveCount(0);
}
/** On "Check the request": the notices of this RFQ that wait for an answer are ticked (name, address), then "Looks right, ask the partners": the drafts are made (nothing is sent). */
export async function looksRight(page: Page, lang: Lang) {
  if (await page.getByTestId('name-ok').count()) await page.getByTestId('name-ok').check();
  if (await page.getByTestId('address-ok').count()) await page.getByTestId('address-ok').check();
  await page.getByTestId('looks-right').click();
  await expect(page.getByTestId('asked-partners')).toBeVisible();
  await expect(page.getByTestId('sourcing').getByTestId('sourcing-no-send')).toContainText(say(lang, 'one goes only when you press Send on it', 'لا يُرسل أيّ منها إلا حين تضغطون'));
}

/** On "Check the request": ONE "Looks right" press (with the name and address ticked) makes the drafts; the one to `partner` is read and sent with one press (the others stay drafts). */
export async function askPartners(page: Page, lang: Lang, partner: { name: string; email: string }): Promise<OutMail> {
  await looksRight(page, lang);
  const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${partner.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
  await expect(draft).toHaveCount(1);
  const sent = await sendOne(() => draft.getByTestId('sdraft-send').click(), () => expect(draft).toHaveCount(0), partner.email);
  await expect(page.locator(`[data-testid="sourcing-draft"][data-partner="${partner.name}"]`).last()).toContainText(say(lang, 'Sent', 'أُرسلت'));
  return sent;
}

/** A partner's price typed in (a phone call), through the API: USD 1,000 per 40HC, freight only unless `covers` says more. */
export async function handQuote(page: Page, rfqId: string, partnerName: string, o: { amount?: number; covers?: { origin: boolean; freight: boolean; destination: boolean }; coverageText?: string } = {}) {
  // the comparison opens once the partners were asked ("Looks right" makes the drafts and moves the RFQ to sourcing): done here as the button does it, when the test did not press it
  const sourcing = await apiGet<{ requests?: unknown[] }>(page, `/rfqs/${rfqId}/sourcing`);
  if (!sourcing.requests?.length) await apiSend(page, 'POST', `/rfqs/${rfqId}/sourcing/start`, {});
  const partners = await apiGet<{ items: Array<{ id: string; name: string }> }>(page, '/partners');
  const partner = partners.items.find((p) => p.name === partnerName);
  expect(partner, `the seed holds the partner ${partnerName}`).toBeTruthy();
  await apiSend(page, 'POST', `/rfqs/${rfqId}/sourcing/quotes`, {
    partnerId: partner!.id, currency: 'USD', unit_amount: o.amount ?? 1000, unit: 'per_container', transit_days: 25, valid_until: '2099-12-31', routing: 'direct',
    ...(o.covers ? { covers: o.covers } : {}), ...(o.coverageText ? { coverage: { from: 'port', to: 'port', covers_to: null, text: o.coverageText } } : {}),
  });
}

/** The comparison, built and read through the API (what "Review the price" opens by itself): the option of `partnerName`. */
export async function optionOf(page: Page, rfqId: string, partnerName: string) {
  const cmp = await apiSend<{ options: Array<{ id: string; partners: string[]; unpriced: Array<{ component: string }>; coverageQuestion: { questions: unknown[] } }> }>(page, 'POST', `/rfqs/${rfqId}/compare/open`);
  const o = cmp.options.find((x) => x.partners.includes(partnerName));
  expect(o, `an option of ${partnerName}`).toBeTruthy();
  return o!;
}

/** Picks the option of `partner` (the first one when none is named) on "Review the price" and answers what the screen asks about it: Yes to each coverage question, a tick on everything the option does not price. Nothing is pressed after. */
export async function answerOption(page: Page, partner?: string) {
  const row = partner ? page.locator(`[data-testid="option-row"][data-partner="${partner}"]`).first() : page.getByTestId('option-row').first();
  await expect(row).toBeVisible();
  await row.getByTestId('choose').check();
  await expect(page.getByTestId('review-form')).toBeVisible();
  for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
  for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
  for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
}

/**
 * On "Review the price": the person picks the option of `partner`, answers what the screen asks about it, picks the language and presses the ONE button: the quotation draft is made at the markup the field starts
 * with (the suggested one). Returns once the draft is on the screen.
 */
export async function reviewPriceUi(page: Page, lang: Lang, o: { partner?: string; language?: 'en' | 'ar' | 'both'; markup?: string } = {}) {
  await answerOption(page, o.partner);
  if (o.markup) await page.getByTestId('margin-input').fill(o.markup);
  const language = o.language ?? (isAr(lang) ? 'ar' : undefined);
  if (language) await page.getByTestId('quotation-language').selectOption(language);
  await page.getByTestId('quotation-make').click();
  await expect(page.getByTestId('quotation-summary')).toBeVisible();
  await expect(page.getByTestId('draft-send').or(page.getByTestId('draft-waiting-approval'))).toBeVisible();
}

/** The figures of a partner's image ticked as checked, the coverage question answered, what is not priced ticked, and the one button pressed (the server may still ask a question the screen did not show: it is answered and the button pressed again). */
export async function makeWithImage(page: Page) {
  await page.getByTestId('image-confirm').first().check();
  for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
  for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
  for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
  await page.getByTestId('quotation-make').click();
  const refused = page.getByTestId('refusal-option');
  await expect(refused.or(page.getByTestId('quotation-summary'))).toBeVisible();
  if (await refused.count()) {
    for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
    await page.getByTestId('quotation-make').click();
  }
  await expect(page.getByTestId('quotation-summary')).toBeVisible();
}

/** The pane moved on after an act (decision 60: the next step, "Send the quotation" after the one button): the person looks back at an earlier step on the rail, here "Set the price" (the options and the draft). */
export async function lookBack(page: Page, step = 'price_quotation') {
  await expect(page.getByTestId('rfq-pane')).not.toHaveAttribute('data-current', step);   // the work has moved past it (the pane follows the work; a look back stays put)
  await page.getByTestId(`pane-step-${step}`).click();
  await expect(page.getByTestId('rfq-pane')).toHaveAttribute('data-step', step);
}
