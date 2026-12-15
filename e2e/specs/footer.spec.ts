import { expect, test } from './roles';
import { apiGet, apiSend, langOf } from './intake-support';
import { answerOption, paneUrl } from './review-support';
import { expectDirection, expectNoSidewaysScroll, type Lang, openTip } from './support';
import { deflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';

// "My footer" (decision 36, step 3c part 2), English and Arabic: the person's own lines and logo, the live preview in two layouts, an HTML footer pasted dirty and cleaned (with the list of what was removed),
// saving, and then, compose-free: a quotation draft shows the footer block read-only, a changed footer holds Send until the draft is read again, and the mail that goes out (the fake door) carries the
// lines in the text part, the HTML with the footer and the logo as a cid picture (never a remote link). No mail leaves the machine.
// a real PNG built in memory (no file, nothing downloaded)
const crcTable = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
function png(w: number, h: number): Uint8Array {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x40)])));
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
const API = process.env.API_URL ?? 'http://127.0.0.1:4110';
interface Mail { to: string[]; subject: string; text: string; html: string | null; attachments: Array<{ filename: string; mimeType: string; base64: string }> }
const outbox = async (): Promise<{ mails: Mail[] }> => (await fetch(`${API}/__e2e/outbox`)).json() as Promise<{ mails: Mail[] }>;

const LINES: Record<Lang, string[]> = {
  en: ['Sara Coordinator', 'Freight Coordinator', '+974 4400 1234', 'Gulf Forwarding Co W.L.L.'],
  ar: ['سارة المنسقة', 'منسقة الشحن', '+974 4400 1234', 'شركة الخليج للشحن ذ.م.م'],
};
const LOGO = png(240, 80);
const DIRTY = (logo: string) => `<style>@import url(http://evil.test/a.css)</style><script>steal()</script>
<table><tr><td><img src="data:image/png;base64,${logo}" alt="Acme"></td><td><b>Sara</b><br>Acme Freight<br>
<a href="https://acme.test/?utm_source=sig&utm_medium=mail">acme.test</a> <a href="https://bit.ly/3abc">brochure</a></td></tr></table>
<img src="https://tracker.test/open.gif" width="1" height="1"><img src="https://cdn.test/banner.png"><form action="http://evil.test"><input name="x"></form>`;

async function footerPage(page: Page, lang: Lang) {
  await page.goto('/account/footer');
  await expect(page.getByTestId('footer-page')).toBeVisible();
  await expectDirection(page, lang);
}
async function fillLines(page: Page, lines: string[]) {
  for (let i = 0; i < 5; i++) await page.getByTestId(`footer-line-${i}`).fill(lines[i] ?? '');
}

