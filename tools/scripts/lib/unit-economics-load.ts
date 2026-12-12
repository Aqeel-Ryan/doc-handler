// The LOAD side of the unit economics: no model call, nothing sent anywhere. Measures on this machine, per unit of work:
//   local reading (OCR + black-out finders) per page; text extraction per PDF page; the sorter per mail; the customer-answer rules (does the model get asked?); memory; the database size per RFQ
// (from a test database's own statistics). The load for 1, 10 and 50 companies is CALCULATED from these units in the report.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { closeLocalReaders, localOcrWords, prepareImages } from '../../../packages/vision/src/index.ts';
import { pdfPageTexts, renderPdfPage } from '../../../packages/filetext/src/index.ts';
import { sortMail, type SortInput } from '../../../packages/intake/src/sort/sort.ts';
import { readCustomerAnswer } from '../../../packages/answers/src/read/reader.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const DIR = path.join(root, 'fixtures/unit-economics');
const ms = (t: number) => Math.round((performance.now() - t) * 10) / 10;
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
type Mail = { id: string; group: string; from?: { name: string; address: string }; subject?: string; text?: string; attachments?: Array<{ filename: string }>; note?: string };
const mails = (n: string): Mail[] => JSON.parse(fs.readFileSync(path.join(DIR, 'mail', n), 'utf8'));

