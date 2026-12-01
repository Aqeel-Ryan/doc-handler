// Customs, through the real screens: the job arrives from Operations; Customs confirms the tariff code and the procedure, checks the declaration worksheet, files the
// declaration, answers an inspection, records the duty paid and the release, and passes the job to Transport.
//   node tools/dev/dept-flow/customs.mjs [--job JOB-2026-0018] [--from 3] [--only 4]
import { startFlow, until, sleep, WEB } from './lib.mjs';
import { openSession } from '../sales-flow/harness.mjs';

const args = process.argv.slice(2);
const REF = args.includes('--job') ? args[args.indexOf('--job') + 1] : 'JOB-2026-0018';
const h = await startFlow({ name: 'customs', email: 'customs@marsa.local', key: 'dept.customs', ref: REF, args });
const { page, rec } = h;
const decl = async () => { const d = await h.job(); return (await h.api('GET', `/jobs/${d.id}/declaration`)).body; };

await h.run([
  ['the job arrives in Customs', async () => {
    const d = await h.job(); await h.open();
    const f = [`${d.reference}: ${d.current_department} / ${d.stage_label}`, `header: ${await h.pill()}`, `page height ${await h.height()}px`, `buttons: ${(await h.buttons()).join(' | ')}`];
    if (d.current_department !== 'customs') f.push(`✗ expected Customs, the job is in ${d.current_department}`);
    const dd = await decl();
    f.push(`worksheet missing: ${(dd.declaration?.missing ?? []).join('; ') || 'nothing'}`);
    await rec.shot(page, 'job-in-customs', '', f);
  }],
  ['set the customs procedure and confirm the tariff code', async () => {
    await h.open();
    await page.locator('select[name=regime]').selectOption({ label: 'Clearance (import for use)' }).catch(async () => { const o = await page.locator('select[name=regime] option').allInnerTexts(); await page.locator('select[name=regime]').selectOption({ index: 1 }); console.log('  procedure choices:', o.join(', ')); });
    await page.getByRole('button', { name: 'Save the procedure' }).click(); await sleep(2000);
    await page.getByPlaceholder(/8708/).fill('6908.90.00.0000');
    await page.locator('label:has-text("Cargo value") input').fill('38500');
    await page.getByRole('button', { name: 'Confirm the code' }).click(); await sleep(3000);
    await page.reload({ waitUntil: 'networkidle' });
    const t = await h.text();
    await rec.shot(page, 'code-confirmed', '', [`header: ${await h.pill()}`, `${(t.match(/6908[^\n]*/) ?? ['(no code shown)'])[0]}`, `${(t.match(/Procedure[^\n]*/) ?? [''])[0]}`, `${(t.match(/(Duty|duty)[^\n]*/) ?? [''])[0]}`]);
  }],
  ['check the declaration worksheet', async () => {
    await h.open();
    await page.getByRole('button', { name: 'Check now' }).first().click(); await sleep(5000); await page.reload({ waitUntil: 'networkidle' });
    const dd = await decl();
    await rec.shot(page, 'declaration-checked', '', [`header: ${await h.pill()}`, `declaration status: ${dd.declaration?.status}`, `still missing: ${(dd.declaration?.missing ?? []).join('; ') || 'nothing'}`, `warnings: ${(dd.declaration?.warnings ?? []).join('; ') || 'none'}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['the Owner lets the Customs person record filings (Team screen)', async () => {
    await h.open();
    const before = (await h.text()).includes('Only a customs declarant');
    const o = await openSession({ email: 'owner@marsa.local', key: 'owner' });
    await o.page.goto(`${WEB}/team`, { waitUntil: 'networkidle' }); await sleep(1500);
    const row = o.page.locator('tr', { hasText: 'customs@marsa.local' });
    const box = row.getByLabel('Can record declarations as filed');
    if (!(await box.isChecked())) { await box.click(); await until('the box is ticked', async () => box.isChecked(), { ms: 15000, every: 500 }); await sleep(1000); }
    await rec.shot(o.page, 'team-declarant', '', [`the Customs person's row: ${(await row.innerText()).replace(/\s+/g, ' ').slice(0, 160)}`, `✓ box ticked: ${await box.isChecked()}`]);
    await o.close();
    await h.open();
    await rec.shot(page, 'customs-sees-form', '', [`before the change the page said "Only a customs declarant ..." : ${before}`, `the filing form is showing: ${await page.getByRole('button', { name: 'Record that it was filed' }).count() > 0}`]);
  }],
  ['file the declaration', async () => {
    await h.open();
    const box = page.getByLabel(/I know the worksheet is incomplete/); if (await box.count()) await box.check();
    await page.locator('label:has-text("The declaration number") input').fill('QA-CD-2026-88412');
    await page.getByRole('button', { name: 'Record that it was filed' }).click(); await sleep(3000); await page.reload({ waitUntil: 'networkidle' });
    const dd = await decl();
    await rec.shot(page, 'declaration-filed', '', [`declaration: ${dd.declaration?.status} no ${dd.declaration?.declaration_no}`, `job stage: ${(await h.job()).stage_label}`, `header: ${await h.pill()}`, ...((await h.job()).stage_label === 'Preparing declaration' && dd.declaration?.status === 'submitted' ? ['✗ the declaration is filed but the job still says "Preparing declaration": the two statuses are separate and the header follows only the job'] : []), `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['customs asks a question, then the duty is paid', async () => {
    await h.open();
    await page.locator('label:has-text("Customs asked a question") input').fill('Please send the packing list with net weights per container.');
    await page.getByRole('button', { name: 'Record the query' }).click(); await sleep(2500); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'customs-query', '', [`declaration: ${(await decl()).declaration?.status}`, `job stage: ${(await h.job()).stage_label}`, `header: ${await h.pill()}`]);
    await page.locator('input[name=amount]').fill('1925'); await page.locator('input[name=receipt]').fill('RCPT-77120');
    await page.getByRole('button', { name: /Record (the )?duty|Duty paid|Record that the duty/ }).first().click(); await sleep(3000); await page.reload({ waitUntil: 'networkidle' });
    await rec.shot(page, 'duty-paid', '', [`declaration: ${(await decl()).declaration?.status}`, `job stage: ${(await h.job()).stage_label}`, `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['customs releases the cargo and the job passes to Transport', async () => {
    await h.open();
    const rel = page.getByRole('button', { name: /released|Release/i }).first();
    const f = [];
    if (await rel.count()) { f.push(`pressing: ${(await rel.innerText()).trim()}`); await rel.click(); await sleep(3000); await page.reload({ waitUntil: 'networkidle' }); }
    f.push(`declaration: ${(await decl()).declaration?.status}`, `job stage: ${(await h.job()).stage_label}`, `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`);
    await rec.shot(page, 'released', '', f);
    for (let i = 0; i < 4 && !(await page.getByRole('button', { name: /^Hand to Transport/ }).isEnabled().catch(() => false)); i++) { const a = await h.advance(); f.push(...a); await rec.shot(page, `advanced-${i + 1}`, '', [...a, `header: ${await h.pill()}`]); }
    const hand = page.getByRole('button', { name: /^Hand to Transport/ });
    if (!(await hand.count()) || !(await hand.isEnabled())) throw new Error('"Hand to Transport" is not available');
    await hand.click(); await sleep(3000);
    await rec.shot(page, 'handed-to-transport', '', ['✓ handed to Transport']);
  }],
]);
