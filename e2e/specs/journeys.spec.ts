import { expect, test, type Page } from '@playwright/test';
import { asPerson, policy } from './roles';
import { SEEDED_PHOTO } from '../seed-files';
import { apiGet, langOf } from './intake-support';
import { expectNoSidewaysScroll, type Lang, openTip } from './support';
import { paneUrl, lookBack } from './review-support';
import {
  COMMON_MAILBOX, KHALID, SARA_MAILBOX, deliver, pdfTextOf, previewPdf, replyTo, sendOne, sendsNothing, signInPerson, startIn, watchConsole, type OutMail,
} from './journey-support';

// Round 11: whole journeys through the browser, in English and in Arabic (each test runs once per language project; Arabic is reached with the language switch and reads right to left).
// Mail comes in through the worker's test inbox (the real parser, sender check and intake: apps/worker/src/e2e-inbox.ts); mail goes out through the fake door, one mail per press.
// Every journey makes its own RFQ from its own mail, with names of its own, so the journeys never touch each other or the other specs' data.

const SEAWAY = { name: 'E2E Seaway Lines', email: 'rates@e2e-seaway.test' };
const ROAD = { name: 'E2E Gulf Road Haulage', email: 'dispatch@e2e-gulfroad.test' };
const COLLEAGUE = 'omar@e2e.test';   // a colleague of the company who writes to Sara's mailbox
const tag = (lang: Lang) => `${lang}${Date.now().toString(36).slice(-5)}`;
const ar = (lang: Lang) => lang === 'ar';
/** Words as the page shows them in each language. */
const say = (lang: Lang, en: string, arText: string) => (ar(lang) ? arText : en);
/** A customer's enquiry for one 40HC, Shanghai to Hamad, FOB. */
const enquiry = (lang: Lang, more = '') => (ar(lang)
  ? `السادة المحترمون،\nنرجو تسعير حاوية واحدة 40HC من شنغهاي إلى حمد.\nالبضاعة: بلاط سيراميك، 18 طن، FOB.\n${more}\nمع التحية،\nأحمد صالح`
  : `Dear team,\nPlease quote 1 x 40HC from Shanghai to Hamad.\nCargo: ceramic tiles, 18 tons. FOB.\n${more}\nRegards,\nAhmed Saleh`);
/** A sea partner's price, as their mail says it. */
const seaRate = (amount: string, extra = 'direct service, port to port') => `Dear colleague,\nOur rate is USD ${amount} per 40HC, ${extra}.\nTransit time 26 days.\nValid until 31 December 2099.\nRegards, Wei`;

/** The end of every journey: still in the person's language and direction, nothing scrolls sideways, and no error in the browser console all the way through. */
async function finish(page: Page, lang: Lang, errors: () => string[]) {
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', ar(lang) ? 'rtl' : 'ltr');
  await expectNoSidewaysScroll(page);
  expect(errors()).toEqual([]);
}

/** The RFQ in view: its details page (/rfqs/<id>) or its pane in the inbox (/inbox?rfq=<id>). */
const idOf = (page: Page): string => { const u = new URL(page.url()); return u.pathname.startsWith('/rfqs/') ? u.pathname.split('/')[2]! : u.searchParams.get('rfq')!; };

/** Finds the RFQ by its reference among the person's own RFQs, else the unassigned ones (the board is gone: round 3.2), and opens its read-only details page. */
async function openFromBoard(page: Page, reference: string, scope: 'unassigned' | 'mine' = 'mine') {
  const find = async (sc: string) => (await apiGet<{ items: Array<{ id: string; reference: string }> }>(page, `/rfqs?scope=${sc}&tab=all`)).items.find((r) => r.reference === reference);
  const row = (scope === 'mine' ? await find('mine') : undefined) ?? await find('unassigned');
  expect(row, `the RFQ ${reference} is mine or unassigned`).toBeTruthy();
  await page.goto(`/rfqs/${row!.id}`);
  await expect(page.getByTestId('rfq-page')).toBeVisible();
  await expect(page.locator('main h1')).toContainText(reference);
}

/** The two review steps (decision 23), in the inbox's right pane (round 3.2): "check" is Check the request, "price" the compare step. */
async function toScreen(page: Page, which: 'check' | 'price') {
  await page.goto(paneUrl(idOf(page), which === 'check' ? 'check_request' : 'price_quotation'));   // "Set the price", or the current step when the work is not that far (Compare prices)
  await expect(which === 'check' ? page.getByTestId('check-request-page') : page.getByTestId('review-price-page').or(page.getByTestId('pane-ask-partners'))).toBeVisible();   // still asking the partners: their step (a reply is pasted there)
}

/** The RFQ's pane on its next step (the customer's answer, the outcome, the Booking card and the hand-over are worked there). */
async function toPane(page: Page) {
  await page.goto(paneUrl(idOf(page)));
  await expect(page.getByTestId('rfq-pane')).toBeVisible();
}

/** The read-only details page (the timeline lives there). */
async function toRfq(page: Page) {
  await page.goto(`/rfqs/${idOf(page)}`);
  await expect(page.getByTestId('rfq-page')).toBeVisible();
}

