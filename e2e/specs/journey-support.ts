import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { pdfText } from '../../packages/filetext/src/pdf.ts';
import { apiGet } from './intake-support';
import { ORIGIN, type Lang } from './support';

/**
 * Helpers for the journeys (journeys.spec.ts): mail enters through the worker's test inbox (the real parser, sender check and intake, as a mailbox poll does it), mail leaves through the
 * fake send door (GET /__e2e/outbox), and every step between is a person's click in the browser.
 */
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
const INBOX = process.env.E2E_INBOX_URL ?? 'http://127.0.0.1:4117';
export const COMMON_MAILBOX = 'rfq@e2e.test';
export const SARA_MAILBOX = 'sara@e2e.test';
export const KHALID = { email: 'khalid@e2e.test', password: 'e2e-coordinator-password-2', name: 'Khalid Coordinator' };

export interface OutMail { id: string; from: string; to: string[]; cc: string[]; subject: string; text: string; messageId: string | null; attachments: Array<{ filename: string; mimeType: string; base64: string }> }
export const outbox = async (): Promise<OutMail[]> => ((await (await fetch(`${API}/__e2e/outbox`)).json()) as { mails: OutMail[] }).mails;

/** Presses a Send button and checks that exactly ONE mail left through the fake door, to whom it should; returns that mail. */
export async function sendOne(press: () => Promise<void>, done: () => Promise<void>, to: string): Promise<OutMail> {
  const before = (await outbox()).length;
  await press();
  await done();
  await expect.poll(async () => (await outbox()).length, { message: 'one mail per press' }).toBe(before + 1);
  const all = await outbox();
  expect(all.length).toBe(before + 1);   // and not a second one
  const m = all.at(-1)!;
  expect(m.to).toEqual([to]);
  return m;
}

/** Nothing left through the door while `act` ran. */
export async function sendsNothing(act: () => Promise<void>): Promise<void> {
  const before = (await outbox()).length;
  await act();
  expect((await outbox()).length).toBe(before);
}

// ---------------------------------------------------------------- mail in

export interface MailIn {
  from: string; fromName?: string; to: string[]; cc?: string[]; subject: string; text: string;
  messageId?: string; inReplyTo?: string | null; references?: string[];
  attachments?: Array<{ filename: string; mime: string; bytes: Buffer }>;
  /** false: the provider's check did not pass (the default is a pass stamped by the company's own mail server). */
  verified?: boolean;
}
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const b64 = (b: Buffer) => b.toString('base64').replace(/.{76}/g, '$&\r\n');
let mailSeq = 0;
export const newMessageId = (who = 'mail') => `<${who}-${Date.now().toString(36)}-${++mailSeq}@e2e-mail.test>`;

/** The RFC 822 message a mail server would hand the mailbox. */
export function rfc822(m: MailIn): { raw: string; messageId: string } {
  const messageId = m.messageId ?? newMessageId();
  const domain = m.from.split('@')[1] ?? 'e2e-mail.test';
  const head = [
    m.verified === false ? `Authentication-Results: mx.e2e.test; spf=fail smtp.mailfrom=${domain}; dkim=none; dmarc=fail` : `Authentication-Results: mx.e2e.test; spf=pass smtp.mailfrom=${domain}; dkim=pass header.d=${domain}; dmarc=pass`,
    `From: ${m.fromName ? `${word(m.fromName)} ` : ''}<${m.from}>`, `To: ${m.to.join(', ')}`, ...(m.cc?.length ? [`Cc: ${m.cc.join(', ')}`] : []),
    `Subject: ${word(m.subject)}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: ${messageId}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${m.inReplyTo}`] : []), ...(m.references?.length ? [`References: ${m.references.join(' ')}`] : []), 'MIME-Version: 1.0',
  ];
  const textPart = ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(Buffer.from(m.text, 'utf8'))];
  if (!m.attachments?.length) return { raw: [...head, ...textPart].join('\r\n'), messageId };
  const boundary = `----=_e2e_${Date.now().toString(36)}`;
  const parts = [`--${boundary}`, ...textPart];
  for (const a of m.attachments) parts.push(`--${boundary}`, `Content-Type: ${a.mime}; name="${a.filename}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${a.filename}"`, '', b64(a.bytes));
  parts.push(`--${boundary}--`, '');
  return { raw: [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', ...parts].join('\r\n'), messageId };
}

export interface Delivered { outcome: string; rfqId?: string; reference?: string; reason: string; messageId: string }
/** Delivers a mail to a mailbox of the company through the worker's test inbox: the intake handles it exactly as a poll would. */
export async function deliver(mailbox: string, m: MailIn): Promise<Delivered> {
  const { raw, messageId } = rfc822(m);
  const r = await fetch(`${INBOX}/__e2e/inbound`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mailbox, raw: Buffer.from(raw, 'utf8').toString('base64') }) });
  const body = (await r.json()) as Omit<Delivered, 'messageId'> & { error?: string };
  expect(r.status, `the test inbox answered ${r.status}: ${body.error ?? ''}`).toBe(200);
  return { ...body, messageId };
}

