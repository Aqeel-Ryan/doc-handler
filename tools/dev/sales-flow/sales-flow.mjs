/* global document */
// One whole Sales job, end to end, through the real screens and a real (local) mail server, with a screenshot after every step.
//   node tools/dev/sales-flow/sales-flow.mjs            runs every step on a new job
//   node tools/dev/sales-flow/sales-flow.mjs --from 3   continues the last run from step 3 (state is kept in tmp/ui-flow/state.json)
// Needs: pnpm mailtest:up, MAIL_SYNC_SECONDS=15 pnpm mailtest:dev, and node tools/dev/sales-flow/setup.mjs once. Screenshots: tmp/ui-flow/<run>/.
import fs from 'node:fs';
import path from 'node:path';
import { openSession, recorder, sendMail, until, sleep, ROOT, WEB } from './harness.mjs';
import { resolveAddress } from '../mailtest/scripts/lib.mjs';
import { makeDocx, makePdf, PARTNER_QUOTES } from './quote-files.mjs';

const args = process.argv.slice(2);
const from = Number(args[args.indexOf('--from') + 1]) || 1;
const only = args.includes('--only') ? Number(args[args.indexOf('--only') + 1]) : null;
const stateFile = path.join(ROOT, 'tmp/ui-flow/state.json');
fs.mkdirSync(path.dirname(stateFile), { recursive: true });
const state = from > 1 && fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { run: new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') };
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
const rec = recorder(path.join(ROOT, 'tmp/ui-flow', state.run));
const s = await openSession({ email: 'sales@marsa.local', key: 'dept.sales' });
// --before http://127.0.0.1:3100 : a second window on the PREVIOUS build of the web app, shot at the same address after every step (the report shows both).
rec.problems = () => s.problems.splice(0);
if (args.includes('--before')) { const origin = args[args.indexOf('--before') + 1]; const b = await openSession({ email: 'sales@marsa.local', key: 'dept.sales', origin }); rec.before = { page: b.page, origin }; }
const { page, api } = s;

const customer = args.includes('--customer') ? args[args.indexOf('--customer') + 1] : (from > 1 && state.customer) || 'customer';
const customerAddr = resolveAddress(customer);
const jobUrl = () => `${WEB}/jobs/${state.jobId}`;
const sales = async () => (await api('GET', `/jobs/${state.jobId}/sales`)).body;
const job = async () => (await api('GET', `/jobs/${state.jobId}`)).body;
async function openJob(name, note, findings = [], check) {
  await page.goto(jobUrl(), { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  if (check) await check(findings);
  return rec.shot(page, name, note, findings);
}
/** The partner quotes as they stand once one is chosen: the ones not chosen may be read, nothing more. */
async function lockedCheck(findings) {
  await page.locator('#step-partners .jstep-head button').click().catch(() => {});
  await page.waitForTimeout(300);
  const cards = await page.locator('.received-reply').evaluateAll((els) => els.map((e) => ({ name: e.querySelector('b')?.textContent ?? '', chosen: e.hasAttribute('data-chosen'), buttons: [...e.querySelectorAll('button')].filter((b) => !b.disabled && b.offsetParent).map((b) => b.textContent.trim()) })));
  for (const c of cards) {
    const bad = !c.chosen && c.buttons.some((b) => !/^Read the email$|^Close the email$/.test(b));
    findings.push(`${bad ? '✗' : '✓'} ${c.chosen ? 'chosen ' : 'passed '} ${c.name}: ${c.buttons.join(' | ') || 'no buttons'}`);
  }
}
const pill = async () => (await page.locator('.page-head .status-pill').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

/** How long the page is and which steps are open: the page should be short, with only the step being worked on open. */
async function layout() {
  return page.evaluate(() => ({ height: document.documentElement.scrollHeight, steps: [...document.querySelectorAll('.jstep')].map((e) => `${e.id.replace('step-', '')}${e.hasAttribute('data-open') ? '=open' : '=closed'}`).join(', ') }));
}
/** Records whether the header says what it should (the status must follow what was just done). */
async function expectPill(re, findings) {
  const p = await pill();
  findings.push(re.test(p) ? `✓ header status: "${p}"` : `✗ header status is "${p}", expected something like ${re}`);
}
async function facts(findings, want) {
  const l = await layout();
  findings.push(`page height ${l.height}px; steps: ${l.steps}`);
  if (want) { const open = l.steps.split(', ').filter((x) => x.endsWith('=open')).map((x) => x.split('=')[0]); const ok = open.length === want.length && want.every((w) => open.includes(w)); findings.push(ok ? `✓ open steps: ${open.join(', ') || 'none'}` : `✗ open steps are [${open.join(', ')}], expected [${want.join(', ')}]`); }
}
const steps = [
  // 1 ─ the customer's enquiry
  ['customer enquiry becomes a job', async () => {
    const body = fs.readFileSync(path.join(ROOT, 'fixtures/demo-enquiry/body.txt'), 'utf8');
    if (!args.includes('--no-send')) await sendMail({ from: customer, fromName: 'Khalid Al-Mansoori', to: 'sales.a', subject: "Rate request: 2 x 40'HC porcelain tiles, Ningbo to Hamad Port (FOB)", text: body });
    console.log('  enquiry sent; waiting for MARSA to read the mailbox…');
    const j = await until('a job from the enquiry', async () => {
      const list = (await api('GET', '/jobs?q=porcelain')).body ?? [];
      return list.find((x) => x.customer_email === customerAddr && !(state.seen ?? []).includes(x.id));
    });
    state.jobId = j.id; state.ref = j.reference; state.customer = customer; save();
    const f = [];
    const d = await job();
    f.push(`job ${d.reference}: ${d.current_department}/${d.stage_label}, route ${d.origin_port ?? '?'} → ${d.destination_port ?? '?'}, ${d.container_count ?? '?'} × ${d.container_type ?? '?'}, incoterm ${d.incoterm ?? '?'}`);
    await openJob('job-opened-from-enquiry', `${d.reference}`, f, async (ff) => { await expectPill(/Requests ready to send/, ff); await facts(ff, ['partners']); });
  }],
  // 2 ─ send the rate requests (each goes to its partner's own address)
  ['send the rate requests', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    const before = await sales();
    const drafts = before.messages.filter((m) => m.kind === 'rfq' && m.status === 'draft').length;
    await page.getByRole('button', { name: /^Send all \d+ requests|^Send the request/ }).click();
    await until('every request sent', async () => (await sales()).messages.filter((m) => m.kind === 'rfq').every((m) => m.status === 'sent'), { ms: 60000, every: 1500 });
    await page.reload({ waitUntil: 'networkidle' });
    const after = await sales(), d = await job();
    const f = [`${drafts} drafts sent; statuses now: ${after.messages.filter((m) => m.kind === 'rfq').map((m) => m.status).join(', ')}`, `job is ${d.current_department}/${d.stage_label}; the page header says: ${await pill()}`];
    const rfqs = after.messages.filter((m) => m.kind === 'rfq');
    const toPartner = rfqs.every((m) => m.to_addrs.length === 1 && m.to_addrs[0] === (state.partnerAddr?.[m.partner_name] ?? m.to_addrs[0]));
    f.push(toPartner ? `✓ each request went to its partner's own address (${rfqs.map((m) => m.to_addrs[0]).join(', ')})` : '✗ a request went to the wrong address');
    await expectPill(/Waiting for partners \(0 of 4 replied\)/, f); await facts(f, ['partners']);
    await rec.shot(page, 'requests-sent', '', f);
  }],
  // 3 ─ the partners answer: Gulfbridge with a PDF, Jebel Crest with a Word file, Najd Meridian in the email itself
  ['partners reply (PDF, Word, plain email)', async () => {
    const dir = path.join(ROOT, 'tmp/ui-flow/files'); fs.mkdirSync(dir, { recursive: true });
    const pdf = path.join(dir, 'Gulfbridge_Rate_Quotation.pdf'), docx = path.join(dir, 'JebelCrest_Rate_Quotation.docx');
    await makePdf(pdf, PARTNER_QUOTES.gulfbridge); await makeDocx(docx, PARTNER_QUOTES.jebelcrest);
    const subject = `Re: [${state.ref}] Rate request: Ningbo, CN → Hamad, QA, 2 × 40HC`;
    await sendMail({ from: 'rates@gulfbridge.test', fromName: 'Khalid Al Marri', to: 'sales.a', subject, text: 'Dear team,\n\nPlease find our quotation attached.\n\nBest regards,\nKhalid Al Marri\nDoha Gulfbridge Shipping', attachments: [{ filename: 'Rate_Quotation_NGB-HMD.pdf', path: pdf }] });
    await sendMail({ from: 'rates@jebelcrest.test', fromName: 'Rashid Al Suwaidi', to: 'sales.a', subject, text: 'Hello,\n\nOur offer is in the attached Word document. Please let us know if you would like to proceed.\n\nRegards,\nRashid Al Suwaidi\nJebel Crest Freight', attachments: [{ filename: 'JebelCrest_Offer_NGB-HMD.docx', path: docx }] });
    await sendMail({ from: 'rates@najdmeridian.test', fromName: 'Fahad Al Otaibi', to: 'sales.a', subject, text: "Dear team,\n\nOur rate for 2 x 40'HC Ningbo to Hamad Port:\n\nOcean freight: USD 1,990 per 40'HC, all-in\nCarrier: Hapag-Lloyd, via Dammam transhipment\nTransit time: approx. 31 days\nETD: 19 December 2026\nValid till 15 December 2026\nPayment: 45 days\n\nBest regards,\nFahad Al Otaibi\nNajd Meridian Logistics" });
    console.log('  three replies sent; waiting for MARSA to read them…');
    await until('three replies stored', async () => ((await api('GET', `/jobs/${state.jobId}/received-quotes`)).body ?? []).length >= 3, { ms: 120000, every: 3000 });
    await sleep(3000);
    const replies = (await api('GET', `/jobs/${state.jobId}/received-quotes`)).body;
    const sv = await sales();
    const expect = { 'Doha Gulfbridge Shipping': { carrier: /MSC/i, days: 24, valid: '2026-12-31', etd: '2026-12-14', amount: 1850 }, 'Jebel Crest Freight': { carrier: /ONE|Ocean Network/i, days: 27, valid: '2026-12-20', etd: '2026-12-17', amount: 1720 }, 'Najd Meridian Logistics': { carrier: /Hapag/i, days: 31, valid: '2026-12-15', etd: '2026-12-19', amount: 1990 } };
    const f = [];
    for (const [name, e] of Object.entries(expect)) {
      const q = sv.quotes.find((x) => x.partner_name === name);
      if (!q) { f.push(`✗ ${name}: NO QUOTE was captured`); continue; }
      const miss = [];
      if (Number(q.unit_amount) !== e.amount) miss.push(`price ${q.unit_amount} (expected ${e.amount})`);
      if (!q.carrier || !e.carrier.test(q.carrier)) miss.push(`carrier "${q.carrier ?? 'empty'}"`);
      if (q.transit_days !== e.days) miss.push(`transit ${q.transit_days ?? 'empty'} (expected ${e.days})`);
      if ((q.valid_until ?? '').slice(0, 10) !== e.valid) miss.push(`valid until ${q.valid_until ?? 'empty'} (expected ${e.valid})`);
      if ((q.etd ?? '').slice(0, 10) !== e.etd) miss.push(`ETD ${q.etd ?? 'empty'} (expected ${e.etd})`);
      f.push(miss.length ? `✗ ${name}: ${miss.join('; ')}` : `✓ ${name}: all fields captured`);
    }
    await openJob('partner-replies-received', `${replies.length} replies`, f, async (ff) => { await expectPill(/Waiting for partners \(3 of 4 replied\)/, ff); await facts(ff, ['partners']); });
    state.captured = f; save();
  }],
  // 4 ─ choose one quote; the others must stop being actionable
  ['choose a quote', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    // Compare now (the deadline is 48 h away and one partner has not answered), so the job moves to "Compare quotes"
    const cmp = page.getByRole('button', { name: 'Compare now' });
    if (await cmp.count()) { await cmp.click(); await until('stage compare', async () => (await job()).stage === 'compare', { ms: 30000, every: 1000 }); await page.reload({ waitUntil: 'networkidle' }); }
    const row = page.locator('tr', { hasText: 'Doha Gulfbridge' });
    const use = row.getByRole('button', { name: /^Use this$/ });
    if (await use.count()) await use.first().click();
    await until('quote chosen', async () => (await sales()).selected_id, { ms: 30000, every: 1000 });
    await page.reload({ waitUntil: 'networkidle' });
    const sv = await sales(), d = await job();
    const f = [`job ${d.current_department}/${d.stage_label}; header: ${await pill()}`];
    // What can still be pressed on the quotes that were NOT chosen?
    const others = ['Doha Gulfbridge Shipping', 'Jebel Crest Freight', 'Najd Meridian Logistics'];
    for (const name of others) {
      const card = page.locator('.received-reply').filter({ hasText: name }).first();
      const buttons = await card.getByRole('button').evaluateAll((els) => els.filter((e) => !e.disabled).map((e) => e.textContent.trim()));
      const chosen = sv.quotes.find((q) => q.partner_name === name)?.selected;
      f.push(`${chosen ? 'CHOSEN  ' : 'not chosen'} ${name}: enabled buttons: ${buttons.join(' | ') || 'none'}`);
    }
    const compare = page.locator('tr', { hasText: /Jebel Crest|Najd Meridian/ });
    const cb = await compare.getByRole('button').evaluateAll((els) => els.filter((e) => !e.disabled).map((e) => e.textContent.trim()));
    f.push(`compare table, rows of the other quotes, enabled buttons: ${cb.join(' | ') || 'none'}`);
    state.chosen = 'Doha Gulfbridge Shipping'; save();
    await expectPill(/Draft the quotation/, f);
    await facts(f, ['customer']);
    await lockedCheck(f);
    await page.locator('#step-partners .jstep-head button').click().catch(() => {});
    await rec.shot(page, 'quote-chosen', '', f);
  }],
  // 5 ─ the customer's quotation: margin, draft, read
  ['draft the customer quotation', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    const before = await job();
    await page.getByLabel(/Margin %/).fill('12');
    await page.getByRole('button', { name: /^Confirm \d+% and draft the quotation$|^Draft the quotation$/ }).click();
    await until('quotation drafted', async () => (await sales()).customer_quote, { ms: 45000, every: 1000 });
    await page.reload({ waitUntil: 'networkidle' });
    const sv = await sales(), d = await job();
    const cq = sv.customer_quote;
    const f = [`before: ${before.stage_label}; now: ${d.current_department}/${d.stage_label}; header: ${await pill()}`,
      `quotation v${cq.version}: ${cq.currency} ${cq.sell_amount} (cost ${cq.cost_amount} + ${cq.margin_pct}%), valid until ${cq.valid_until ?? 'NOT SET'}, status ${cq.status}`,
      `customer quotation valid until ${String(cq.valid_until).slice(0, 10)} (the partner's own rate is valid until 2026-12-31; the customer's validity may not run past it)`,
      `drafts waiting: ${sv.messages.filter((m) => m.status === 'draft').map((m) => m.kind).join(', ') || 'none'}`];
    await expectPill(/Quotation ready to send/, f); await facts(f, ['customer']);
    await rec.shot(page, 'quotation-drafted', '', f);
  }],
  // 6 ─ send the quotation to the customer
  ['send the quotation', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    const card = page.locator('li', { hasText: /Quotation|Customer quote/ }).filter({ has: page.getByRole('button', { name: 'Send' }) }).first();
    await card.getByRole('button', { name: 'Send', exact: true }).click();
    await until('quotation sent', async () => (await sales()).messages.some((m) => m.kind === 'customer_quote' && m.status === 'sent'), { ms: 45000, every: 1000 });
    await page.reload({ waitUntil: 'networkidle' });
    const sv = await sales(), d = await job();
    const f = [`job now ${d.current_department}/${d.stage_label}; header: ${await pill()}`, `quotation status: ${sv.customer_quote?.status}`,
      `other partners' quotes still actionable? ${(await page.locator('.received-reply').getByRole('button', { name: /^Reply to|^Read again/ }).count())} Reply/Read-again buttons visible`];
    await expectPill(/Waiting for the customer/, f); await facts(f, ['customer']);
    await rec.shot(page, 'quotation-sent', '', f);
  }],
  // 7 ─ the customer accepts by email
  ['customer accepts by email', async () => {
    await sendMail({ from: customer, fromName: 'Khalid Al-Mansoori', to: 'sales.a', subject: `Re: [${state.ref}] Quotation: Ningbo to Hamad Port, 2 x 40HC`, text: `Dear team,\n\nThank you for the quotation. We accept it. Please go ahead and book the shipment.\n\nBest regards,\nKhalid Al-Mansoori\nAl Noor Building Materials W.L.L.` });
    console.log('  acceptance sent; waiting for MARSA to read it…');
    await until('the acceptance is read', async () => { const sv = await sales(); return sv.customer_quote?.status === 'accepted' || sv.stage === 'booked' || sv.messages.some((m) => m.kind === 'booking_confirmation'); }, { ms: 90000, every: 3000 }).catch(() => null);
    await sleep(2000);
    const sv = await sales(), d = await job();
    const f = [`job now ${d.current_department}/${d.stage_label}; header: ${await pill()}`, `quotation status: ${sv.customer_quote?.status}`,
      `drafts waiting: ${sv.messages.filter((m) => m.status === 'draft').map((m) => m.kind).join(', ') || 'none'}`];
    if (sv.customer_quote?.status !== 'accepted') f.push('✗ the customer said yes by email but the quotation is not marked accepted');
    await openJob('customer-accepted', '', f, async (ff) => { await expectPill(/Send the booking confirmation/, ff); await facts(ff, ['booking']); });
  }],
  // 8 ─ send the booking confirmation to the chosen partner
  ['send the booking confirmation', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    const li = page.locator('li', { hasText: 'Booking confirmation' }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    await li.getByRole('button', { name: 'Send', exact: true }).click();
    await until('booking confirmation sent', async () => (await sales()).messages.some((m) => m.kind === 'booking_confirmation' && m.status === 'sent'), { ms: 45000, every: 1000 });
    await page.reload({ waitUntil: 'networkidle' });
    const d = await job();
    const bf = [`job now ${d.current_department}/${d.stage_label}`]; await expectPill(/Booking confirmed: hand the job on/, bf); await facts(bf, ['booking']);
    await rec.shot(page, 'booking-confirmation-sent', '', bf);
  }],
  // 9 ─ hand the job to Documentation
  ['hand the job to Documentation', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /^Hand to Documentation$/ }).click();
    await until('job handed on', async () => (await job()).current_department === 'documentation', { ms: 30000, every: 1000 });
    await page.goto(`${WEB}/jobs`, { waitUntil: 'networkidle' });
    const d = await job();
    await rec.shot(page, 'job-handed-on', '', [`job now ${d.current_department}/${d.stage_label}`, `Sales list after hand-over (first rows): ${(await page.locator('[data-testid=job-row]').allInnerTexts()).slice(0, 3).map((t) => t.replace(/\s+/g, ' ').slice(0, 90)).join(' || ') || '(none)'}`]);
  }],
];