/** On "Check the request": what waits for an answer is ticked by the person (the customer's name made from the mail, an address that did not come from a verified sender); nothing is posted until "Looks right". */
async function tickAnswers(page: Page, lang: Lang) {
  if (await page.getByTestId('name-confirm').count()) {
    await expect(page.getByTestId('name-confirm')).toContainText(say(lang, 'Customer name', 'اسم العميل'));
    await page.getByTestId('name-ok').click();
  }
  if (await page.getByTestId('address-ok').count()) await page.getByTestId('address-ok').check();
}

/** The one draft to `partner` is read and sent with one press (the others stay drafts): one mail through the fake door. */
async function sendDraftTo(page: Page, lang: Lang, partner: { name: string; email: string }): Promise<OutMail> {
  const sourcing = page.getByTestId('sourcing');
  await openTip(sourcing, 'sourcing-no-send');
  await expect(sourcing.getByTestId('sourcing-no-send')).toContainText(say(lang, 'one goes only when you press Send on it', 'لا يُرسل أيّ منها إلا حين تضغطون'));
  const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${partner.name}"]`).filter({ has: page.getByTestId('sdraft-send') });
  await expect(draft).toHaveCount(1);
  const sent = await sendOne(() => draft.getByTestId('sdraft-send').click(), () => expect(draft).toHaveCount(0), partner.email);
  await expect(page.locator(`[data-testid="sourcing-draft"][data-partner="${partner.name}"]`).last()).toContainText(say(lang, 'Sent', 'أُرسلت'));
  return sent;
}

/** "Looks right, ask the partners" on "Check the request": the answers waiting are ticked, ONE press posts them and makes a draft for each matching partner; the one to `partner` is sent with one press. */
async function askPartners(page: Page, lang: Lang, partner: { name: string; email: string }): Promise<OutMail> {
  await tickAnswers(page, lang);
  await page.getByTestId('looks-right').click();
  await page.getByTestId('start-sourcing').click();
  await expect(page.getByTestId('asked-partners')).toBeVisible();
  return sendDraftTo(page, lang, partner);
}

/** The same, asking ONE partner only: the others in "Who to ask" are unticked before the one press. */
async function askOnly(page: Page, lang: Lang, partner: { name: string; email: string }): Promise<OutMail> {
  await tickAnswers(page, lang);
  await page.getByTestId('looks-right').click();
  await expect(page.getByTestId('suggestions').locator(`[data-testid="match"][data-name="${partner.name}"]`).first()).toBeVisible();
  for (const m of await page.getByTestId('suggestions').getByTestId('match').all()) {
    if ((await m.getAttribute('data-name')) !== partner.name && (await m.getByRole('checkbox').isChecked())) await m.getByRole('checkbox').uncheck();
  }
  await page.getByTestId('start-sourcing').click();
  return sendDraftTo(page, lang, partner);
}

/** Asks one more partner once the partners were asked (a second lane, say): in the partner prices card, the others unticked, "Draft the requests", and the one draft sent with one press. */
async function requestPartner(page: Page, lang: Lang, partner: { name: string; email: string }): Promise<OutMail> {
  const sourcing = page.getByTestId('sourcing');
  await openTip(sourcing, 'sourcing-no-send');
  await expect(sourcing.getByTestId('sourcing-no-send')).toContainText(say(lang, 'one goes only when you press Send on it', 'لا يُرسل أيّ منها إلا حين تضغطون'));
  await expect(sourcing.locator(`[data-testid="match"][data-name="${partner.name}"]`).first()).toBeVisible();
  for (const m of await sourcing.getByTestId('match').all()) {
    if ((await m.getAttribute('data-name')) !== partner.name && (await m.getByRole('checkbox').isChecked())) await m.getByRole('checkbox').uncheck();
  }
  await sourcing.getByTestId('start-sourcing').click();
  return sendDraftTo(page, lang, partner);
}

/**
 * "Review the price": the person picks the option (the comparison opened by itself), answers the coverage question of every quote (Yes), and, for a freight-only price on an FOB RFQ (our customer the buyer), ticks that the
 * destination charges are not priced (the quotation then says they are not included). Nothing is posted.
 */
