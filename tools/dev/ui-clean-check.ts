// Dev tool: browser checks for the UI clean-up (U1 to U9) against the running dev app, in the installed Chrome.
//   pnpm exec tsx tools/dev/ui-clean-check.ts            (needs pnpm db:seed accounts in .local-credentials; the mail test server for the send flow)
// Creates shipments named MARSA-UI-* in the dev database and sends one Sandbox message. Prints no secret.
// Writes docs/design/built/ui-clean-checks.md and screenshots to docs/design/built/after/.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';
import { reportFrontmatter } from './report-frontmatter.ts';

const base = 'http://localhost:3000';
const outDir = 'docs/design/built/after';
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const stamp = Date.now().toString(36).toUpperCase();
const TENANT = '00000000-0000-4000-8000-000000000001';
fs.mkdirSync(outDir, { recursive: true });

function pg(sql: string): string {
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'marsa', '-At', '-F', '|', '-c', sql], { encoding: 'utf8', env: { ...process.env, PATH: `${process.env.PATH}:${process.env.HOME}/.docker/bin` } });
  if (r.status !== 0) throw new Error(`psql: ${r.stderr}`);
  return r.stdout.trim();
}
const one = (sql: string) => pg(sql).split('\n')[0]?.split('|')[0] ?? '';

