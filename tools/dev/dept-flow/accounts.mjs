// Accounts, through the real screens: the job arrives from Transport with the charges the earlier departments created; Accounts checks them, records the supplier
// invoices and payments, invoices the customer (a real send), records the customer's payment, and closes the job.
//   node tools/dev/dept-flow/accounts.mjs [--job JOB-2026-0018] [--from 3] [--only 4]
import { startFlow, until, sleep } from './lib.mjs';

const args = process.argv.slice(2);
const REF = args.includes('--job') ? args[args.indexOf('--job') + 1] : 'JOB-2026-0018';
const h = await startFlow({ name: 'accounts', email: 'accounts@marsa.local', key: 'dept.accounts', ref: REF, args });
const { page, rec } = h;
const av = async () => { const d = await h.job(); return (await h.api('GET', `/jobs/${d.id}/accounts`)).body; };

await h.run([
  ['the job arrives in Accounts', async () => {
    const d = await h.job(); await h.open();
    const a = await av();
    const f = [`${d.reference}: ${d.current_department} / ${d.stage_label}`, `header: ${await h.pill()}`, `page height ${await h.height()}px`, `buttons: ${(await h.buttons()).join(' | ')}`,
      `charges: ${(a.ledger?.charges ?? []).map((c) => `${c.direction} ${c.kind} ${c.currency} ${c.amount} (${c.status ?? ''})`).join(' ; ') || 'none'}`, `keys: ${Object.keys(a).join(', ')}`];
    if (d.current_department !== 'accounts') f.push(`✗ expected Accounts, the job is in ${d.current_department}`);
    await rec.shot(page, 'job-in-accounts', '', f);
  }],
  ['record the suppliers\' invoice numbers', async () => {
    await h.open();
    const rows = page.locator('tbody tr').filter({ has: page.getByPlaceholder('Their invoice no.') });
    const n = await rows.count(); const f = [`${n} supplier charge(s) waiting for their invoice number`];
    for (let i = 0; i < n; i++) { const r = page.locator('tbody tr').filter({ has: page.getByPlaceholder('Their invoice no.') }).first(); await r.getByPlaceholder('Their invoice no.').fill(`SI-${REF.slice(-4)}-${i + 1}`); await r.getByRole('button', { name: 'Record', exact: true }).click(); await sleep(2200); await page.reload({ waitUntil: 'networkidle' }); }
    const a = await av();
    await rec.shot(page, 'supplier-invoices', '', [...f, `charges now: ${a.ledger.charges.filter((c) => c.direction === 'payable').map((c) => `${c.description.slice(0, 22)} → invoice ${c.supplier_invoice_ref ?? 'none'}`).join(' ; ')}`, `header: ${await h.pill()}`]);
  }],
  ['draft the customer invoice and send it', async () => {
    await h.open();
    // MARSA drafts the invoice by itself within a minute of the job arriving; press the button only if it has not yet.
    const mk = page.getByRole('button', { name: 'Draft the invoice now' });
    if (await mk.count()) { await mk.click(); await sleep(3000); }
    await page.reload({ waitUntil: 'networkidle' });
    const a = await av();
    await rec.shot(page, 'invoice-drafted', '', [`invoice: ${a.invoice?.invoice_no} ${a.invoice?.status} ${a.invoice?.currency} ${a.invoice?.total}`, `messages: ${(a.messages ?? []).map((m) => m.kind + ':' + m.status + '->' + (m.to_addrs ?? []).join(',')).join(' | ')}`, `header: ${await h.pill()}`]);
    const li = page.locator('li', { hasText: /invoice/i }).filter({ has: page.getByRole('button', { name: 'Send', exact: true }) }).first();
    await li.getByRole('button', { name: 'Send', exact: true }).click();
    await until('invoice sent', async () => ((await av()).messages ?? []).some((m) => m.kind === 'invoice' && m.status === 'sent'), { ms: 45000, every: 1500 });
    await page.reload({ waitUntil: 'networkidle' });
    const b = await av();
    await rec.shot(page, 'invoice-sent', '', [`✓ invoice sent`, `invoice status: ${b.invoice?.status}`, `job stage: ${(await h.job()).stage_label}`, `header: ${await h.pill()}`]);
  }],
  ['pay the suppliers', async () => {
    await h.open();
    for (let i = 0; i < 3; i++) { const b = page.locator('tbody tr').getByRole('button', { name: 'Paid', exact: true }).first(); if (!(await b.count())) break; await b.click(); await sleep(2200); await page.reload({ waitUntil: 'networkidle' }); }
    const a = await av();
    await rec.shot(page, 'suppliers-paid', '', [`payables: ${a.ledger.charges.filter((c) => c.direction === 'payable').map((c) => `${c.description.slice(0, 20)} settled ${c.settled_at ? 'yes' : 'NO'}`).join(' ; ')}`, `header: ${await h.pill()}`]);
  }],
  ['the customer pays: record the payment', async () => {
    await h.open();
    await page.locator('input[name=ref]').last().fill('BANK-TRF-77421');
    await page.getByRole('button', { name: 'Record the payment' }).click(); await sleep(3000); await page.reload({ waitUntil: 'networkidle' });
    const a = await av();
    await rec.shot(page, 'payment-recorded', '', [`invoice: ${a.invoice?.status}, paid ${a.invoice?.paid_amount} of ${a.invoice?.total}`, `job stage: ${(await h.job()).stage_label}`, `header: ${await h.pill()}`, `buttons: ${(await h.buttons()).join(' | ')}`]);
  }],
  ['close the job', async () => {
    await h.open();
    const f = [];
    for (let i = 0; i < 3; i++) { const a = await h.advance(); f.push(...a); if (a[0].startsWith('no ')) break; }
    const d = await h.job();
    await rec.shot(page, 'closed', '', [...f, `job: ${d.status} / ${d.current_department} / ${d.stage_label}`, `header: ${await h.pill()}`, d.status === 'open' ? '✗ the job is still open after Paid and closed' : '✓ the job is closed']);
  }],
]);