async function pickOption(page: Page, partner: string, o: { questions?: number; unpriced?: string[] } = {}) {
  const row = page.locator(`[data-testid="option-row"][data-partner="${partner}"]`).first();
  await expect(row).toBeVisible();
  await row.getByTestId('choose').check();
  await expect(page.getByTestId('coverage-ask')).toHaveCount(o.questions ?? 1);
  for (const ask of await page.getByTestId('coverage-ask').all()) await ask.getByTestId('coverage-yes').check();
  if (o.unpriced?.length) {
    const panel = page.getByTestId('ack-panel');
    // round 5.0: what is not priced is a tick, or (the partner says nothing of the destination charges) the destination-charges question
    const items = panel.locator('[data-testid="ack-item"], [data-testid="dest-charges-ask"]');
    await expect(items).toHaveCount(o.unpriced.length);
    for (const [i, c] of o.unpriced.entries()) await expect(items.nth(i)).toHaveAttribute('data-component', c);
    for (const a of await panel.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();
    for (const box of await panel.getByRole('checkbox').all()) await box.check();
  }
}

/** The ONE button: the markup is the suggested one in the field; the draft is made (in Arabic in the Arabic journey, or in both languages when asked). */
async function makeQuotation(page: Page, lang: Lang, sell: string, language?: 'both') {
  await expect(page.getByTestId('margin-preview')).toContainText(sell);
  if (language ?? ar(lang)) await page.getByTestId('quotation-language').selectOption(language ?? 'ar');
  await page.getByTestId('quotation-make').click();
  await expect(page.getByTestId('quotation-sell')).toContainText(sell);
}
/** Pick the option, answer what the screen asks, press the one button. */
async function reviewAndMake(page: Page, lang: Lang, partner: string, sell: string, o: { questions?: number; unpriced?: string[]; language?: 'both' } = {}) {
  await pickOption(page, partner, o);
  await makeQuotation(page, lang, sell, o.language);
  await lookBack(page);   // the pane moved on to "Send the quotation": the chosen option is on "Set the price", with the draft
  await expect(page.locator(`[data-testid="option-row"][data-partner="${partner}"]`).first()).toHaveAttribute('data-chosen', 'yes');
}

/** A mail to the common mailbox from a new customer, made into an RFQ by the intake; the person opens it from the board (the RFQ page). */
async function enquiryToRfq(page: Page, lang: Lang, t: string, more = ''): Promise<{ reference: string; id: string; customerMail: string }> {
  const customerMail = `ahmed@brightline-${t}.test`;
  const arrived = await deliver(COMMON_MAILBOX, { from: customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `RFQ Shanghai to Hamad ${t}`, text: enquiry(lang, more) });
  expect(arrived.outcome, arrived.reason).toBe('rfq');
  await openFromBoard(page, arrived.reference!);
  return { reference: arrived.reference!, id: arrived.rfqId!, customerMail };
}

test.describe('journeys', () => {
  test.describe.configure({ timeout: 300_000 });

  test('1. a mail to the common mailbox becomes an RFQ, a coordinator claims it, asks a partner, quotes, and the customer\'s "accepted" makes it Won', async ({ browser }, info) => {
    const lang = langOf(info), t = tag(lang);
    const customerMail = `ahmed@brightline-${t}.test`;
    const arrived = await deliver(COMMON_MAILBOX, { from: customerMail, fromName: 'Ahmed Saleh', to: [COMMON_MAILBOX], subject: `RFQ Shanghai to Hamad ${t}`, text: enquiry(lang) });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    const reference = arrived.reference!;

    // the coordinator signs in, finds it on the board under Unassigned, and claims it
    const { ctx, page: k } = await signInPerson(browser, lang, KHALID);
    const errors = watchConsole(k);
    await openFromBoard(k, reference, 'unassigned');
    await expect(k.getByTestId('assignee-name')).toHaveText(say(lang, 'Nobody yet', 'لا أحد بعد'));
    await toPane(k);   // the claim is in the RFQ's pane, beside its mail (round 3.2)
    await expect(k.getByTestId('assignee-name')).toHaveText(say(lang, 'Nobody yet', 'لا أحد بعد'));
    await k.getByTestId('claim').click();
    await expect(k.getByTestId('assignee-name')).toHaveText(KHALID.name);

    // the customer's name was made from the mail: confirmed with a click; the address came from the verified sender, so it is confirmed already
    await toScreen(k, 'check');
    await expect(k.getByTestId('name-ok')).toBeVisible();   // nothing is answered for the person
    await expect(k.getByTestId('address-ok')).toHaveCount(0);

    // partner requests: ONE "Looks right" press drafts them, then one is sent with one press (never naming the customer)
    const request = await askPartners(k, lang, SEAWAY);
    expect(request.text + request.subject).not.toMatch(/brightline|Ahmed/i);

    // the partner's reply arrives in the coordinator's mailbox and is read as its quote
    const reply = await deliver(KHALID.email, replyTo(request, SEAWAY.email, seaRate('1,200')));
    expect(reply.outcome, reply.reason).toBe('handled');
    await toScreen(k, 'price');
    const quote = k.locator(`[data-testid="quote-row"][data-partner="${SEAWAY.name}"]`).first();
    await expect(quote).toContainText('1,200');
    await expect(quote.getByTestId('quote-routing')).toHaveText(say(lang, 'Direct', 'مباشر'));

    // the comparison opened by itself; the option is picked, its coverage question answered, what is not priced ticked, and ONE button makes the quotation draft at the suggested markup (and its PDF)
    await reviewAndMake(k, lang, SEAWAY.name, '1,344.00', { unpriced: ['destination'] });   // 12% on 1,200.00
    const pdf = await previewPdf(k);
    expect(pdf).toContain('1,344.00');
    expect(pdf).not.toMatch(/Seaway|1,200\.00/);

    // Send: one mail to the customer with the PDF and none of the cost
    const quotation = await sendOne(() => k.getByTestId('draft-send').click(), () => expect(k.getByTestId('quotation-sent')).toBeVisible(), customerMail);
    expect(quotation.attachments).toHaveLength(1);
    expect(quotation.attachments[0]!.mimeType).toBe('application/pdf');
    expect(await pdfTextOf(Buffer.from(quotation.attachments[0]!.base64, 'base64'))).toContain('1,344.00');
    expect(quotation.text).not.toMatch(/Seaway|1,200\.00/);

    // the customer answers "accepted": a plain yes WAITS for the person (ask-once choice 3: "ask me first" until they say otherwise); they answer the question, record Won with one click, and the Booking card follows
    const answer = await deliver(KHALID.email, replyTo(quotation, customerMail, ar(lang) ? 'موافقون، يرجى الحجز.' : 'Accepted, please book.', { fromName: 'Ahmed Saleh' }));
    expect(answer.outcome, answer.reason).toBe('handled');
    await toPane(k);   // the customer's answer is worked in the RFQ's pane, on its next step
    await expect(k.getByTestId('answer-needs-you')).toBeVisible();
    // choice 3, asked where it applies: once per person (Khalid in both language runs). The English run answers it; the Arabic run, after it, is asked only if the answer is not kept yet
    if (ar(lang)) await k.getByTestId('ask-once-question').waitFor({ timeout: 4000 }).catch(() => undefined);
    if (!ar(lang) || await k.getByTestId('ask-once-question').count()) {
      await expect(k.getByTestId('ask-once-question')).toBeVisible();
      await k.getByTestId('ask-once-option-ask_me').click();
      await k.getByTestId('ask-once-save').click();
    }
    await k.getByTestId('outcome-won').click();
    await k.getByTestId('outcome-confirm').click();
    await expect(k.getByTestId('outcome-card')).toHaveAttribute('data-status', 'won');
    await expect(k.getByTestId('booking-card')).toBeVisible();   // won by the customer's mail: the legs are made, nothing is drafted or sent
    await k.getByTestId('booking-by-hand').click();              // the booking confirmation the coordinator sent from their own mail, recorded
    await expect(k.getByTestId('handover-ops-pdf')).toBeVisible();
    const csv = await k.request.get((await k.getByTestId('handover-ops-csv').getAttribute('href'))!);
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain(reference);
    await toRfq(k);
    const tl = k.getByTestId('timeline');
    for (const [en, a] of [['Claimed', 'تم الاستلام'], ['The customer name was confirmed', 'تم تأكيد اسم العميل'], ['Requests to partners were drafted', 'كُتبت مسودات الطلبات إلى الشركاء'],
      ['A message was sent', 'أُرسلت رسالة'], ['A partner replied', 'ردّ أحد الشركاء'], ['An option was chosen', 'اختير أحد الخيارات'], ['The quotation was drafted', 'كُتبت مسودة عرض السعر'],
      ['The customer answered', 'ردّ العميل'], ['Won: the customer accepted', 'فزنا: قبل العميل'], ['Booking steps made for the partners', 'أُعدّت خطوات الحجز للشركاء']] as const) await expect(tl).toContainText(say(lang, en, a));
    await finish(k, lang, errors);
    await ctx.close();
  });

  test('2. a colleague forwards a customer\'s mail with its header: the RFQ is the forwarded customer\'s, the address waits for a person, then the partner requests go', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const errors = watchConsole(page);
    await startIn(page, lang);
    const customerMail = `omar@harbourline-${t}.test`;
    const forwarded = ar(lang)
      ? `للتنفيذ من فضلكم.\n\nمن: عمر حداد <${customerMail}>\nتم الإرسال: الثلاثاء، 1 ديسمبر 2026 9:15 ص\nإلى: سارة\nالموضوع: عرض سعر شحن\n\nنرجو تسعير حاوية واحدة 40HC من شنغهاي إلى حمد، FOB.\nمع التحية، عمر حداد`
      : `Please handle.\n\n---------- Forwarded message ---------\nFrom: Omar Haddad <${customerMail}>\nSent: Tuesday, December 1, 2026 9:15 AM\nTo: Sara\nSubject: RFQ Shanghai to Hamad\n\nDear Sara,\nPlease quote 1 x 40HC from Shanghai to Hamad, FOB, ceramic tiles.\nRegards, Omar Haddad`;
    const arrived = await deliver(SARA_MAILBOX, { from: COLLEAGUE, fromName: 'Omar Coordinator', to: [SARA_MAILBOX], subject: `Fwd: RFQ Shanghai to Hamad ${t}`, text: forwarded });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    await openFromBoard(page, arrived.reference!);

    // the customer is the one in the forwarded header; the colleague is who asked and forwarded, never the customer
    await expect(page.getByTestId('requested-by')).toContainText(COLLEAGUE);
    await expect(page.getByTestId('rfq-page')).toContainText(customerMail);
    // the address was read from a forwarded header, not from a verified sender: "address not confirmed", until a person confirms it (a tick on "Check the request", posted with the one button)
    await toScreen(page, 'check');
    const box = page.getByTestId('address-confirm');
    await expect(box).toContainText(say(lang, 'Address not confirmed', 'العنوان غير مؤكد'));
    await expect(box).toContainText(customerMail);
    await expect(page.getByTestId('address-ok')).not.toBeChecked();
    const request = await askOnly(page, lang, SEAWAY);
    expect(request.text + request.subject).not.toMatch(/harbourline|Omar|Sara/i);
    await toRfq(page);
    const tl = page.getByTestId('timeline');
    await expect(tl).toContainText(say(lang, 'The customer address was confirmed', 'تم تأكيد عنوان العميل'));
    await expect(tl).toContainText(say(lang, 'A message was sent', 'أُرسلت رسالة'));
    await finish(page, lang, errors);
  });

  test('3. a plain request from inside ("please quote ... for ABC") makes an RFQ whose address is not confirmed: the quotation is refused until a person confirms it', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const errors = watchConsole(page);
    await startIn(page, lang);
    const customerMail = `ahmed@abc-${t}.test`;
    const brand = `Abc${t[0]!.toUpperCase()}${t.slice(1)}`;   // a customer of this run's own ("AbcEnxxxx Trading"), never one an earlier run made
    const arrived = await deliver(SARA_MAILBOX, {
      from: COLLEAGUE, fromName: 'Omar Coordinator', to: [SARA_MAILBOX], subject: `Quote for ${brand}`,
      text: ar(lang) ? `نرجو تسعير شنغهاي إلى حمد 2x40HC لشركة ${brand} Trading، جهة الاتصال أحمد ${customerMail}` : `Hi, please quote Shanghai to Hamad 2x40HC for ${brand} Trading, contact Ahmed ${customerMail}. Thanks, Omar`,
    });
    expect(arrived.outcome, arrived.reason).toBe('rfq');
    await openFromBoard(page, arrived.reference!);
    await expect(page.getByTestId('requested-by')).toContainText(COLLEAGUE);
    await toScreen(page, 'check');
    await expect(page.getByTestId('address-confirm')).toContainText(say(lang, 'Address not confirmed', 'العنوان غير مؤكد'));

    // a partner request goes (the name ticked, the address left alone); the partner's answer came by phone, so the Owner pastes it, where a person would
    if (await page.getByTestId('name-confirm').count()) await page.getByTestId('name-ok').click();
    await page.getByTestId('looks-right').click();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    await sendDraftTo(page, lang, SEAWAY);
    await toScreen(page, 'price');
    await page.getByTestId('paste-reply-fold').locator('summary').click();
    const paste = page.getByTestId('paste-reply');
    await paste.locator('select[name="pasteReplyPartner"]').selectOption({ label: SEAWAY.name });
    await paste.locator('textarea[name="pasteReplyText"]').fill('USD 1,000 per 40HC, direct service, port to port, transit 25 days, valid until 31 December 2099.');
    await paste.getByTestId('paste-reply-add').click();
    await expect(paste.getByTestId('paste-reply-msg')).toContainText(say(lang, 'The reply was read and a price was found.', 'قُرئ الرد ووُجد فيه سعر.'));
    await expect(page.locator(`[data-testid="quote-row"][data-partner="${SEAWAY.name}"]`).first()).toContainText('1,000');
    await reviewAndMake(page, lang, SEAWAY.name, '2,240.00');   // no Incoterm in the request: the freight is what is compared; 2 containers x 1,000.00, 12% on cost

    // Send is refused while the address is not confirmed: the plain message, and nothing leaves
    await sendsNothing(async () => {
      await page.getByTestId('draft-send').click();
      await expect(page.getByTestId('draft-msg')).toContainText(say(lang, 'is not confirmed: it did not come from a verified sender', 'غير مؤكد: لم يأتِ من مرسل تم التحقق منه'));
    });
    await toScreen(page, 'check');
    await page.getByTestId('address-ok').check();
    await page.getByTestId('check-save').click();
    await expect(page.getByTestId('address-ok')).toHaveCount(0);
    await toScreen(page, 'price');
    const quotation = await sendOne(() => page.getByTestId('draft-send').click(), () => expect(page.getByTestId('quotation-sent')).toBeVisible(), customerMail);
    expect(quotation.attachments.map((a) => a.mimeType)).toEqual(['application/pdf']);
    await toRfq(page);
    const tl = page.getByTestId('timeline');
    await expect(tl).toContainText(say(lang, 'A message was not sent: a check stopped it', 'لم تُرسل رسالة: أوقفها فحص'));
    await expect(tl).toContainText(say(lang, 'The customer address was confirmed', 'تم تأكيد عنوان العميل'));
    await finish(page, lang, errors);
  });

  test('4. a partner\'s price stops short at Jebel Ali: "Yes, add a lane" opens lane 2 from Jebel Ali, a road partner prices it, and the quotation lists both legs', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const errors = watchConsole(page);
    await startIn(page, lang);
    await enquiryToRfq(page, lang, t);
    await toScreen(page, 'check');
    const request = await askOnly(page, lang, SEAWAY);
    expect((await deliver(SARA_MAILBOX, replyTo(request, SEAWAY.email, seaRate('900', 'direct service, up to Jebel Ali only')))).outcome).toBe('handled');
    await toScreen(page, 'price');
    await expect(page.locator(`[data-testid="quote-row"][data-partner="${SEAWAY.name}"]`).first()).toContainText('900');

    // the comparison opens by itself and raises the second-lane review: the partner's own words, and "Yes, add a lane"
    const card = page.getByTestId('lane-review');
    await expect(card).toHaveAttribute('data-kind', 'price_stops_short');
    await expect(card.getByTestId('review-evidence')).toContainText('Jebel Ali');
    await card.getByTestId('review-add-lane').click();
    const form = page.getByTestId('add-lane-form');
    await expect(form.getByTestId('place-lane2From')).toContainText('Jebel Ali');   // lane 2 starts where the price stops
    await form.getByTestId('mode-FTL').click();
    const dest = form.getByTestId('place-lane2Dest');
    await dest.locator('input[name="lane2Dest"]').fill('Hamad');
    await dest.locator('input[name="lane2Dest"]').blur();
    await expect(dest.locator('[data-testid="lane2Dest-known"], [data-testid="place-option"]').first()).toBeVisible();
    if (await dest.getByTestId('place-option').count()) await dest.getByTestId('place-option').first().click();
    await form.locator('input[name="eq-trucks"]').fill('1');
    await form.getByTestId('add-lane-save').click();
    await expect(page.getByTestId('lane-2')).toContainText('Jebel Ali');
    await expect(page.getByTestId('review-answered')).toHaveAttribute('data-answer', 'add_lane');

    // the road partner is asked for lane 2, and its reply arrives
    const road = await requestPartner(page, lang, ROAD);
    expect(road.text).not.toMatch(/brightline|Ahmed/i);
    expect((await deliver(SARA_MAILBOX, replyTo(road, ROAD.email, 'Hello,\nOur rate is USD 450 per truck from Jebel Ali to Hamad, door delivery.\nDestination charges at Hamad: USD 60 per truck.\nTransit time 3 days.\nValid until 31 December 2099.\nRegards, Rashed'))).outcome).toBe('handled');
    await page.reload();
    await expect(page.locator(`[data-testid="quote-row"][data-partner="${ROAD.name}"]`).first()).toContainText('450');
    // the pane reads the new comparison (new option ids) before a choice is made on it
    await Promise.all([page.waitForResponse((r) => r.request().method() === 'GET' && /\/rfqs\/[0-9a-f-]+\/compare$/.test(new URL(r.url()).pathname)), page.getByTestId('compare-again').click()]);   // the new price is in: compare again
    await expect(page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}, ${ROAD.name}"]`).first()).toBeVisible();   // rebuilt: the two-lane option is there
    await expect(page.getByTestId('compare-again')).toBeEnabled();

    // the two-lane option: both legs, chosen, and the quotation lists both legs. Each quote is judged against the end of the lane it prices: "up to Jebel Ali only" is complete for lane 1,
    // which ends at Jebel Ali, and the road partner prices the destination charges (FOB makes them ours), so the option is complete and needs no acknowledgement of what is not priced.
    await pickOption(page, `${SEAWAY.name}, ${ROAD.name}`, { questions: 2 });
    await expect(page.getByTestId('quotation-legs').getByTestId('quotation-leg')).toHaveCount(2);
    await makeQuotation(page, lang, '1,579.20');   // (900 + 450 + 60 destination charges) + 12%
    const pdf = await previewPdf(page);
    expect(pdf).toMatch(/Jebel Ali/);
    expect(pdf).toMatch(/Hamad|HAMAD/);
    expect(pdf).not.toMatch(/Seaway|Gulf Road/);
    await finish(page, lang, errors);
  });

  test('5. a partner replies with only a scanned image: the price is "Read from an image", is picked on "Review the price" with its figures ticked as checked, and the one button makes the draft', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const errors = watchConsole(page);
    await startIn(page, lang);
    await enquiryToRfq(page, lang, t);
    await toScreen(page, 'check');
    const request = await askPartners(page, lang, SEAWAY);
    const scan = await deliver(SARA_MAILBOX, replyTo(request, SEAWAY.email, 'Dear colleague,\nPlease see our rate in the attached scan.\nRegards, Wei', { attachments: [{ filename: 'rate-scan.jpg', mime: 'image/jpeg', bytes: SEEDED_PHOTO }] }));
    expect(scan.outcome, scan.reason).toBe('handled');
    await toScreen(page, 'price');
    const row = page.locator(`[data-testid="quote-row"][data-partner="${SEAWAY.name}"]`).first();
    await expect(row.getByTestId('image-label')).toHaveText(say(lang, 'Read from an image: check it against the attachment', 'قُرئ من صورة: قارنوه بالمرفق'));
    await expect(row.getByTestId('image-file')).toContainText('rate-scan.jpg');
    await expect(row).toContainText('1,150');

    // the comparison opened by itself: the option is "Not confirmed" until the figures are checked against the attachment
    const option = page.locator(`[data-testid="option-row"][data-partner="${SEAWAY.name}"]`);
    await expect(option.getByTestId('ineligible-reason').first()).toHaveAttribute('data-code', 'image_unconfirmed');
    await option.getByTestId('choose').check();
    await expect(page.getByTestId('image-confirm-panel')).toBeVisible();
    await expect(page.getByTestId('quotation-make')).toBeDisabled();   // until the person ticks that they checked the figures
    await page.getByTestId('image-confirm').check();
    for (const a of await page.getByTestId('dest-charges-ask').all()) await a.getByTestId('dest-charges-not-included').check();   // round 5.0: the destination-charges question (DESTINATION-CHARGES.md rows R, Q, E)
    for (const box of await page.getByTestId('ack-panel').getByRole('checkbox').all()) await box.check();
    await page.getByTestId('coverage-ask').getByTestId('coverage-yes').check();   // the coverage question is on the screen too (nothing is confirmed yet, so no suggestion)
    await page.getByTestId('quotation-make').click();
    await expect(page.getByTestId('quotation-summary')).toBeVisible();
    await toRfq(page);
    await expect(page.getByTestId('timeline')).toContainText(say(lang, 'The figures read from an image were confirmed', 'أُكّدت الأرقام المقروءة من صورة'));
    await finish(page, lang, errors);
  });

  test('6. a consignee that matches the sanctions list blocks the send with the plain message; the reviewer clears it with a note, and the send goes', async ({ page }, info) => {
    const lang = langOf(info), t = tag(lang);
    const errors = watchConsole(page);
    await startIn(page, lang);
    const consignee = ar(lang) ? 'Kestrel Oberwald Shipping LLC' : 'Varkonyi Zelmar Trading LLC';
    await enquiryToRfq(page, lang, t, ar(lang) ? `المرسل إليه: ${consignee}` : `Consignee: ${consignee}`);
    await expect(page.getByTestId('rfq-parties')).toContainText(consignee);

    await toScreen(page, 'check');
    await tickAnswers(page, lang);
    await page.getByTestId('looks-right').click();
    await expect(page.getByTestId('suggestions').locator(`[data-testid="match"][data-name="${SEAWAY.name}"]`).first()).toBeVisible();
    for (const m of await page.getByTestId('suggestions').getByTestId('match').all()) if ((await m.getAttribute('data-name')) !== SEAWAY.name) await m.getByRole('checkbox').uncheck();
    await page.getByTestId('start-sourcing').click();
    await expect(page.getByTestId('asked-partners')).toBeVisible();
    const draft = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`);
    await sendsNothing(async () => {
      await draft.getByTestId('sdraft-send').click();
      await expect(draft.getByTestId('sdraft-msg')).toContainText(say(lang, 'A possible sanctions match must be reviewed before this can be sent.', 'يجب مراجعة تطابق محتمل مع قوائم العقوبات قبل إرسال هذه الرسالة.'));
    });
    await toRfq(page);
    await expect(page.getByTestId('timeline')).toContainText(say(lang, 'A message was not sent: a check stopped it', 'لم تُرسل رسالة: أوقفها فحص'));

    // the reviewer (the Owner) reads the possible match and clears it with a note, in the pane
    await toScreen(page, 'check');
    const hit = page.getByTestId('sanctions-open-hit');
    await expect(hit).toHaveCount(1);
    await expect(hit.getByTestId('hit-entry')).toContainText(consignee);
    await hit.getByTestId('hit-not-same').click();
    await hit.getByTestId('hit-note').fill(say(lang, 'A different company: checked its registration.', 'شركة أخرى: تحققنا من سجلها التجاري.'));
    await hit.getByTestId('hit-submit').click();
    await expect(page.getByTestId('sanctions-open-hit')).toHaveCount(0);
    await toRfq(page);
    await expect(page.getByTestId('timeline')).toContainText(say(lang, 'Sanctions match cleared: not the same party', 'أُنهي تطابق العقوبات: ليس الطرف نفسه'));

    await toPane(page);   // the partner requests: "Ask the partners", the RFQ's next step
    const again = page.locator(`[data-testid="sourcing-draft"][data-partner="${SEAWAY.name}"]`);
    await sendOne(() => again.getByTestId('sdraft-send').click(), () => expect(again.getByTestId('sdraft-send')).toHaveCount(0), SEAWAY.email);
    await finish(page, lang, errors);
  });

  test('7. payment terms: off, nothing about terms anywhere; the Owner switches them on, gives the customer 30 days, "Payment within 30 days" is on the PDF, more is refused; then off again', async ({ page, browser }, info) => {
    const lang = langOf(info), t = tag(lang);
    const errors = watchConsole(page);
    await startIn(page, lang);
    try {
      const rfq = await enquiryToRfq(page, lang, t);
      await toScreen(page, 'check');
      const request = await askOnly(page, lang, SEAWAY);
      expect((await deliver(SARA_MAILBOX, replyTo(request, SEAWAY.email, seaRate('1,000')))).outcome).toBe('handled');
      await toScreen(page, 'price');
      await pickOption(page, SEAWAY.name, { unpriced: ['destination'] });

      // off (the company's default): no terms field, no terms in the mail or on the PDF
      await expect(page.getByTestId('terms-choice')).toHaveCount(0);
      // (the Arabic journey makes it in both languages, so the PDF's text can be read for the terms in English as well; Arabic glyphs do not come back out of a PDF as words)
      await makeQuotation(page, lang, '1,120.00', ar(lang) ? 'both' : undefined);
      await expect(page.getByTestId('quotation-terms')).toHaveCount(0);
      await expect(page.getByTestId('draft-body')).not.toHaveValue(/payment|الدفع|شروط/i);
      expect(await previewPdf(page)).not.toMatch(/Payment|الدفع/);
      await page.getByTestId('quotation-withdraw').click();
      await expect(page.getByTestId('review-form')).toBeVisible();

      // the Owner switches them on in Policy (her own browser: the coordinator works the RFQ, the Owner sets the policy)
      const owner = await asPerson(browser, 'owner', info);
      await owner.page.goto('/policy');
      await owner.page.locator('input[name="paymentTermsEnabled"]').check();
      await owner.page.locator('input[name="paymentTermsStandardDays"]').fill('0, 7, 15, 30, 45, 60');
      await owner.page.getByRole('button', { name: /Save policy|حفظ السياسات/ }).click();
      await expect.poll(async () => (await apiGet<{ paymentTermsEnabled: boolean }>(page, '/settings')).paymentTermsEnabled).toBe(true);
      // ... and gives this customer credit of 30 days on the customer's page
      const detail = await apiGet<{ rfq: { customer: { id: string } } }>(page, `/rfqs/${rfq.id}`);
      await owner.page.goto(`/customers/${detail.rfq.customer.id}`);
      const terms = owner.page.getByTestId('customer-terms');
      await terms.locator('select[name="termsKind"]').selectOption('credit');
      await terms.locator('input[name="termsDays"]').fill('30');
      await owner.page.getByTestId('terms-save').click();
      await expect.poll(async () => (await apiGet<{ paymentTerms?: { days: number } }>(page, `/customers/${detail.rfq.customer.id}`)).paymentTerms?.days).toBe(30);
      await owner.ctx.close();

      // the quotation offers the standard days up to the customer's 30 (45 and 60 are not offered), and "Payment within 30 days" is in the mail and on the PDF
      await page.goto(paneUrl(rfq.id, 'price_quotation'));
      await pickOption(page, SEAWAY.name, { unpriced: ['destination'], questions: 0 });
      await expect(page.getByTestId('terms-kind')).toHaveValue('');   // nothing is pre-selected (decision 55); the customer's own 30 days are shown as a fact
      await expect(page.getByTestId('terms-standing')).toContainText(/30/);
      await page.getByTestId('terms-kind').selectOption('credit');
      expect(await page.getByTestId('terms-days').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(['0', '7', '15', '30']);   // '0' is the empty "Choose the days"
      await expect(page.getByTestId('terms-days')).toHaveValue('0');   // not even the smallest allowed day is chosen (decision 55)
      await expect(page.getByTestId('quotation-make')).toBeDisabled();
      await page.getByTestId('terms-days').selectOption('30');
      await makeQuotation(page, lang, '1,120.00', ar(lang) ? 'both' : undefined);
      await expect(page.getByTestId('quotation-terms')).toBeVisible();
      await expect(page.getByTestId('draft-body')).toHaveValue(/Payment within 30 days/);
      if (ar(lang)) await expect(page.getByTestId('draft-body')).toHaveValue(/الدفع خلال 30 يومًا/);
      expect(await previewPdf(page)).toContain('Payment within 30 days');
      // more days than the customer's allowance are refused (the form never offers them; the API says no as well)
      await page.getByTestId('quotation-withdraw').click();
      await expect(page.getByTestId('review-form')).toBeVisible();
      const r = await page.request.fetch(`${new URL(page.url()).origin}/api/proxy/rfqs/${rfq.id}/quotation`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': (await apiGet<{ csrf: string }>(page, '/me')).csrf }, data: JSON.stringify({ validUntil: '2099-12-31', marginPct: 12, language: lang, terms: { kind: 'credit', days: 45 } }) });
      expect(r.status()).toBeGreaterThanOrEqual(400);
      expect(r.status()).toBeLessThan(500);

      // the Owner switches them off again: no terms on the quotation
      await policy(browser, info, { paymentTermsEnabled: false });
      await expect.poll(async () => (await apiGet<{ paymentTermsEnabled: boolean }>(page, '/settings')).paymentTermsEnabled).toBe(false);
      await page.goto(paneUrl(rfq.id, 'price_quotation'));
      await pickOption(page, SEAWAY.name, { unpriced: ['destination'], questions: 0 });
      await expect(page.getByTestId('margin-form')).toBeVisible();
      await expect(page.getByTestId('terms-choice')).toHaveCount(0);
      await finish(page, lang, errors);
    } finally {
      await policy(browser, info, { paymentTermsEnabled: false });
    }
  });
});
