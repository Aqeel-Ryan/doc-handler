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
export async function mailRfq(page: Page, lang: Lang, t: string, o: { more?: string; subject?: string; customerMail?: string; claim?: boolean } = {}): Promise<MadeRfq> {
  const customerMail = o.customerMail ?? `ahmed@brightline-${t}.test`;
  const arrived = await deliver(COMMON_MAILBOX, { from: customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: o.subject ?? `RFQ Shanghai to Hamad ${t}`, text: enquiry(lang, o.more ?? '') } as MailIn);
  expect(arrived.outcome, arrived.reason).toBe('rfq');
  const id = arrived.rfqId!;
  if (o.claim !== false) await apiSend(page, 'POST', `/rfqs/${id}/claim`);
  const d = await apiGet<{ rfq: { customer: { name: string } | null } }>(page, `/rfqs/${id}`);
  return { id, reference: arrived.reference!, customerMail, customer: d.rfq.customer?.name ?? '' };
}

/** The two review screens (decision 23): the RFQ's own address plus /check or /price. */
export async function toScreen(page: Page, id: string, which: 'check' | 'price') {
  await page.goto(`/rfqs/${id}/${which}`);
  await expect(page.getByTestId(which === 'check' ? 'check-request-page' : 'review-price-page')).toBeVisible();
}

/** The end of every test: still in the person's language and direction, and nothing scrolls sideways. */
export async function finish(page: Page, lang: Lang) {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', isAr(lang) ? 'rtl' : 'ltr');
  await expectNoSidewaysScroll(page);
}

/** The customer's name was made from the mail ("not confirmed"): a person confirms it with one click, on the screen they are on. */
export async function confirmName(page: Page, lang: Lang) {
  await expect(page.getByTestId('name-confirm')).toContainText(say(lang, 'Customer name not confirmed', 'اسم العميل غير مؤكد'));
  await page.getByTestId('name-ok').click();
  await expect(page.getByTestId('name-confirm')).toHaveCount(0);
}

/** On "Check the request": ONE "Looks right" press makes the drafts; the one to `partner` is read and sent with one press (the others stay drafts). */
export async function askPartners(page: Page, lang: Lang, partner: { name: string; email: string }): Promise<OutMail> {
  await page.getByTestId('looks-right').click();
  const sourcing = page.getByTestId('sourcing');
  await expect(sourcing.getByTestId('sourcing-no-send')).toContainText(say(lang, 'one goes only when you press Send on it', 'لا يُرسل أيّ منها إلا حين تضغطون'));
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

/** Compares and chooses `partnerName`'s option through the API: the coverage question answered Yes, and everything not priced acknowledged (what a person's clicks in the dialog do). */
export async function chooseByApi(page: Page, rfqId: string, partnerName: string) {
  const cmp = await apiSend<{ options: Array<{ id: string; partners: string[]; unpriced: Array<{ component: string }>; coverageQuestion: { questions: unknown[] } }> }>(page, 'POST', `/rfqs/${rfqId}/compare/run`);
  const o = cmp.options.find((x) => x.partners.includes(partnerName));
  expect(o, `an option of ${partnerName}`).toBeTruthy();
  const coverage = o!.coverageQuestion.questions.map(() => ({ answer: 'yes' }));
  await apiSend(page, 'POST', `/rfqs/${rfqId}/compare/choose`, { optionId: o!.id, acknowledgedReasons: o!.unpriced.map((u) => u.component), ...(coverage.length ? { coverage } : {}) });
}

/** On "Review the price": the markup suggestion used as it is and the draft made (Arabic quotation in the Arabic run). */
export async function makeDraftUi(page: Page, lang: Lang) {
  await expect(page.getByTestId('quotation')).toBeVisible();
  await page.getByTestId('margin-use').click();
  if (isAr(lang)) await page.getByTestId('quotation-language').selectOption('ar');
  await page.getByTestId('quotation-make').click();
  await expect(page.getByTestId('quotation-summary')).toBeVisible();
  await expect(page.getByTestId('draft-send').or(page.getByTestId('draft-waiting-approval'))).toBeVisible();
}