test.afterAll(async ({ browser }, info) => {
  // leave Sara with no footer: the other specs send mail and expect none
  const ctx = await browser.newContext({ storageState: `e2e/.auth/sara-${info.project.name === 'ar' ? 'ar' : 'en'}.json`, baseURL: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3110' });
  const page = await ctx.newPage();
  await page.goto('/account');
  await apiSend(page, 'DELETE', '/me/footer').catch(() => undefined);
  await ctx.close();
});

test.describe.serial('my footer', () => {
  test('set up the lines and a logo: the preview shows both layouts and the plain text; a bad logo is refused in plain words; save keeps it', async ({ page }, info) => {
    const lang = langOf(info);
    await footerPage(page, lang);
    await openTip(page, 'footer-note');
    await expect(page.getByTestId('footer-note')).toContainText(lang === 'ar' ? 'أنتم وحدكم' : 'Only you can change it');
    // the rail has the entry (a coordinator's Settings group)
    await expect(page.locator('nav.sidebar a.side-link[href="/account/footer"]')).toHaveCount(1);
    await fillLines(page, LINES[lang]);
    const en = page.frameLocator('[data-testid=preview-frame-en]'), ar = page.frameLocator('[data-testid=preview-frame-ar]');
    await expect(en.locator('body')).toContainText(LINES[lang][0]!);
    await expect(ar.locator('body')).toContainText(LINES[lang][3]!);
    await expect(en.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(ar.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(en.locator('body')).toContainText('Dear Mr Hassan');
    await expect(ar.locator('body')).toContainText('السيد حسان المحترم');
    await expect(page.getByTestId('preview-text')).toHaveText(`-- \n${LINES[lang].join('\n')}`);
    // a picture that is not a PNG or JPEG: refused before anything is sent, in plain words
    await page.getByTestId('footer-logo-input').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    await expect(page.getByTestId('footer-logo-msg')).toContainText(lang === 'ar' ? 'PNG أو JPEG' : 'PNG or JPEG');
    // a disguised one: a PNG name and type over SVG bytes is refused by the server, which reads the bytes
    await page.getByTestId('footer-logo-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
    await expect(page.getByTestId('footer-logo-msg')).toContainText(lang === 'ar' ? 'PNG أو JPEG' : 'PNG or JPEG');
    await expect(page.getByTestId('footer-logo-img')).toHaveCount(0);
    // a real logo
    await page.getByTestId('footer-logo-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(LOGO) });
    await expect(page.getByTestId('footer-logo-img')).toBeVisible();
    await expect(en.locator('img')).toHaveCount(1);
    await expect(ar.locator('img')).toHaveCount(1);
    await expect(en.locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
    await page.getByTestId('footer-save').click();
    await expect(page.getByTestId('footer-save-msg')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('footer-line-0')).toHaveValue(LINES[lang][0]!);
    await expect(page.getByTestId('footer-line-3')).toHaveValue(LINES[lang][3]!);
    await expect(page.getByTestId('footer-logo-img')).toBeVisible();
    await expectNoSidewaysScroll(page);
    const saved = await apiGet<{ lines: string[]; version: number; logo: { type: string } | null }>(page, '/me/footer');
    expect(saved.lines).toEqual(LINES[lang]);
    expect(saved.logo?.type).toBe('image/png');
  });

  test('a dirty HTML footer is cleaned, the page says what was removed, and the picture inside becomes the logo', async ({ page }, info) => {
    const lang = langOf(info);
    await footerPage(page, lang);
    await page.getByTestId('footer-mode').getByRole('button').nth(1).click();
    await page.getByTestId('footer-html-text').fill(DIRTY(Buffer.from(png(160, 50)).toString('base64')));
    await expect(page.getByTestId('removed-scripts')).toContainText('1');
    await expect(page.getByTestId('removed-forms')).toBeVisible();
    await expect(page.getByTestId('removed-remotePictures')).toBeVisible();
    await expect(page.getByTestId('removed-trackingPixels')).toBeVisible();
    await expect(page.getByTestId('removed-trackingLinksCleaned')).toBeVisible();
    await expect(page.getByTestId('removed-trackingLinksDropped')).toBeVisible();
    await expect(page.getByTestId('removed-logo-taken')).toBeVisible();
    const en = page.frameLocator('[data-testid=preview-frame-en]');
    await expect(en.locator('body')).toContainText('Acme Freight');
    await expect(en.locator('script, form, input')).toHaveCount(0);
    await expect(en.locator('a[href*="utm_"], a[href*="bit.ly"]')).toHaveCount(0);
    await expect(en.locator('a[href="https://acme.test/"]')).toHaveCount(1);
    await expect(en.locator('img[src^="http"]')).toHaveCount(0);
    await expect(page.getByTestId('preview-text')).toContainText('Acme Freight');
    await expectNoSidewaysScroll(page);
    await page.getByTestId('footer-save').click();
    await expect(page.getByTestId('footer-save-msg')).toBeVisible();
    // what is kept is the cleaned HTML, and nothing of the dirty parts
    const saved = await apiGet<{ mode: string; html: string }>(page, '/me/footer');
    expect(saved.mode).toBe('html');
    expect(saved.html).not.toMatch(/script|evil\.test|tracker\.test|cdn\.test|bit\.ly|utm_|<form|@import/i);
    expect(saved.html).toContain('cid:marsa-footer-logo');
    // back to the lines for the rest of the file (and put the logo back as it was)
    await page.getByTestId('footer-mode').getByRole('button').nth(0).click();
    await fillLines(page, LINES[lang]);
    await page.getByTestId('footer-save').click();
    await expect(page.getByTestId('footer-save-msg')).toBeVisible();
    await page.getByTestId('footer-logo-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(LOGO) });
    await expect(page.getByTestId('footer-logo-img')).toBeVisible();
    await page.getByTestId('footer-save').click();
    await expect(page.getByTestId('footer-save-msg')).toBeVisible();
    expect((await apiGet<{ mode: string; lines: string[] }>(page, '/me/footer')).lines).toEqual(LINES[lang]);
  });

  test('a quotation draft shows the footer block under the words; a changed footer holds Send until it is read again; the mail has text, HTML and the cid logo', async ({ page }, info) => {
    const lang = langOf(info);
    await page.goto('/rfqs');
    const list = await apiGet<{ items: Array<{ id: string; customer: string | null }> }>(page, '/rfqs?tab=all');
    const row = list.items.find((r) => r.customer === `Footer Ready ${lang}`);
    expect(row, 'the seed holds the footer RFQ').toBeTruthy();
    await page.goto(paneUrl(row!.id, 'price_quotation'));
    await answerOption(page);
    if (lang === 'ar') await page.getByTestId('quotation-language').selectOption('ar');
    await page.getByTestId('quotation-make').click();
    const draft = page.getByTestId('quotation-draft');
    await expect(draft).toBeVisible();
    // the footer block, read-only, under the words
    const block = draft.getByTestId('draft-footer');
    await expect(block).toBeVisible();
    await expect(block).toContainText(LINES[lang][0]!);
    await expect(block).toContainText(LINES[lang][3]!);
    await expect(draft.getByTestId('draft-footer-logo')).toBeVisible();
    await expect(draft.getByTestId('draft-body')).not.toHaveValue(new RegExp(LINES[lang][3]!));   // the words and the footer are kept apart
    await expect(page.getByTestId('draft-send')).toBeEnabled();
    // the person changes their footer after the draft was made: Send waits
    const changed = [...LINES[lang].slice(0, 3), lang === 'ar' ? 'شركة الخليج الجديدة' : 'Gulf Forwarding New Name'];
    await apiSend(page, 'PUT', '/me/footer', { mode: 'lines', lines: changed });
    await page.reload();
    await expect(page.getByTestId('notice-footer-changed')).toBeVisible();
    await expect(page.getByTestId('draft-send')).toBeDisabled();
    await expect(page.getByTestId('draft-footer')).toContainText(LINES[lang][3]!);   // what was read is still what is shown
    await page.getByTestId('draft-footer-refresh').click();
    await expect(page.getByTestId('notice-footer-changed')).toHaveCount(0);
    await expect(page.getByTestId('draft-footer')).toContainText(changed[3]!);
    await expect(page.getByTestId('draft-send')).toBeEnabled();
    const before = (await outbox()).mails.length;
    await page.getByTestId('draft-send').click();
    await expect(page.getByTestId('quotation-sent')).toBeVisible();
    const mails = (await outbox()).mails;
    expect(mails.length).toBe(before + 1);
    const m = mails.at(-1)!;
    expect(m.text).toContain(`-- \n${changed.join('\n')}`);
    expect(m.text).not.toContain(LINES[lang][3]!);
    expect(m.html).toContain('data-marsa-footer');
    expect(m.html).toContain(changed[3]!);
    expect(m.html).toContain('src="cid:marsa-footer-logo"');
    expect(m.html).not.toMatch(/src="https?:/);
    const logo = m.attachments.find((a) => a.mimeType === 'image/png');
    expect(logo, 'the logo travels inside the mail').toBeTruthy();
    const sent = Buffer.from(logo!.base64, 'base64');   // the logo is re-encoded on upload (shrunk, no metadata): a PNG that fits the caps
    expect(sent.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(sent.length).toBeLessThanOrEqual(150 * 1024);
    expect(m.attachments.some((a) => a.mimeType === 'application/pdf')).toBe(true);
  });

  test('removing the footer: the page says so, and the next draft has none', async ({ page }, info) => {
    const lang = langOf(info);
    await footerPage(page, lang);
    await page.getByTestId('footer-remove').click();
    await page.getByTestId('footer-remove-yes').click();
    await expect(page.getByTestId('footer-save-msg')).toBeVisible();
    await expect(page.getByTestId('footer-line-0')).toHaveValue('');
    await expect(page.getByTestId('footer-logo-img')).toHaveCount(0);
    await expect(page.getByTestId('preview-text')).toHaveText(lang === 'ar' ? 'لا يوجد تذييل بعد.' : 'No footer yet.');
    expect((await apiGet<{ exists: boolean }>(page, '/me/footer')).exists).toBe(false);
  });
});

test.describe('only a coordinator has a footer page', () => {
  test.use({ who: 'admin' });
  test('the Admin: no entry in the rail and the page does not exist', async ({ page }) => {
    await page.goto('/team');
    await expect(page.locator('nav.sidebar a.side-link[href="/account/footer"]')).toHaveCount(0);
    const r = await page.request.get('/api/proxy/me/footer');
    expect(r.status()).toBe(404);
    await page.goto('/account/footer');
    await expect(page.getByTestId('footer-page')).toHaveCount(0);
  });
});
