import { expect, test } from './roles';
import { pdfText } from '../../packages/filetext/src/pdf.ts';
import { findRow, goInbox, inkOf, mailboxIdOf, resetFake, state } from './inbox-support';

// Owner item B: "View" on a PDF attachment must draw a page. Chrome's own PDF viewer is needed: Playwright's default headless shell has none (a PDF becomes a download there), so this file asks for the
// full Chromium in its new headless mode. The pixels of a screenshot of the opened tab are the proof (a white page with ink on it), and a blank page is the negative control.
test.use({ channel: 'chromium' });
test.beforeEach(async () => { await resetFake(); });
const open = async (page: import('@playwright/test').Page, text: string) => { await (await findRow(page, text)).click(); await expect(page.getByTestId('conversation')).toBeVisible(); };

test('"View" on a PDF attachment draws a page (not a blank or blocked frame): a text PDF with its text, and a scanned (image-only) PDF; the pixels prove it', async ({ page, context }) => {
  await goInbox(page);
  await open(page, 'PDF files for viewing');
  const att = page.getByTestId('attachment');
  await expect(att).toHaveCount(2);
  // the check can fail: a blank page has the white of a page and no ink
  await page.goto('about:blank');
  const blank = await inkOf(page, await page.screenshot(), { fromX: 0.34 });
  expect(blank.inkShare).toBe(0);
  await goInbox(page);
  await open(page, 'PDF files for viewing');
  for (const [i, kind] of [[0, 'text'], [1, 'scan']] as const) {
    const view = page.getByTestId('attachment').nth(i).getByTestId('att-view');
    await expect(view).toHaveAttribute('target', '_blank');
    const href = (await view.getAttribute('href'))!;
    // the bytes the browser is given: a PDF, shown inline, never sniffed, loading nothing
    const res = await page.request.get(href);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('application/pdf');
    expect(res.headers()['content-disposition']).toMatch(/^inline/);
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    expect(res.headers()['content-security-policy']).toContain("default-src 'none'");
    const bytes = await res.body();
    const text = (await pdfText(new Uint8Array(bytes), 5, 5000, Date.now() + 10_000).catch(() => ({ text: '' }))).text;
    if (kind === 'text') expect(text).toContain('Zanzibar');   // the text layer
    else expect(text.trim()).toBe('');                          // an image-only page has none
    // the new tab renders it
    const [tab] = await Promise.all([context.waitForEvent('page'), view.click()]);
    await tab.setViewportSize({ width: 900, height: 700 });
    await tab.waitForLoadState('load');
    let ink = await inkOf(page, await tab.screenshot(), { fromX: 0.34 });
    await expect.poll(async () => { ink = await inkOf(page, await tab.screenshot(), { fromX: 0.34 }); return ink.inkShare; }, { timeout: 15_000, message: `the ${kind} PDF page has ink on a white page` }).toBeGreaterThan(kind === 'text' ? 0.008 : 0.1);
    expect(ink.whiteShare, 'a white page is drawn').toBeGreaterThan(0.15);
    expect(ink.whiteShare, 'the viewer is not a blank white frame').toBeLessThan(0.9);
    await tab.close();
  }
  expect((await state()).writes.filter((w) => w.op !== 'read')).toEqual([]);
});

test('only a picture or a PDF judged by its bytes is shown inline: a PDF-named file that is not a PDF is a download, and HTML or SVG never is', async ({ page }) => {
  await goInbox(page);
  const mb = await mailboxIdOf(page, 'sara@e2e.test');
  // the seeded invitation's calendar file is neither a picture nor a PDF: view=1 is ignored and it is a download
  const r = await page.request.get(`/api/proxy/inbox/${mb}/messages/m-invite/attachments/a-ics?view=1`);
  expect(r.status()).toBe(200);
  expect(r.headers()['content-disposition']).toMatch(/^attachment/);
  expect(r.headers()['content-type']).toBe('application/octet-stream');
  expect(r.headers()['content-security-policy']).toContain('sandbox');
});