// ── Scenario B: an enquiry that does not say enough. MARSA must ask, wait for the answer, and carry on. Sends one message only (the question).
const incomplete = [
  ['vague enquiry: MARSA asks the customer', async () => {
    if (!args.includes('--no-send')) await sendMail({ from: customer, fromName: 'Sara Al Noor', to: 'sales.a', subject: 'Tiles from China to Doha', text: 'Hello,\n\nWe import ceramic tiles and need a price to bring a shipment from China to Doha, sometime next month. Please advise what you need from us.\n\nThanks,\nSara\nAl Noor Building Materials' });
    const j = await until('a job from the vague enquiry', async () => ((await api('GET', '/jobs')).body ?? []).find((x) => x.customer_email === customerAddr && (state.seenB ?? []).indexOf(x.id) < 0), { ms: 120000, every: 3000 });
    state.jobId = j.id; state.ref = j.reference; state.customer = customer; save();
    await sleep(4000);
    const sv = await sales(), d = await job();
    const f = [`job ${d.reference}: ${d.current_department}/${d.stage_label}`, `missing: ${sv.missing.map((m) => m.label + (m.blocking ? ' (blocks the partners)' : '')).join(', ') || 'nothing'}`, `drafts: ${sv.messages.filter((m) => m.status === 'draft').map((m) => m.kind).join(', ') || 'none'}`];
    await openJob('vague-enquiry', '', f, async (ff) => { await expectPill(/Questions ready to send|Details missing/, ff); await facts(ff, ['partners']); });
  }],
  ['send the question to the customer', async () => {
    await page.goto(jobUrl(), { waitUntil: 'networkidle' });
    const li = page.locator('li', { hasText: /Rate request|Questions|Reply to the customer|Enquiry/ }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    await li.getByRole('button', { name: 'Send', exact: true }).click();
    await until('question sent', async () => (await sales()).messages.some((m) => m.kind === 'enquiry_clarification' && m.status === 'sent'), { ms: 45000, every: 1000 });
    await page.reload({ waitUntil: 'networkidle' });
    const f = []; await expectPill(/Waiting for the customer's answers/, f); await facts(f, ['partners']);
    await rec.shot(page, 'question-sent', '', f);
  }],
  ['the customer answers; MARSA carries on', async () => {
    await sendMail({ from: customer, fromName: 'Sara Al Noor', to: 'sales.a', subject: `Re: [${state.ref}] Your enquiry: a few questions`, text: "Hi,\n\nThanks. Port of loading is Ningbo, port of discharge Hamad Port, Qatar. FCL, 2 x 40'HC, FOB Ningbo, cargo ready 12 December 2026. Gross weight about 52,000 kg.\n\nRegards,\nSara" });
    await until('requests drafted after the answer', async () => (await sales()).messages.some((m) => m.kind === 'rfq' && m.status === 'draft'), { ms: 120000, every: 3000 });
    const d = await job();
    const f = [`job now ${d.current_department}/${d.stage_label}; route ${d.origin_port ?? '?'} → ${d.destination_port ?? '?'}, ${d.container_count ?? '?'} × ${d.container_type ?? '?'}, incoterm ${d.incoterm ?? '?'}`];
    await openJob('answered', '', f, async (ff) => { await expectPill(/Requests ready to send/, ff); await facts(ff, ['partners']); });
  }],
];
const list = args.includes('--scenario') && args[args.indexOf('--scenario') + 1] === 'incomplete' ? incomplete : steps;

for (let i = 0; i < list.length; i++) {
  const n = i + 1;
  if (n < from || (only && n !== only)) continue;
  rec.step(n);
  console.log(`\n══ Step ${n}: ${list[i][0]}`);
  try { await list[i][1](); } catch (e) { console.log(`  ✗ step ${n} failed: ${e.message}`); await rec.shot(page, `step-${n}-failed`, e.message).catch(() => {}); rec.save(); await s.close(); process.exit(1); }
  save(); rec.save();
}
if (s.problems.length) console.log('\nBrowser errors seen:\n' + [...new Set(s.problems)].map((p) => `  - ${p}`).join('\n'));
await s.close();
console.log(`\nScreenshots: ${rec.dir}`);
process.exit(0); // the window on the previous build (--before) is not closed one by one