/** A partner answering our request: a reply to the mail we sent (In-Reply-To and References), "Re:" and our subject. */
export function replyTo(sent: OutMail, from: string, text: string, extra: Partial<MailIn> = {}): MailIn {
  return { from, to: [sent.from], subject: `Re: ${sent.subject}`, text, inReplyTo: sent.messageId, references: sent.messageId ? [sent.messageId] : [], ...extra };
}

// ---------------------------------------------------------------- the browser

/** Errors in the browser console and uncaught page errors, collected for the whole journey (a failed request the app shows as a message is not one). */
export function watchConsole(page: Page): () => string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} (at ${page.url()})`); });
  page.on('pageerror', (e) => errors.push(`${e.message} (at ${page.url()})`));
  // a refusal the page shows in words; and, on the inbox (round 3.2: the RFQ's pane is there), a mailbox this test stack cannot read (Khalid's) answers 404, shown in words ("That mail could not be found")
  return () => errors.filter((e) => !/Failed to load resource: the server responded with a status of (409|422|403)/.test(e) && !/status of 404 .*\(at https?:\/\/[^/]+\/inbox(\?|\)|$)/.test(e));
}

/**
 * The start of every journey: English opens as it is; Arabic is reached the way a person does it, with the language switch (from an English page), and the page turns right to left.
 */
export async function startIn(page: Page, lang: Lang) {
  if (lang === 'ar') {
    await page.context().addCookies([{ name: 'lang', value: 'en', url: ORIGIN }]);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await page.getByTestId('user-chip').click();
    await page.getByTestId('lang-toggle').click();
  } else await page.goto('/');   // the person's own home (a coordinator's inbox, a manager's approvals)
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
}

/** Signs a second person in (a fresh browser, through the real form); in Arabic they switch the language the same way. */
export async function signInPerson(browser: Browser, lang: Lang, who: { email: string; password: string }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: ORIGIN, locale: lang === 'ar' ? 'ar-QA' : 'en-GB', viewport: { width: 1360, height: 900 } });
  await ctx.addCookies([{ name: 'lang', value: 'en', url: ORIGIN }]);
  const page = await ctx.newPage();
  await page.goto('/sign-in');
  await page.locator('input[name="email"]').fill(who.email);
  await page.locator('input[name="password"]').fill(who.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(/\/(inbox|rfqs)/);
  await startIn(page, lang);
  return { ctx, page };
}

/** The text layer of a PDF (the quotation the browser opened, or the one that was mailed). */
export async function pdfTextOf(bytes: Buffer | Uint8Array): Promise<string> {
  expect(Buffer.from(bytes).subarray(0, 4).toString()).toBe('%PDF');
  return (await pdfText(new Uint8Array(bytes), 10, 200_000, Date.now() + 20_000)).text.normalize('NFKC');
}

/** "Open the PDF" (the preview a person opens in a new tab): its bytes, fetched as the page fetched them. */
export async function previewPdf(page: Page): Promise<string> {
  const href = await page.getByTestId('quotation-pdf').getAttribute('href');
  expect(href).toBeTruthy();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('quotation-pdf').click()]);
  await tab.close();
  const r = await page.request.get(`${ORIGIN}${href}`);
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toContain('application/pdf');
  return pdfTextOf(await r.body());
}

/** The RFQ a mail made, as the API has it (to find it on the board, by its reference). */
export const rfqDetail = (page: Page, id: string) => apiGet<{ rfq: Record<string, any>; timeline: Array<{ kind: string; data?: Record<string, unknown> }> }>(page, `/rfqs/${id}`);