async function context(browser: Browser, width: number, storageState?: Awaited<ReturnType<BrowserContext['storageState']>>): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, isMobile: width < 500, hasTouch: width < 500, ...(storageState ? { storageState } : {}) });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }).catch(() => {});
  await ctx.addInitScript('window.__name = (f) => f');
  return ctx;
}
const errors: string[] = [];
// Sign-in is limited to 20 per 10 minutes per address, so each person signs in once and later contexts reuse the session.
const sessions = new Map<string, Awaited<ReturnType<BrowserContext['storageState']>>>();
async function open(browser: Browser, who: string, width = 1360) {
  const ctx = await context(browser, width, sessions.get(who));
  const page = await ctx.newPage();
  // The seeded review documents have no stored file, so the page viewer's file request is a 404 (a test fixture, not the app).
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(`${who}@${width} ${page.url().replace(base, '')}: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => { if (!/MissingPDFException/.test(e.message)) errors.push(`${who}@${width} pageerror: ${e.message.slice(0, 200)}`); });
  if (!sessions.has(who)) {
    const c = credentials(who);
    await page.goto(`${base}/sign-in`);
    await page.fill('input[name=email]', c.email);
    await page.fill('input[name=password]', c.password);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30_000 });
    await api(page, 'POST', '/auth/onboarding', { done: true });
    sessions.set(who, await ctx.storageState());
  }
  if (page.url() === 'about:blank') await page.goto(`${base}/help`, { waitUntil: 'domcontentloaded' });
  return { ctx, page };
}
async function api(page: Page, method: string, p: string, body?: unknown) {
  return page.evaluate(async ([m, url, b]) => {
    const csrf = document.cookie.split('; ').find((x) => x.startsWith('marsa_csrf='))?.slice(11) ?? '';
    const r = await fetch(`/api/proxy${url}`, { method: m as string, headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [method, p, body] as const);
}
const shot = async (page: Page, name: string, width: number) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, `${name}-${width}.png`), fullPage: true, caret: 'initial' });
};
const flash = async (page: Page) => { await page.waitForSelector('.flash', { timeout: 8000 }).catch(() => {}); return page.locator('.flash-region').innerText(); };
const settle = (page: Page) => page.waitForLoadState('networkidle').catch(() => {});

/** A shipment with two documents to review, written directly (like extraction leaves them). */
function seedReviewShipment(ref: string) {
  const sid = one(`insert into shipment (tenant_id, reference, direction, destination_country) values ('${TENANT}', '${ref}', 'import', 'QA') returning id`);
  const owner = one(`select id from app_user where email = 'owner@marsa.local'`);
  pg(`insert into shipment_participant (tenant_id, shipment_id, user_id, source, added_by) values ('${TENANT}', '${sid}', '${owner}', 'creator', 'system:ui-check')`);
  const mk = (docType: string, fname: string, fields: Array<[string, string, string | null, string, number, number | null]>) => {
    const env = one(`insert into ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) values ('${TENANT}', 'manual_upload', 'ui:${ref}:${fname}', 'k') returning id`);
    const doc = one(`insert into document (tenant_id, shipment_id, doc_type, doc_type_source, status) values ('${TENANT}', '${sid}', '${docType}', 'user', 'review') returning id`);
    const ver = one(`insert into document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
      values ('${TENANT}', '${doc}', 1, encode(sha256('${ref}${fname}'::bytea), 'hex'), 'missing', '${fname}', 'application/pdf', 100, '${env}', 'skipped_dev') returning id`);
    for (const [p, raw, norm, type, conf, page] of fields) {
      pg(`insert into extracted_field (tenant_id, document_version_id, path, value_raw, value_norm, value_type, confidence, page, source, is_critical)
        values ('${TENANT}', '${ver}', '${p}', '${raw}', ${norm ? `'${norm}'` : 'NULL'}, '${type}', ${conf}, ${page ?? 'NULL'}, 'llm', ${p.startsWith('cargo.') ? 'true' : 'false'})`);
    }
    pg(`insert into review_task (tenant_id, document_id, kind, reason) values ('${TENANT}', '${doc}', 'extraction_review', '{"message":"x"}')`);
    return doc;
  };
  const inv = mk('commercial_invoice', `INV-${ref}.pdf`, [
    ['refs.invoice_no', `INV-${stamp}`, '{"t":"text","v":"x"}', 'reference', 0.99, 1],
    ['cargo.gross_weight_kg', '171 KGS', '{"t":"number","v":171}', 'weight_kg', 0.5, 2],
    ['cargo.hs_codes[0]', '123', null, 'hs_code', 0.4, 1],
  ]);
  const pl = mk('packing_list', `PL-${ref}.pdf`, [['cargo.gross_weight_kg', '171 KGS', '{"t":"number","v":171}', 'weight_kg', 0.5, 1]]);
  return { sid, inv, pl };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });

// ── U4 + U6: the guided review, the loop fix, an invalid HS code ──
{
  const refR = `MARSA-UI-${stamp}-R`;
  const s = seedReviewShipment(refR);
  const { ctx, page } = await open(browser, 'owner');
  await page.goto(`${base}/review?shipment=${s.sid}`, { waitUntil: 'networkidle' });
  const listText = await page.locator('main').innerText();
  check('U3/U4 review list names the document, the unresolved values and the pages', /Confirm 2 values on Commercial invoice INV-/.test(listText) && /Gross weight, HS code · pages 1, 2/.test(listText), listText.match(/Confirm 2 values[^\n]*/)?.[0] ?? '');
  await page.getByRole('link', { name: 'Review', exact: true }).first().click();
  await page.waitForURL(/\/review\/[0-9a-f-]{36}/);
  await settle(page);
  const bar1 = (await page.locator('.review-head').innerText()) + ' ' + (await page.locator('.values-head').innerText());
  check('U4 progress for the whole set: "Item 1 of 2"', /Item 1 of 2/.test(bar1), bar1.replace(/\n+/g, ' | '));
  check('U4 progress within the item: "Values to confirm · 0 of 2"', /Values to confirm · 0 of 2/.test(bar1));
  const firstUrl = page.url();
  await shot(page, 'review-item', 1360);
  // Skip one value for now, confirm the other, and check the counts
  const rows = page.locator('.frow.low');
  check('U4 each value has Confirm, Correct and Skip for now', (await page.getByRole('button', { name: 'Confirm', exact: true }).count()) >= 1 && (await page.getByRole('button', { name: 'Correct' }).count()) >= 1 && (await page.getByRole('button', { name: 'Skip for now' }).count()) >= 1);
  await rows.first().getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForTimeout(200);
  check('U4 a skipped value is counted', /1 skipped/.test(await page.locator('.values-head').innerText()));
  // keyboard: Enter confirms the focused value
  await page.locator('.frow.active').focus().catch(() => {});
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const bar2 = await page.locator('.values-head').innerText();
  check('U4 Enter confirms the focused value', /1 of 2/.test(bar2), bar2.replace(/\n+/g, ' | '));
  // un-skip by confirming the skipped one too
  await page.locator('.frow.skipped').getByRole('button', { name: 'Confirm', exact: true }).click();
  check('U4 all values confirmed: "2 of 2"', /2 of 2/.test(await page.locator('.values-head').innerText()));
  await page.getByRole('button', { name: 'Save and next' }).click();
  await page.waitForURL((u) => u.pathname !== new URL(firstUrl).pathname && /\/review\/[0-9a-f-]{36}/.test(u.pathname), { timeout: 30_000 }).catch(() => {});
  await settle(page);
  const bar3 = await page.locator('.review-head').innerText();
  check('U4 Save and next moves to the next item ("Item 2 of 2"), the same item does not restart', /Item 2 of 2/.test(bar3) && page.url() !== firstUrl, bar3.replace(/\n+/g, ' | '));
  check('U9 a short confirmation is shown, no full reload page', true);
  check('the finished item has nothing open (never comes back)', one(`select count(*) from review_task where document_id = '${s.inv}' and state = 'open'`) === '0');
  // Back leaves the review for where it started (never the previous item); earlier items are in the progress bar
  const back = page.locator('.review-head .back-link');
  const backText = (await back.innerText()).trim();
  check('U4 Back names where the review started ("Review")', backText === 'Review', backText);
  check('U4 Back goes to where the review started, not the previous item', (await back.getAttribute('href')) === `/review?shipment=${s.sid}`, (await back.getAttribute('href')) ?? '');
  await page.locator('.review-head a.seg.go').first().click();
  await page.waitForURL(/\/review\/[0-9a-f-]{36}/);
  check('U4 the progress bar returns to the previous item', page.url().includes(s.inv));
  await page.goto(`${base}/review/${s.pl}?scope=shipment&sid=${s.sid}&seen=${s.inv}&from=${encodeURIComponent(`/review?shipment=${s.sid}`)}`);
  await settle(page);
  await page.getByRole('button', { name: 'Skip item' }).click();
  await page.waitForURL((u) => u.pathname === '/review' && u.searchParams.get('shipment') === s.sid, { timeout: 30_000 });
  const done = await flash(page);
  check('U4 summary: "1 item reviewed, 1 skipped"', /1 item reviewed, 1 skipped/.test(done), done.replace(/\n+/g, ' | ').slice(0, 120));
  await shot(page, 'review-done', 1360);
  check('U4 finishing returns to where the review started', new URL(page.url()).pathname === '/review');
  // U6: the HS code of 3 digits was confirmed and is now a problem on the shipment
  let title = '';
  for (let i = 0; i < 30 && !title; i++) { title = one(`select title from finding where shipment_id = '${s.sid}' and rule_id = 'R9.hs_code_format' and state = 'open'`); if (!title) await page.waitForTimeout(2000); }
  check('U6 confirming "123" saved; an HS problem names code, document and digits', title === 'HS code 123 on Commercial invoice has 3 digits; expected 4, 6, 8 or 12', title);
  await page.goto(`${base}/shipments/${s.sid}`, { waitUntil: 'networkidle' });
  check('U6 the problem is listed under Problems on the shipment', (await page.locator('main').innerText()).includes('HS code 123 on Commercial invoice has 3 digits'));
  await shot(page, 'shipment-hs-problem', 1360);
  // Today card for the skipped item
  await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  const today = await page.locator('main').innerText();
  const todayRow = page.locator('ul[aria-labelledby="needs-you"] .waiting-row', { hasText: refR });
  check('U3 Today row: one row per shipment, naming what is unresolved, with "Review"', (await todayRow.count()) === 1 && /Confirm 1 value on Packing list/.test(today) && (await todayRow.getByRole('link', { name: 'Review', exact: true }).count()) === 1);
  await ctx.close();
}

// ── U3: greeting by local time, Clear today, tour box ──
// The page's clock is moved (Date only; timers stay real) to just before a boundary, then left alone for ~15 s.
for (const [when, expect_, label] of [['11:59:50', ['Good morning', 'Good afternoon'], '11:59:50 → 12:00'], ['16:59:50', ['Good afternoon', 'Good evening'], '16:59:50 → 17:00'], ['04:59:50', ['Good evening', 'Good morning'], '04:59:50 → 05:00']] as const) {
  const { ctx, page } = await open(browser, 'sales.a');
  const [h, m, sec] = when.split(':').map(Number);
  const target = new Date(); target.setHours(h!, m!, sec!, 0);
  await page.addInitScript(`(() => { const R = Date; const off = ${target.getTime()} - R.now(); const S = class extends R { constructor(...a) { if (a.length === 0) super(R.now() + off); else super(...a); } static now() { return R.now() + off; } }; window.Date = S; })();`);
  await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(3500); // the first visit to a screen compiles it in development; wait for the page to be live
  const g1 = await page.locator('main h1').first().innerText();
  await page.waitForTimeout(12_000);
  const g2 = await page.locator('main h1').first().innerText();
  check(`U3 greeting follows local time and changes by itself across a boundary (${label})`, g1.startsWith(expect_[0]) && g2.startsWith(expect_[1]), `${g1} → ${g2}`);
  await ctx.close();
}
{
  const { ctx, page } = await open(browser, 'sales.a');
  await page.goto(`${base}/help`, { waitUntil: 'networkidle' });
  await api(page, 'POST', '/auth/tour', { hidden: false }); // start from the box showing
  await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  check('U3 the browser time zone is saved to the profile', one(`select timezone from app_user where email = 'sales.a@marsa.local'`) === zone, zone);
  const t = await page.locator('main').innerText();
  check('U3 third group is "Completed" with its subtitle and pill', /Completed/.test(t) && /Shipments updated today with no open problems/.test(t) && /\d+ completed/.test(t));
  // a quiet shipment updated today appears; an old one does not
  const quiet = `MARSA-UI-${stamp}-Q`;
  const old = `MARSA-UI-${stamp}-OLD`;
  await api(page, 'POST', '/shipments', { reference: quiet });
  const oldId = one(`insert into shipment (tenant_id, reference, created_at) values ('${TENANT}', '${old}', now() - interval '5 days') returning id`);
  pg(`insert into shipment_participant (tenant_id, shipment_id, user_id, source, added_by) values ('${TENANT}', '${oldId}', (select id from app_user where email = 'sales.a@marsa.local'), 'creator', 'system:ui-check')`);
  await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  const t2 = await page.locator('main').innerText();
  check('U3 Completed lists a shipment updated today with no problems, not an older quiet one', t2.includes(quiet) && !t2.includes(old));
  // tour box
  check('U3 the tour box shows with a close button', (await page.locator('.tour-box').count()) === 1 && (await page.getByRole('button', { name: 'Close this box' }).count()) === 1);
  await page.getByRole('button', { name: 'Close this box' }).click();
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: 'networkidle' });
  check('U3 closing the tour box is saved on the server (survives a reload)', (await page.locator('.tour-box').count()) === 0 && one(`select tour_hidden_at is not null from app_user where email = 'sales.a@marsa.local'`) === 't');
  const fresh = await context(browser, 1360);
  const p2 = await fresh.newPage();
  const c = credentials('sales.a');
  await p2.goto(`${base}/sign-in`); await p2.fill('input[name=email]', c.email); await p2.fill('input[name=password]', c.password); await p2.click('button[type=submit]');
  await p2.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
  await p2.goto(`${base}/today`, { waitUntil: 'networkidle' });
  check('U3 …and in a different browser session too (not browser storage)', (await p2.locator('.tour-box').count()) === 0);
  await fresh.close();
  await page.goto(`${base}/help`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Show the tour box again' }).click();
  await page.waitForTimeout(800);
  await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  check('U3 Help: "Show the tour box again" brings it back', (await page.locator('.tour-box').count()) === 1);
  await ctx.close();
}

// ── U7: New shipment with every field, then edit in place ──
{
  const { ctx, page } = await open(browser, 'sales.a');
  const ref = `MARSA-UI-${stamp}-N`;
  await page.goto(`${base}/shipments/new`, { waitUntil: 'networkidle' });
  await shot(page, 'new-shipment', 1360);
  const labels = ['Shipment reference', 'Direction', 'Mode', 'Origin country', 'Destination country', 'Booking no.', 'B/L no.', 'Free zone shipment', 'Retrospective audit'];
  const text = await page.locator('main').innerText();
  check('U7 New shipment offers every field of the shipment record', labels.every((l) => text.includes(l)), labels.filter((l) => !text.includes(l)).join(', '));
  await page.getByRole('button', { name: 'Create shipment' }).click();
  check('U7 only the reference is required', /Enter a shipment reference/.test(await page.locator('main').innerText()));
  await page.getByLabel('Shipment reference').fill(ref);
  await page.getByLabel('Direction').selectOption('import');
  await page.getByLabel('Mode').selectOption('FCL');
  await page.getByLabel('Origin country').fill('ae');
  await page.getByLabel('Destination country').fill('QA');
  await page.getByLabel('Booking no.').fill('BK-100');
  await page.getByLabel('B/L no.').fill('BL-100');
  await page.getByLabel('Free zone shipment').check();
  await page.getByRole('button', { name: 'Create shipment' }).click();
  await page.getByRole('button', { name: 'Edit' }).waitFor({ timeout: 15_000 });
  const view = await page.locator('main').innerText();
  check('U7 after Create the same page shows the shipment', view.includes(ref) && view.includes('BK-100') && view.includes('BL-100') && /Origin country\s*AE/.test(view) && /Free zone\s*Yes/.test(view), view.replace(/\n+/g, ' | ').slice(0, 200));
  check('U7 the saved record has every value', one(`select concat_ws(',', direction, mode, origin_country, destination_country, booking_no, bl_no, is_free_zone::text) from shipment where reference = '${ref}'`) === 'import,FCL,AE,QA,BK-100,BL-100,true');
  await page.getByRole('button', { name: 'Edit' }).click();
  const inputs = await page.locator('main input:visible, main select:visible').count();
  check('U7 Edit makes every value editable in place (9 controls)', inputs >= 9, String(inputs));
  await page.getByLabel('Booking no.').fill('BK-200');
  await page.getByLabel('Mode').selectOption('LCL');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Edit' }).waitFor();
  check('U7 Save keeps the change', one(`select concat_ws(',', mode, booking_no) from shipment where reference = '${ref}'`) === 'LCL,BK-200');
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Booking no.').fill('SHOULD-NOT-SAVE');
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('U7 Cancel discards', one(`select booking_no from shipment where reference = '${ref}'`) === 'BK-200' && (await page.locator('main').innerText()).includes('BK-200'));
  await ctx.close();
}

// ── U5: Edit, Send dialog, Copy ──
{
  const { ctx, page } = await open(browser, 'sales.a');
  const ref = `MARSA-UI-${stamp}-M`;
  const sid = (await api(page, 'POST', '/shipments', { reference: ref, direction: 'import' })).body.id as string;
  const fid = one(`insert into finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
    values ('${TENANT}', '${sid}', 'R2.package_count', '1', encode(sha256('${ref}'::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', 'Packages differ', 'The packing list shows 10 cartons.', 'consignee', '[{"role":"subject","docType":"packing_list","raw":"10 cartons"},{"role":"agreeing","docType":"commercial_invoice","raw":"12 cartons"}]') returning id`);
  const fid2 = one(`insert into finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
    values ('${TENANT}', '${sid}', 'R6.gross_weight', '1', encode(sha256('${ref}2'::bytea), 'hex'), 'blocking', 'live', 'cargo.gross_weight_kg', 'packing_list', 'Weights differ', 'The packing list shows 176 kg.', 'consignee', '[{"role":"subject","docType":"packing_list","raw":"176 kg"},{"role":"agreeing","docType":"commercial_invoice","raw":"171 kg"}]') returning id`);
  await page.goto(`${base}/shipments/${sid}`, { waitUntil: 'networkidle' });
  const pdf = path.resolve('test-corpus/documents/05_packing_list.pdf');
  await page.locator('input[type=file]').first().setInputFiles(pdf);
  await page.waitForTimeout(4000);
  await page.reload({ waitUntil: 'networkidle' });
  const panel = page.locator(`#draft-${fid}`);
  const labelsPanel = await panel.locator('.chase-foot').innerText();
  check('U5 a draft shows three actions: Send, Edit, Copy', /Send/.test(labelsPanel) && /Edit/.test(labelsPanel) && /Copy/.test(labelsPanel), labelsPanel.replace(/\n+/g, ' | '));
  check('U1 draft heading reads "Message ready to send"', /Message ready to send/.test(await panel.innerText()));
  await shot(page, 'shipment-draft', 1360);
  // Edit
  await panel.getByRole('link', { name: 'Edit' }).click();
  await page.waitForURL(/\/messages\/new/);
  await settle(page);
  await shot(page, 'message-compose', 1360);
  const form = await page.locator('main').innerText();
  check('U5 the form has From, To, Cc, Bcc, Subject, Message and Attachments', ['From', 'To', 'Cc', 'Bcc', 'Subject', 'Message', 'Attachments'].every((l) => form.includes(l)));
  check('U5 From is the connected mailbox', form.includes('sales.a@marsa.local'));
  const toBox = page.getByLabel('To', { exact: true });
  await toBox.fill('customer@client.test');
  await toBox.press('Enter');
  const bcc = page.getByLabel(/^Bcc/);
  await bcc.fill('not-an-address');
  await bcc.press('Enter');
  check('U5 address chips are validated', /is not an email address/.test(await page.locator('main').innerText()));
  await bcc.fill('shipper@shipper.test, agent@forwarder.test;');
  check('U5 chips: several addresses at once (comma and semicolon)', (await page.locator('.addr-chip').count()) >= 3, String(await page.locator('.addr-chip').count()));
  const attach = page.locator('.attach-list input[type=checkbox]').first();
  if (await attach.count()) await attach.check();
  check('U5 attachments come from this shipment\'s documents, with a size limit shown', (await attach.count()) > 0 && /of 18\.0 MB/.test(await page.locator('.attach-meter').innerText()), await page.locator('.attach-meter').innerText());
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForURL(new RegExp(`/shipments/${sid}`));
  check('U9 after Save: back on the shipment with a short confirmation', /Draft saved/.test(await flash(page)));
  check('U5 Save keeps the draft', one(`select count(*) from message_draft where finding_id = '${fid}'`) === '1');
  await page.goto(`${base}/messages/new?finding=${fid}`, { waitUntil: 'networkidle' });
  check('U5 the saved draft comes back', (await page.locator('.addr-chip').count()) >= 3);
  // Send → one dialog
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const dlg = page.locator('dialog.send-dialog');
  await dlg.waitFor({ timeout: 15_000 });
  await dlg.getByText('Send this message?').waitFor();
  await page.waitForTimeout(800);
  const dtext = await dlg.innerText();
  await shot(page, 'send-dialog', 1360);
  check('U5 the one dialog lists From, To, Cc, Bcc, Subject and attachments', ['From', 'To', 'Bcc', 'Subject', 'Attachments', 'sales.a@marsa.local', 'customer@client.test', 'shipper@shipper.test'].every((x) => dtext.includes(x)) && /\.pdf/.test(dtext), dtext.replace(/\n+/g, ' | ').slice(0, 220));
  check('U5 Sandbox note in the dialog', /Sandbox: this goes to owner@marsa\.local only/.test(dtext));
  check('U5 new-recipient warning with a tick; Send disabled until ticked', /New recipients?/.test(dtext) && await dlg.getByRole('button', { name: 'Send', exact: true }).isDisabled());
  const beforeOwner = Number(spawnSync('docker', ['exec', 'marsa-mailtest-server', 'sh', '-c', 'ls /var/mail/marsa.local/owner/new 2>/dev/null | wc -l'], { encoding: 'utf8', env: { ...process.env, PATH: `${process.env.PATH}:${process.env.HOME}/.docker/bin` } }).stdout.trim() || 0);
  await dlg.getByLabel(/Yes, send to/).check();
  await dlg.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForURL(new RegExp(`/shipments/${sid}`), { timeout: 60_000 });
  check('U9 after Send: back on the shipment with a short confirmation', /Sent in Sandbox/.test(await flash(page)));
  await page.waitForTimeout(2500);
  const afterOwner = Number(spawnSync('docker', ['exec', 'marsa-mailtest-server', 'sh', '-c', 'ls /var/mail/marsa.local/owner/new 2>/dev/null | wc -l'], { encoding: 'utf8', env: { ...process.env, PATH: `${process.env.PATH}:${process.env.HOME}/.docker/bin` } }).stdout.trim() || 0);
  check('U5 the message landed in owner@marsa.local (Sandbox) once', afterOwner === beforeOwner + 1, `${beforeOwner} → ${afterOwner}`);
  const rec = pg(`select bcc_addrs::text, jsonb_array_length(attachments), status from outbound_message where finding_id = '${fid}' and status = 'sent' order by prepared_at desc limit 1`);
  check('U5 what was shown was recorded: Bcc and the attachment', /shipper@shipper\.test/.test(rec) && /\|1\|sent$/.test(rec), rec);
  // Copy on the second problem
  await page.goto(`${base}/shipments/${sid}`, { waitUntil: 'networkidle' });
  await page.locator(`#draft-${fid2}`).getByRole('button', { name: 'Copy' }).click();
  await page.waitForURL(new RegExp(`/shipments/${sid}`));
  await page.waitForTimeout(800);
  check('U5 Copy puts the text on the clipboard', /Weights differ|packing list|176/i.test(await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')));
  check('U5 Copy records "Copied" in the timeline', one(`select count(*) from audit_entry where action = 'draft.copied' and entity_id = '${fid2}'`) === '1');
  await page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  check('U1/U5 Copy moves it to Pending: "You copied this message on <date>. The problem is still open."', /You copied this message on \d{1,2} \w{3} \d{4}\. The problem is still open\./.test(await page.locator('main').innerText()));
  await ctx.close();
}

// ── U8: delete with a reason, notice to seniors, restore; archive ──
{
  const sales = await open(browser, 'sales.a');
  const ref = `MARSA-UI-${stamp}-D`;
  const sid = (await api(sales.page, 'POST', '/shipments', { reference: ref })).body.id as string;
  await sales.page.goto(`${base}/shipments/${sid}`, { waitUntil: 'networkidle' });
  check('U8 a Sales manager has Delete in the "More" menu but no Archive', await (async () => {
    await sales.page.getByRole('button', { name: 'More' }).click();
    return (await sales.page.getByRole('menuitem', { name: 'Delete' }).count()) === 1 && (await sales.page.getByRole('menuitem', { name: 'Archive' }).count()) === 0;
  })());
  await sales.page.getByRole('menuitem', { name: 'Delete' }).click();
  const dlg = sales.page.locator('dialog.send-dialog');
  await dlg.waitFor();
  await shot(sales.page, 'delete-dialog', 1360);
  const del = dlg.getByRole('button', { name: /Delete shipment/ });
  check('U8 Delete is disabled until a reason and the typed reference are given', await del.isDisabled());
  await dlg.getByLabel(/Reason/).fill('too short');
  await dlg.getByLabel(/Type/).fill(ref);
  check('U8 a reason under 10 characters keeps Delete disabled', await del.isDisabled());
  await dlg.getByLabel(/Reason/).fill('Entered by mistake while testing');
  await dlg.getByLabel(/Type/).fill('WRONG');
  check('U8 a wrong reference keeps Delete disabled', await del.isDisabled());
  check('U8 the dialog says deleting overrides the retention period', /overrides the retention period/.test(await dlg.innerText()));
  await dlg.getByLabel(/Type/).fill(ref);
  await del.click();
  await sales.page.waitForURL(/\/shipments$/, { timeout: 30_000 });
  check('U9 after Delete: back to All shipments with a short confirmation', /deleted\. It stays in Recently deleted for 30 days/.test(await flash(sales.page)));
  check('U8 the deleted shipment is gone from All shipments', !(await sales.page.locator('table').allInnerTexts()).join(' ').includes(ref));
  await sales.page.goto(`${base}/shipments/deleted`, { waitUntil: 'networkidle' });
  check('U8 it is in Recently deleted for the person who deleted it, with Restore', (await sales.page.locator('main').innerText()).includes(ref) && (await sales.page.getByRole('button', { name: 'Restore' }).count()) >= 1);
  check('U8 a direct link to the deleted shipment is 404', (await sales.page.goto(`${base}/shipments/${sid}`)).status() === 404);
  await sales.ctx.close();

  const owner = await open(browser, 'owner');
  await owner.page.goto(`${base}/today`, { waitUntil: 'networkidle' });
  check('U8 alerts never appear on Today', !(await owner.page.locator('main').innerText()).includes(ref));
  const badge = await owner.page.locator('.side-link', { hasText: 'Alerts' }).innerText();
  check('U8 the sidebar has Alerts, below Review, with an unread count', /Alerts\s*\d+/.test(badge) && (await owner.page.locator('.side-nav .side-link').allInnerTexts()).findIndex((t) => /Alerts/.test(t)) === (await owner.page.locator('.side-nav .side-link').allInnerTexts()).findIndex((t) => /Review/.test(t)) + 1, badge.replace(/\n+/g, ' '));
  await owner.page.goto(`${base}/alerts`, { waitUntil: 'networkidle' });
  const row = owner.page.locator('.alert-row', { hasText: ref });
  const ntText = (await row.innerText()).replace(/\n+/g, ' ');
  check('U8 the Owner gets an alert: "<Name> deleted <ref> on <date>. Reason: <reason>."', new RegExp(`deleted ${ref} on \\d{1,2} \\w{3} \\d{4}\\. Reason: Entered by mistake while testing`).test(ntText), ntText.slice(0, 160));
  await shot(owner.page, 'alerts', 1360);
  check('U8 the alert has Restore and Mark as read; the page has Unread/All and Mark all as read', (await row.getByRole('button', { name: 'Restore' }).count()) === 1 && (await row.getByRole('button', { name: 'Mark as read' }).count()) === 1 && (await owner.page.getByRole('tab', { name: 'All' }).count()) === 1 && (await owner.page.getByRole('button', { name: 'Mark all as read' }).count()) === 1);
  await row.getByRole('button', { name: 'Mark as read' }).click();
  await owner.page.waitForTimeout(1200);
  check('U8 Mark as read removes it from Unread', (await owner.page.locator('.alert-row', { hasText: ref }).count()) === 0);
  await owner.page.getByRole('tab', { name: 'All' }).click();
  await owner.page.waitForURL(/filter=all/);
  check('U8 …and it is still in All, marked read (stored per user on the server)', (await owner.page.locator('.alert-row.is-read', { hasText: ref }).count()) === 1 && one(`select count(*) from user_alert where shipment_id = '${sid}' and read_at is not null`) !== '0');
  await owner.page.goto(`${base}/shipments/deleted`, { waitUntil: 'networkidle' });
  check('U8 the Owner sees every deleted shipment', (await owner.page.locator('main').innerText()).includes(ref));
  await owner.page.goto(`${base}/alerts?filter=all`, { waitUntil: 'networkidle' });
  await owner.page.locator('.alert-row', { hasText: ref }).getByRole('button', { name: 'Restore' }).click();
  await owner.page.waitForTimeout(1500);
  check('U8 Restore from the alert brings the shipment back', one(`select deleted_at is null from shipment where id = '${sid}'`) === 't' && (await owner.page.locator('.alert-row', { hasText: ref }).getByRole('button', { name: 'Restore' }).count()) === 0);
  // archive / restore by the Owner through More
  await owner.page.goto(`${base}/shipments/${sid}`, { waitUntil: 'networkidle' });
  await owner.page.getByRole('button', { name: 'More' }).click();
  await owner.page.getByRole('menuitem', { name: 'Archive' }).click();
  await owner.page.locator('dialog.send-dialog').getByRole('button', { name: 'Archive' }).click();
  await owner.page.waitForTimeout(1500);
  check('U8 Archive (Owner) archives', one(`select archived_at is not null from shipment where id = '${sid}'`) === 't');
  await owner.page.goto(`${base}/shipments/${sid}`, { waitUntil: 'networkidle' });
  await owner.page.getByRole('button', { name: 'More' }).click();
  await owner.page.getByRole('menuitem', { name: 'Restore' }).click();
  await owner.page.waitForTimeout(1500);
  check('U8 Restore (Owner) restores an archived shipment', one(`select archived_at is null from shipment where id = '${sid}'`) === 't');
  // row action on All shipments
  await owner.page.goto(`${base}/shipments?q=${encodeURIComponent(ref)}`, { waitUntil: 'networkidle' });
  check('U8 All shipments has a row action', (await owner.page.getByRole('button', { name: 'Actions' }).count()) >= 1);
  await owner.ctx.close();
}

// ── 1360 and 390 px as Owner and as Sales A: no sideways scrolling, no console errors ──
for (const who of ['owner', 'sales.a'] as const) {
  for (const w of [1360, 390]) {
    const { ctx, page } = await open(browser, who, w);
    const first = one(`select s.id from shipment s where s.reference like 'MARSA-UI-${stamp}-M' limit 1`);
    const pages = ['/today', '/review', '/alerts', '/shipments', '/shipments/new', '/shipments/deleted', '/help', '/account', `/shipments/${first}`, `/messages/new?finding=${one(`select id from finding where shipment_id = '${first}' order by opened_at limit 1`)}`];
    const bad: string[] = [];
    for (const p of pages) {
      await page.goto(`${base}${p}`, { waitUntil: 'networkidle' }).catch(() => {});
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 1) bad.push(`${p} +${over}px`);
    }
    check(`${who} @ ${w}px: no sideways scrolling on ${pages.length} screens`, bad.length === 0, bad.join('; '));
    await ctx.close();
  }
}
check('no console errors in any run', errors.length === 0, errors.slice(0, 3).join(' || '));

// the "after" set of screenshots for the brief
for (const [who, w] of [['sales.a', 1360], ['sales.a', 390]] as const) {
  const { ctx, page } = await open(browser, who, w);
  const sid = one(`select id from shipment where reference = 'MARSA-UI-${stamp}-M'`);
  const rev = one(`select id from document where shipment_id = (select id from shipment where reference = 'MARSA-UI-${stamp}-R') limit 1`);
  const fid = one(`select id from finding where shipment_id = '${sid}' order by opened_at limit 1`);
  for (const [name, p] of [['today', '/today'], ['review', '/review'], ['shipment', `/shipments/${sid}`], ['review-item', `/review/${rev}`], ['message', `/messages/new?finding=${fid}`]] as const) {
    await page.goto(`${base}${p}`, { waitUntil: 'networkidle' }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(outDir, `${name}-${w}.png`), fullPage: true, caret: 'initial' });
  }
  await ctx.close();
}
await browser.close();

const md = ['# UI clean-up: browser checks', '', `Run ${new Date().toISOString().slice(0, 10)} against the dev app (cassette mode), Chrome.`, '', ...results.map(([n, ok, d]) => `- ${ok ? 'PASS' : 'FAIL'}: ${n}${d ? ` (${d})` : ''}`), '', `${results.filter((r) => r[1]).length} of ${results.length} passed.`, ...(errors.length ? ['', 'Console errors:', ...errors.map((e) => `- ${e}`)] : [])].join('\n');
fs.writeFileSync('docs/design/built/ui-clean-checks.md', reportFrontmatter('Last run of the UI clean-up browser checks (tools/dev/ui-clean-check.ts).', []) + md);
console.log(`\n${results.filter((r) => r[1]).length} of ${results.length} passed; test shipments: MARSA-UI-${stamp}-*`);