export async function loadMeasure(): Promise<void> {
  const out: Record<string, unknown> = { measuredAt: new Date().toISOString(), machine: { cpus: os.cpus().length, model: os.cpus()[0]?.model, memGb: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()}`, node: process.version } };
  const rss0 = rssMb(); out.rssBaseMb = rss0;

  // 1. local reading: OCR + finders on page images (first call includes loading the models: reported apart)
  const RS = path.join(root, 'fixtures/rate-sheets');
  const pages: Array<{ label: string; img: { mediaType: string; data: Uint8Array } }> = [];
  for (const id of ['rs04', 'rs05', 'rs09']) {
    const f = path.join(RS, `${id}.pdf`); if (!fs.existsSync(f)) continue;
    const bytes = new Uint8Array(fs.readFileSync(f)); const n = (await pdfPageTexts(bytes, 20)).pages;
    for (let p = 1; p <= Math.min(n, 2); p++) pages.push({ label: `${id} p${p}`, img: { mediaType: 'image/jpeg', data: await renderPdfPage(bytes, p) } });
  }
  const scan = path.join(root, 'fixtures/image-cases/files/scan-fax-table.png');
  if (fs.existsSync(scan)) pages.push({ label: 'scan-fax-table.png', img: { mediaType: 'image/png', data: new Uint8Array(fs.readFileSync(scan)) } });
  const ocr: Array<{ label: string; ms: number; words: number; kb: number }> = []; let first: number | null = null; let peak = rss0;
  for (const [i, p] of pages.entries()) {
    const t = performance.now(); const w = await localOcrWords(p.img as never); const d = ms(t);
    if (i === 0) first = d; else ocr.push({ label: p.label, ms: d, words: w.length, kb: Math.round(p.img.data.length / 1024) });
    peak = Math.max(peak, rssMb());
  }
  // repeat the pages once more (warm) for a steadier figure; the process's CPU time over these pages gives the processor seconds a page
  const cpu0 = process.cpuUsage(); const wall0 = performance.now();
  for (const p of pages) { const t = performance.now(); const w = await localOcrWords(p.img as never); ocr.push({ label: `${p.label} (again)`, ms: ms(t), words: w.length, kb: Math.round(p.img.data.length / 1024) }); peak = Math.max(peak, rssMb()); }
  const cpu1 = process.cpuUsage(cpu0); const cpuSecPerPage = Math.round(((cpu1.user + cpu1.system) / 1e6 / pages.length) * 100) / 100; const wallSecPerPage = Math.round(((performance.now() - wall0) / 1000 / pages.length) * 100) / 100;
  out.localReading = { cpuSecPerPage, wallSecPerPage, pagesTimed: ocr.length, firstCallMsIncludingModelLoad: first, medianMsPerPage: med(ocr.map((o) => o.ms)), maxMsPerPage: Math.max(...ocr.map((o) => o.ms)), rssPeakMb: peak, rssAfterMb: rssMb(), pages: ocr };
  // text extraction from text PDFs
  const tx: number[] = [];
  for (const id of ['rs01', 'rs02', 'rs03']) { const f = path.join(RS, `${id}.pdf`); if (!fs.existsSync(f)) continue; const b = new Uint8Array(fs.readFileSync(f)); const t = performance.now(); const r = await pdfPageTexts(b, 20); tx.push(ms(t) / Math.max(1, r.pages)); }
  out.pdfTextMsPerPage = med(tx);
  const prepT: number[] = [];
  for (const id of ['rs01', 'rs03', 'rs04']) { const f = path.join(RS, `${id}.pdf`); if (!fs.existsSync(f)) continue; const t = performance.now(); const p = await prepareImages([{ id, filename: `${id}.pdf`, mime: 'application/pdf', bytes: new Uint8Array(fs.readFileSync(f)) }], { textPdfs: 'send' }); prepT.push(ms(t) / Math.max(1, p.files[0]?.pages ?? 1)); }
  out.prepareMsPerPage = med(prepT);
  await closeLocalReaders();

  // 2. the sorter, per mail (rules only; every lookup answers "unknown")
  const all = [...mails('cost-a.json')];
  const times: number[] = []; const verdicts: Record<string, number> = {};
  for (const m of all.filter((x) => ['ordinary', 'newsletter', 'possible', 'sea_fcl', 'sea_lcl', 'air', 'reefer', 'dg', 'incomplete'].includes(x.group))) {
    const body = m.text ?? '';
    const input: SortInput = { facts: { mailboxKind: 'common', from: m.from?.address ?? null, subject: m.subject ?? '', attachmentNames: (m.attachments ?? []).map((a) => a.filename), listUnsubscribe: /unsubscribe/i.test(body) && m.group === 'newsletter', answersOwnMail: false }, lookups: { linkedByKeys: async () => null, linkedByRef: async () => null, knownSender: async () => null, insideSender: async () => false }, body: () => body };
    const t = performance.now(); const r = await sortMail(input).catch(() => null); times.push(ms(t));
    const k = `${m.group} -> ${r?.verdict ?? r?.class ?? 'error'}`; verdicts[k] = (verdicts[k] ?? 0) + 1;
  }
  out.sorter = { mails: times.length, medianMs: med(times), maxMs: Math.max(...times), verdicts };

  // 3. do the rules decide a customer's answer without the model? (a spy reader counts the asks; no call is possible)
  const answers: Array<{ id: string; note: string; modelAsked: boolean }> = [];
  for (const m of all.filter((x) => x.group === 'customer_answer')) {
    let asked = 0; const spy = { id: 'spy', failures: 0, readJson: async () => { asked++; return null; } };
    await readCustomerAnswer({ subject: m.subject ?? '', body: m.text ?? '' } as never, { reader: spy as never, today: new Date('2026-12-01T00:00:00Z') } as never).catch(() => null);
    answers.push({ id: m.id, note: (m.note ?? '').slice(0, 60), modelAsked: asked > 0 });
  }
  out.customerAnswerRules = answers;
  // (whether the enquiry reader asks the model on every mail that passes its gate is read from the code, not run here: it needs a place resolver)

  // 4. database size per RFQ, from a test database that has RFQs (statistics only: ANALYZE, then each table's rows times its average column widths; indexes and overhead are an assumed 1.6 times)
  try {
    const sh = (db: string, sql: string) => execFileSync('docker', ['exec', 'marsaspot-postgres-1', 'psql', '-U', 'postgres', '-d', db, '-At', '-F', '|', '-c', sql], { encoding: 'utf8' }).trim();
    const db = 'spot_e2e_cargo50';
    sh(db, 'ANALYZE');
    const rfqs = Number(sh(db, 'select count(*) from rfq'));
    const rows = sh(db, `select s.relname, s.n_live_tup, coalesce((select sum(avg_width) from pg_stats p where p.tablename = s.relname and p.schemaname = 'public'), 0) w, pg_total_relation_size(s.relid) total from pg_stat_user_tables s where s.n_live_tup > 0`).split('\n').map((l) => l.split('|')).map(([name, n, w, total]) => ({ name: name!, rows: Number(n), width: Number(w), total: Number(total) }));
    const STATIC = new Set(['port', 'port_alias', 'unlocode', 'country', 'currency', 'code_list', 'code_list_entry', 'dictionary_term']);
    const own = rows.filter((r) => !STATIC.has(r.name) && r.rows < 20000);
    const rowBytes = own.reduce((s, r) => s + r.rows * (r.width + 24), 0);
    out.database = { db, rfqs, tablesCounted: own.length, rowBytes, bytesPerRfqRows: Math.round(rowBytes / Math.max(1, rfqs)), indexFactorAssumed: 1.6, bytesPerRfq: Math.round((rowBytes / Math.max(1, rfqs)) * 1.6), topTables: own.sort((a, b) => b.rows * b.width - a.rows * a.width).slice(0, 6).map((r) => `${r.name}: ${r.rows} rows`) };
  } catch (e) { out.database = { error: String(e instanceof Error ? e.message : e).slice(0, 120) }; }

  // 5. attachment sizes in the mail set (storage), by group
  const sizes: Record<string, number[]> = {};
  for (const m of [...mails('cost-a.json'), ...mails('cost-b.json')] as Array<Mail & { attachments?: Array<{ sizeBytes?: number }> }>) for (const a of m.attachments ?? []) (sizes[m.group] ??= []).push(a.sizeBytes ?? 0);
  out.attachmentBytes = Object.fromEntries(Object.entries(sizes).map(([g, xs]) => [g, { n: xs.length, medianBytes: med(xs), totalBytes: xs.reduce((s, x) => s + x, 0) }]));
  fs.writeFileSync(path.join(DIR, 'load.json'), JSON.stringify(out, null, 1));
  console.log(`load.json written. Local reading: first call ${first} ms (model load), median ${(out.localReading as { medianMsPerPage: number }).medianMsPerPage} ms a page, peak RSS ${peak} MB. Sorter median ${(out.sorter as { medianMs: number }).medianMs} ms a mail. Customer-answer asked the model on ${answers.filter((a) => a.modelAsked).length} of ${answers.length}`);
}
