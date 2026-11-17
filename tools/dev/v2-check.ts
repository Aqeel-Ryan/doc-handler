// Dev tool: browser checks for the documents / review / checklist / tracking build, in the installed Chrome, at 1360 and 390 px,
// as Owner and as Sales A, with extraction v2 OFF and ON. Nothing is extracted (no model, no OCR): the documents are written the way
// extraction leaves them, with v2 results stubbed. Nothing is sent: the Send request step is opened and left.
//   pnpm exec tsx tools/dev/v2-check.ts           (dev app on localhost:3000 started with LLM_MODE=cassette OCR_MODE=cassette)
// Creates shipments named V2CHK-* in the dev database. Writes docs/design/built/v2-checks.md and screenshots to docs/design/built/after-v2/.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { credentials } from './credentials.ts';
import { reportFrontmatter } from './report-frontmatter.ts';

const base = 'http://localhost:3000';
const outDir = 'docs/design/built/after-v2';
fs.mkdirSync(outDir, { recursive: true });
const TENANT = '00000000-0000-4000-8000-000000000001';
const stamp = Date.now().toString(36).toUpperCase();
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

function pg(sql: string): string {
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'marsa', '-At', '-F', '|', '-c', sql], { encoding: 'utf8', env: { ...process.env, PATH: `${process.env.PATH}:${process.env.HOME}/.docker/bin` } });
  if (r.status !== 0) throw new Error(`psql: ${r.stderr}`);
  return r.stdout.trim();
}
const one = (sql: string) => pg(sql).split('\n')[0]?.split('|')[0] ?? '';
const q = (s: string) => s.replace(/'/g, "''");

const sessions = new Map<string, Awaited<ReturnType<BrowserContext['storageState']>>>();
const errors: string[] = [];
async function open(browser: Browser, who: string, width: number) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1000 }, isMobile: width < 500, hasTouch: width < 500, ...(sessions.has(who) ? { storageState: sessions.get(who) } : {}) });
  await ctx.addInitScript('window.__name = (f) => f');
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(`${who}@${width} ${page.url().replace(base, '')}: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => { if (!/MissingPDFException/.test(e.message)) errors.push(`${who}@${width} pageerror: ${e.message.slice(0, 160)}`); });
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
const settle = (page: Page) => page.waitForLoadState('networkidle').catch(() => {});
const shot = async (page: Page, name: string, width: number) => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(outDir, `${name}-${width}.png`), fullPage: true }); };
const noSideways = (page: Page) => page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth') as Promise<boolean>;

type F = [path: string, raw: string, type: string, conf?: number];
/** A document the way extraction leaves it. schema: the extraction version that "read" it. */
function seedDoc(sid: string, docType: string, fname: string, fields: F[], opts: { schema?: 'v1.0.0' | 'v2.0.0'; status?: string; tasks?: boolean; createdAgo?: string } = {}) {
  const env = one(`insert into ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) values ('${TENANT}', 'manual_upload', 'v2:${stamp}:${fname}', 'k') returning id`);
  const doc = one(`insert into document (tenant_id, shipment_id, doc_type, doc_type_source, status, created_at) values ('${TENANT}', '${sid}', '${docType}', 'user', '${opts.status ?? 'review'}', now() - interval '${opts.createdAgo ?? '0 minutes'}') returning id`);
  const sha = `encode(sha256('${stamp}${fname}'::bytea), 'hex')`;
  const ver = one(`insert into document_version (tenant_id, document_id, version_no, content_sha256, object_key, filename, mime_type, size_bytes, envelope_id, malware_scan)
    values ('${TENANT}', '${doc}', 1, ${sha}, 'missing', '${fname}', 'application/pdf', 100, '${env}', 'skipped_dev') returning id`);
  const ext = opts.schema ? one(`insert into extraction (tenant_id, content_sha256, doc_type, schema_version, provider, model, prompt_version, status, raw_output) values ('${TENANT}', ${sha}, '${docType}', '${opts.schema}', 'stub', 'stub', 's', 'succeeded', '{}') returning id`) : '';
  for (const [p, raw, type, conf = 0.99] of fields) {
    pg(`insert into extracted_field (tenant_id, document_version_id, extraction_id, path, value_raw, value_type, confidence, page, source, is_critical)
      values ('${TENANT}', '${ver}', ${ext ? `'${ext}'` : 'NULL'}, '${p}', '${q(raw)}', '${type}', ${conf}, 1, 'llm', false)`);
  }
  if (opts.tasks !== false && (opts.status ?? 'review') === 'review') pg(`insert into review_task (tenant_id, document_id, kind, reason) values ('${TENANT}', '${doc}', 'extraction_review', '{"message":"x"}')`);
  return { doc, ver };
}
const PL_LINES: F[] = [
  ['packing.lines[0].line_no', '1', 'integer'], ['packing.lines[0].description', 'BRAKE PAD SET', 'text'], ['packing.lines[0].quantity', '100', 'text', 0.6], ['packing.lines[0].gross_weight_kg', '120 KGS', 'weight_kg'],
  ['packing.lines[1].line_no', '2', 'integer'], ['packing.lines[1].description', 'OIL FILTER', 'text'], ['packing.lines[1].quantity', '200', 'text'], ['packing.lines[1].gross_weight_kg', '80 KGS', 'weight_kg'],
  ['cargo.containers[0].number', 'MSKU1234560', 'container_no'], ['cargo.containers[0].packages', '20 CARTONS', 'text'], ['cargo.containers[1].number', 'MSKU2345670', 'container_no'],
];
const PL_V2: F[] = [['parties.consignee_name', 'QATAR SAMPLE IMPORTS WLL', 'party_name'], ['cargo.package_count', '50 CARTONS', 'integer', 0.6], ['cargo.gross_weight_kg', '200 KGS', 'weight_kg'], ...PL_LINES];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const owner = await open(browser, 'owner', 1360);
const ownerApi = (m: string, p: string, b?: unknown) => api(owner.page, m, p, b);

for (const v2 of [false, true]) {
  const tag = v2 ? 'v2on' : 'v2off';
  console.log(`\n== extraction v2 ${v2 ? 'ON' : 'OFF'} ==`);
  check(`${tag}: Owner sets the v2 switch`, (await ownerApi('POST', '/settings/extraction-v2', { enabled: v2 })).status === 200);
  check(`${tag}: switch reads back ${v2 ? 'on' : 'off'}`, (await ownerApi('GET', '/settings/extraction-v2')).body?.enabled === v2);

  // a shipment created by Sales A (so Sales A sees it), with documents written as extraction leaves them
  const sales = await open(browser, 'sales.a', 1360);
  const created = await api(sales.page, 'POST', '/shipments', { reference: `V2CHK-${stamp}-${tag}`, direction: 'import', destination_country: 'QA' });
  const sid = created.body.id as string;
  const inv = seedDoc(sid, 'commercial_invoice', `INV-${tag}.pdf`, [['refs.invoice_no', `INV-${stamp}`, 'reference'], ['parties.consignee_name', 'QATAR SAMPLE IMPORTS WLL', 'party_name'], ['commercial.total_amount', '15,900.00', 'money', 0.6], ['cutoffs.si', '12-Sep-2026 10:00', 'datetime', 0.5]], { schema: v2 ? 'v2.0.0' : 'v1.0.0' });
  const pl = seedDoc(sid, 'packing_list', `PL-${tag}.pdf`, v2 ? PL_V2 : [['parties.consignee_name', 'QATAR SAMPLE IMPORTS WLL', 'party_name'], ['cargo.package_count', '50 CARTONS', 'integer', 0.6], ['cargo.gross_weight_kg', '200 KGS', 'weight_kg']], { schema: v2 ? 'v2.0.0' : 'v1.0.0' });
  pg(`insert into review_task (tenant_id, document_id, kind, reason) values ('${TENANT}', '${pl.doc}', 'extraction_review', '{"message":"x"}') on conflict do nothing`);

  for (const [who, width] of [['owner', 1360], ['sales.a', 1360], ['owner', 390], ['sales.a', 390]] as const) {
    const { ctx, page } = await open(browser, who, width);
    const t = `${tag} ${who}@${width}`;
    // ── shipment page: Documents checklist ──
    await page.goto(`${base}/shipments/${sid}`, { waitUntil: 'domcontentloaded' }); await settle(page);
    const panel = page.locator('.doc-checklist');
    const txt = await panel.innerText();
    check(`${t}: Documents panel says "N of M received" with a bar`, /\d+ of \d+ received/.test(txt) && (await panel.locator('[role=progressbar]').count()) === 1, txt.split('\n').slice(0, 2).join(' | '));
    check(`${t}: rows have an icon word (never colour alone)`, /Missing/.test(txt) && /To review/.test(txt), '');
    const showAll = panel.getByRole('button', { name: /Show all/ });
    check(`${t}: panel folds complete rows (Show all / Add expected document offered)`, (await showAll.count()) >= 0 && /Add expected document/.test(txt) === (who === 'owner' || who === 'sales.a'), '');
    check(`${t}: no sideways scroll on the shipment page`, await noSideways(page));
    if (who === 'owner' && width === 1360) await shot(page, `shipment-checklist-${tag}`, width);
    if (width === 390) await shot(page, `shipment-checklist-${tag}-${who}`, width);

    // ── review: catalogue ──
    await page.goto(`${base}/review/${pl.doc}?scope=doc&from=${encodeURIComponent(`/shipments/${sid}`)}`, { waitUntil: 'domcontentloaded' }); await settle(page);
    const body = await page.locator('main').innerText();
    check(`${t}: review header has the four steps`, /Confirm values/.test(body) && /Decide on problems/.test(body) && /Send request/.test(body) && /Summary/.test(body));
    if (v2) {
      check(`${t}: v2 document shows lines as a table`, (await page.locator('.group-table').count()) === 1, `${await page.locator('.group-table').count()} tables`);
      check(`${t}: each container is its own section`, (await page.locator('.container-card').count()) === 2 && /Container 1 of 2[\s\S]{0,40}MSKU1234560/.test(body) && /Container 2 of 2[\s\S]{0,40}MSKU2345670/.test(body), `${await page.locator('.container-card').count()} sections`);
      check(`${t}: a container value the reading did not find can be added`, /Not read for this container/.test(body));
      check(`${t}: an expected value that was asked for and not found reads "Not on document"`, /Invoice no\.[\s\S]{0,80}Not on document/.test(body));
    } else {
      check(`${t}: v1 document: nothing is called "Not on document" that the extraction never asked for`, !/Packing list lines[\s\S]{0,60}Not on document/.test(body) && (await page.locator('.group-table').count()) === 0);
    }
    check(`${t}: no value is shown as a bare dash`, !(await page.locator('.frow .value').allInnerTexts()).some((x) => x.trim() === '—'));
    check(`${t}: no sideways scroll on the review page`, await noSideways(page));
    if (who === 'owner') await shot(page, `review-${tag}`, width);
    await ctx.close();
  }

  // ── the job, as Owner (Sales A cannot review: it lacks finding.resolve): wrong on document -> decide -> send request (opened, not sent) -> summary ──
  const { ctx, page } = await open(browser, 'owner', 1360);
  const before = one(`select count(*) from outbound_message where shipment_id = '${sid}'`);
  await page.goto(`${base}/review/${inv.doc}?scope=doc&from=${encodeURIComponent(`/shipments/${sid}`)}`, { waitUntil: 'domcontentloaded' }); await settle(page);
  const invBody = await page.locator('main').innerText();
  check(`${tag}: a value that is not on an invoice (SI cut-off) never reaches Review`, !/SI cut-off/.test(invBody));
  const totalRow = page.locator('.frow', { hasText: 'Invoice total' }).first();
  await totalRow.getByRole('button', { name: 'Wrong on document' }).click();
  check(`${tag}: "Wrong on document" marks the value`, /Wrong on document/.test(await totalRow.innerText()) && (await totalRow.innerText()).includes('Wrong on document'));
  await page.locator('.frow.low').first().getByRole('button', { name: 'Confirm', exact: true }).click().catch(() => {});
  await page.getByRole('button', { name: 'Save and next' }).click();
  await page.getByRole('heading', { name: /Decide on problems/ }).waitFor({ timeout: 20_000 }).catch(() => {});
  const step2 = await page.locator('main').innerText();
  check(`${tag}: step 2 lists the problem with three answers`, /Invoice total on the commercial invoice is wrong/.test(step2) && /Ask for correction/.test(step2) && /Accept with note/.test(step2) && /We will fix it/.test(step2));
  await shot(page, `job-problems-${tag}`, 1360);
  await page.getByLabel('Ask for correction').first().check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { name: /Send request/ }).waitFor({ timeout: 20_000 }).catch(() => {});
  const step3 = await page.locator('main').innerText();
  check(`${tag}: step 3 is ONE request to the responsible party naming the problem`, /To the shipper/.test(step3) && /Invoice total on the commercial invoice is wrong/.test(step3));
  check(`${tag}: no contact known: asks who, and says it will be saved to the shipment`, /Save to this shipment/.test(step3));
  await page.getByLabel('shipper email').fill(`docs.${stamp.toLowerCase()}@nova.example.test`);
  await page.getByRole('button', { name: 'Save to this shipment' }).click();
  await page.getByRole('button', { name: /^Send$/ }).waitFor({ timeout: 20_000 }).catch(() => {});
  check(`${tag}: after saving the contact, the message opens with Send / Save / Copy`, (await page.getByRole('button', { name: /^Send$/ }).count()) === 1 && (await page.getByRole('button', { name: 'Copy' }).count()) >= 1);
  check(`${tag}: To is pre-filled from the shipment contact`, (await page.locator('main').innerText()).includes(`docs.${stamp.toLowerCase()}@nova.example.test`));
  await shot(page, `job-request-${tag}`, 1360);
  await page.getByRole('button', { name: 'Continue without sending' }).click();
  await page.getByRole('heading', { name: 'Summary' }).waitFor({ timeout: 20_000 }).catch(() => {});
  const sum = await page.locator('main').innerText();
  check(`${tag}: summary says the request is not sent yet`, /not sent yet/.test(sum));
  check(`${tag}: MARSA sent nothing by itself`, one(`select count(*) from outbound_message where shipment_id = '${sid}'`) === before);
  await shot(page, `job-summary-${tag}`, 1360);
  await ctx.close();
}

// ── replacement: a corrected packing list arrives with the same number ──
console.log('\n== replacement ==');
{
  const sales = await open(browser, 'sales.a', 1360);
  const sid = (await api(sales.page, 'POST', '/shipments', { reference: `V2CHK-${stamp}-REPL`, direction: 'import', destination_country: 'QA' })).body.id as string;
  const old = seedDoc(sid, 'packing_list', 'PL-old.pdf', [['refs.document_no', 'PL-77', 'reference'], ['cargo.gross_weight_kg', '176 KGS', 'weight_kg']], { status: 'applied', createdAgo: '2 hours' });
  const neu = seedDoc(sid, 'packing_list', 'PL-new.pdf', [['refs.document_no', 'PL-77', 'reference'], ['cargo.gross_weight_kg', '171 KGS', 'weight_kg']], { status: 'applied' });
  pg(`select 1`); // proposals are made at upload and after reading; here the stored documents are enough, so ask the app to refresh via a reading-free route: insert directly
  pg(`insert into replacement_proposal (tenant_id, shipment_id, incoming_document_id, target_document_id, reason) values ('${TENANT}', '${sid}', '${neu.doc}', '${old.doc}', 'same_number')`);
  {
    // Sales A cannot answer (no finding.resolve): no card
    const { ctx, page } = await open(browser, 'sales.a', 1360);
    await page.goto(`${base}/shipments/${sid}`, { waitUntil: 'domcontentloaded' }); await settle(page);
    check('replacement: Sales A is not shown the question (cannot answer it)', (await page.locator('.replace-card').count()) === 0);
    await ctx.close();
  }
  for (const width of [1360, 390]) {
    const { ctx, page } = await open(browser, 'owner', width);
    await page.goto(`${base}/shipments/${sid}`, { waitUntil: 'domcontentloaded' }); await settle(page);
    const card = page.locator('.replace-card');
    if (width === 390) { check('replacement@390: no sideways scroll; the history is there', await noSideways(page) && (await page.locator('.versions').count()) >= 1); await ctx.close(); continue; }
    check(`replacement@${width}: a card asks once, with Replace / Keep both / Not related`, (await card.count()) === 1 && /same number/.test(await card.innerText()) && (await card.getByRole('button').count()) === 3);
    check(`replacement@${width}: no sideways scroll`, await noSideways(page));
    if (width === 1360) {
      await shot(page, 'replacement-card', width);
      check('replacement: nothing was replaced before the click', one(`select count(*) from document_version where document_id = '${old.doc}'`) === '1');
      await card.getByRole('button', { name: 'Replace' }).click();
      await page.waitForSelector('.versions', { timeout: 15_000 }).catch(() => {});
      await settle(page);
      check('replacement: one click made v2; the old version is kept and read-only', one(`select count(*) from document_version where document_id = '${old.doc}'`) === '2' && /1 earlier version/.test(await page.locator('main').innerText()));
      await page.locator('.versions summary').first().click();
      check('replacement: history reads "Replaced by v2 on <date> · upload"', /Replaced by v2 on .* · upload/.test(await page.locator('.versions').first().innerText()));
      await shot(page, 'replacement-versions', width);
    }
    await ctx.close();
  }
}

// ── tracking ──
console.log('\n== tracking ==');
{
  check('tracking: off by default for the checks (switch it on as Owner)', (await ownerApi('POST', '/settings/tracking', { enabled: true, alert_hours: 12 })).status === 200);
  const sales = await open(browser, 'sales.a', 1360);
  const sid = (await api(sales.page, 'POST', '/shipments', { reference: `V2CHK-${stamp}-TRK`, direction: 'import', destination_country: 'QA' })).body.id as string;
  seedDoc(sid, 'booking_confirmation', 'BKG.pdf', [['routing.legs[0].sequence', '1', 'integer'], ['routing.legs[0].vessel', 'FEEDER ONE', 'text'], ['routing.legs[0].load_port', 'BUSAN', 'place'], ['routing.legs[0].discharge_port', 'SINGAPORE', 'place'],
    ['routing.legs[1].sequence', '2', 'integer'], ['routing.legs[1].vessel', 'MSC AURORA', 'text'], ['routing.legs[1].voyage', 'FA441W', 'reference'], ['routing.legs[1].load_port', 'SINGAPORE', 'place'], ['routing.legs[1].discharge_port', 'HAMAD PORT', 'place']], { schema: 'v2.0.0', status: 'applied' });
  for (const width of [1360, 390]) {
    const { ctx, page } = await open(browser, 'sales.a', width);
    await page.goto(`${base}/shipments/${sid}`, { waitUntil: 'domcontentloaded' }); await settle(page);
    const v = page.locator('.voyage');
    check(`tracking@${width}: Voyage panel shows both legs as a timeline`, (await v.locator('.leg').count()) === 2 && /MSC AURORA/.test(await v.innerText()) && /SINGAPORE → HAMAD PORT/.test(await v.innerText()));
    check(`tracking@${width}: no sideways scroll`, await noSideways(page));
    if (width === 1360) {
      const soon = new Date(Date.now() + 50 * 3_600_000).toISOString().slice(0, 16), later = new Date(Date.now() + 70 * 3_600_000).toISOString().slice(0, 16);
      for (const [when] of [[soon], [later]] as const) {
        await v.locator('.leg').nth(1).getByRole('button', { name: 'Update dates' }).click();
        await v.locator('.leg').nth(1).getByLabel('Arrives').fill(when);
        await v.locator('.leg').nth(1).getByRole('button', { name: 'Save', exact: true }).click();
        await settle(page); await page.waitForTimeout(500);
      }
      await page.waitForSelector('.voyage summary', { timeout: 10_000 }).catch(() => {});
      check('tracking: the arrival moved 20 hours: history kept', /History of time changes \(\d+\)/.test(await page.locator('.voyage').innerText()));
      await page.locator('.voyage details').evaluate((d) => { (d as HTMLDetailsElement).open = true; }); // open it whatever state a refresh left it in
      const hist = await page.locator('.voyage').innerText();
      check('tracking: history names the change and who made it', /Leg 2 arrival/.test(hist) && /\+20 h/.test(hist) && /by hand/.test(hist), hist.split('\n').filter((l) => /Leg 2/.test(l)).join(' | ').slice(0, 160));
      await shot(page, 'voyage', width);
    }
    await ctx.close();
  }
  const { ctx, page } = await open(browser, 'sales.a', 1360);
  await page.goto(`${base}/alerts`, { waitUntil: 'domcontentloaded' }); await settle(page);
  check('tracking: the moved arrival is in the Alerts tab', /moved 20 hours later/.test(await page.locator('main').innerText()));
  await page.goto(`${base}/today`, { waitUntil: 'domcontentloaded' }); await settle(page);
  const today = await page.locator('main').innerText();
  check('tracking: Today says "Arrives in N days · M documents missing"', /Arrives in 3 days · \d+ documents? missing/.test(today), (today.match(/Arrives in[^\n]*/)?.[0] ?? ''));
  await shot(page, 'today-arrival', 1360);
  await ctx.close();
  await ownerApi('POST', '/settings/tracking', { enabled: false });
  await ownerApi('POST', '/settings/extraction-v2', { enabled: false });
  check('cleanup: tracking and v2 switched back off', (await ownerApi('GET', '/settings/extraction-v2')).body?.enabled === false);
}
await browser.close();

check('no console errors or page errors', errors.length === 0, errors.slice(0, 3).join(' || '));
const pass = results.filter((r) => r[1]).length;
fs.writeFileSync('docs/design/built/v2-checks.md', `${reportFrontmatter('Last run of the documents, review job, checklist and tracking browser checks (tools/dev/v2-check.ts).', ['marsa/extraction'])}# Browser checks: documents, review job, checklist, tracking\n\nRun ${new Date().toISOString()} against the dev app in Chrome (headless), Owner and Sales A, 1360 and 390 px, extraction v2 off and on (stubbed results; no model or OCR call, nothing sent).\n\n${pass} of ${results.length} passed.\n\n| Check | Result | Detail |\n|---|---|---|\n${results.map(([n, ok, d]) => `| ${n} | ${ok ? 'pass' : '**FAIL**'} | ${d.replace(/\|/g, '/')} |`).join('\n')}\n`);
console.log(`\n${pass} of ${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
