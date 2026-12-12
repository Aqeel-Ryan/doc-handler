// UNIT ECONOMICS (12 Dec 2026, owner's order, batch 6 extra job 4). Measures what a model call costs on mail of realistic length; changes nothing in the product.
//   pnpm exec tsx tools/scripts/unit-economics.ts plan       no key, no call: the steps, the number of live calls and the expected cost
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/unit-economics.ts measure     live (key from .env, never printed); appends one line per call to fixtures/unit-economics/usage.jsonl. Cap: MAX_USD (default 4.00), MAX_CALLS (default 400)
//   pnpm exec tsx tools/scripts/unit-economics.ts load       no model: local reading time per page, sorter time per mail, memory (writes fixtures/unit-economics/load.json)
//   pnpm exec tsx tools/scripts/unit-economics.ts report     no model: rebuilds docs/records/UNIT-ECONOMICS.md and UNIT-ECONOMICS.csv from the usage log (and load.json)
// Every prompt is built by the product's own builders (enquiryModelText, modelText, moodModelText, answerModelText, planTask, ...) and goes through the real gateway (name shield,
// local reading step for images), so tokens are what the product sends. COLD cache: the first call of a task carries a run-only marker in the instructions, so no earlier cache can answer it
// (a few tokens more than the product); WARM: the next call with the same marker reads the cache. The mail is synthetic (docs/records/blind-brief/cost-a.md, cost-b.md).
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import type { JsonReader, JsonTask } from '../../packages/kernel/src/index.ts';
import { createGateway, fixedDictionary, setUsageSink } from '../../packages/llm/src/index.ts';
import { cappedClient, anthropicClient, emptyCapStats, type MessagesCreate } from '../../packages/llm/src/record.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText, PLAIN_REQUEST_INSTRUCTIONS, PLAIN_REQUEST_SCHEMA, plainModelText, CLASSIFY_INSTRUCTIONS, CLASSIFY_SCHEMA, classifyModelText, wrapEmail } from '../../packages/intake/src/read/index.ts';
import { ANSWER_INSTRUCTIONS as CUSTOMER_ANSWER_INSTRUCTIONS, ANSWER_SCHEMA as CUSTOMER_ANSWER_SCHEMA, answerModelText } from '../../packages/answers/src/read/reader.ts';
import { MOOD_INSTRUCTIONS, MOOD_SCHEMA, MOOD_TASK, moodModelText } from '../../packages/signals/src/read/mood.ts';
import { QUOTE_INSTRUCTIONS, QUOTE_SCHEMA } from '../../packages/sourcing/src/quote/model.ts';
import { modelText as partnerModelText } from '../../packages/sourcing/src/quote/text.ts';
import { askedFor, PARTNER_QUOTE_TASK } from '../../packages/sourcing/src/quote/read.ts';
import { planTask, type KnownId } from '../../packages/aqeel/src/plan.ts';
import { answerTask } from '../../packages/aqeel/src/present.ts';
import { polishTask } from '../../packages/aqeel/src/polish.ts';
import { closeLocalReaders, prepareImages, readPartnerQuoteFromImagesDetailed, type Prepared } from '../../packages/vision/src/index.ts';
import { renderPdfPage } from '../../packages/filetext/src/index.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
export const DIR = path.join(root, 'fixtures/unit-economics');
export const USAGE = path.join(DIR, 'usage.jsonl');
const cmd = process.argv[2] ?? 'plan';
const RUN = `ue${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;

// ── the mail (synthetic, written by the test-mail writer) ──
interface Mail { id: string; group: string; mailbox?: string; from?: { name: string; address: string }; to?: string[]; subject?: string; date?: string; text?: string; attachments?: Array<{ filename: string; mime: string; sizeBytes: number; text?: string }>; lane?: { mode: string; origin: string; destination: string }; note?: string; thread?: Array<{ from: { name: string; address: string } | string; to?: unknown; date?: string; subject?: string; text: string }>; chat?: Array<{ from: string; at?: string; text: string }>; }
const load = (n: string): Mail[] => { const f = path.join(DIR, 'mail', n); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) as Mail[] : []; };
const MAILS = [...load('cost-a.json'), ...load('cost-b.json')];
const of = (g: string): Mail[] => MAILS.filter((m) => m.group === g);

// Length levels (the writers wrote short mail): AS WRITTEN; REALISTIC adds the company disclaimer and two quoted earlier messages; HEAVY adds a long disclaimer and five.
const DISCLAIMER = 'CONFIDENTIALITY NOTICE: This message and any attachments are intended solely for the addressee and may contain confidential or legally privileged information. If you are not the intended recipient you must not read, copy, distribute or act on it; please notify the sender immediately by return mail and delete it from your system. Any views expressed are those of the sender and not necessarily of the company. The company accepts no liability for loss or damage arising from the use of this message or from viruses. Please consider the environment before printing this email. Registered office and company number are available on request. ';
const SIGN = '\n--\nBest regards,\nA. Coordinator | Senior Operations Executive\nExample Freight Co. WLL\nTel +000 0000 0000 | Mob +000 0000 0001\nOffice 12, Example Tower, Business Bay, Example City\nwww.example-freight.test | ops@example-freight.test\n';
export function pad(text: string, level: 'written' | 'realistic' | 'heavy'): string {
  if (level === 'written') return text;
  const quote = (t: string, n: number) => Array.from({ length: n }, (_, i) => `\n\nOn Tue, ${3 + i} Nov 2026 at 09:${10 + i}, Earlier Sender <earlier${i}@example.test> wrote:\n` + t.split('\n').map((l) => `> ${l}`).join('\n') + SIGN.split('\n').map((l) => `> ${l}`).join('\n')).join('');
  return level === 'realistic' ? `${text}${SIGN}\n${DISCLAIMER}${quote(text, 2)}` : `${text}${SIGN}\n${DISCLAIMER.repeat(2)}${quote(text, 5)}`;
}

// ── steps ──
type Phase = 'cold' | 'warm';
interface Ctx { reader: JsonReader; tag: (scenario: string, step: string, phase: Phase) => void; marker: (task: string | null) => void }
interface Step { scenario: string; step: string; task: string; model: 'haiku' | 'sonnet'; coldWarm: boolean; calls: number; run: (c: Ctx, phase: Phase) => Promise<void> }
const STEPS: Step[] = [];
const T0 = new Date('2026-12-01T09:00:00Z');
let firstOfTask = new Set<string>();
function add(s: Omit<Step, 'coldWarm'> & { coldWarm?: boolean }): void {
  const coldWarm = s.coldWarm ?? !firstOfTask.has(s.task);
  firstOfTask.add(s.task);
  STEPS.push({ ...s, coldWarm });
}
const word = (t: string): string => t;
const mailOf = (m: Mail, level: 'written' | 'realistic' | 'heavy' = 'written') => ({ fromName: m.from?.name ?? '', from: m.from?.address ?? '', subject: m.subject ?? '', body: pad(m.text ?? '', level) });
const textStep = (scenario: string, step: string, task: string, model: 'haiku' | 'sonnet', build: () => JsonTask, o: { coldWarm?: boolean } = {}) =>
  add({ scenario, step, task, model, calls: 1, coldWarm: o.coldWarm, run: async (c, phase) => { c.tag(scenario, step, phase); await c.reader.readJson(build()).catch(() => null); } });
// the product's askModel wrapper for enquiry, plain-request and mail-classify: "Received <date>" then the text, wrapped, cut at 8000
const wrapped = (t: string): string => `Received ${T0.toISOString().slice(0, 10)}\n\n${wrapEmail(t.slice(0, 8000))}`;
const EQUIP: Record<string, Record<string, unknown>> = { FCL: { container_type: '40HC', count: 2 }, LCL: { cbm: 12, kg: 3800 }, air: { kg: 850, chargeable_kg: 900 }, road: { trucks: 1 } };
const LEVELS = ['written', 'realistic', 'heavy'] as const;

export function buildSteps(): void {
  STEPS.length = 0; firstOfTask = new Set();
  const enquiryTask = (m: Mail, level: typeof LEVELS[number]): JsonTask => ({ name: 'enquiry', instructions: ENQUIRY_INSTRUCTIONS, schema: ENQUIRY_SCHEMA, text: wrapped(enquiryModelText(mailOf(m, level))) });
  // 1. enquiries by mode (a mail that becomes an RFQ): the sorter settles it, then enquiry (Haiku) and, once linked, mood-read (Haiku)
  const modes: Array<[string, string]> = [['sea_fcl', 'sea full container'], ['sea_lcl', 'sea shared container'], ['air', 'air'], ['reefer', 'reefer'], ['dg', 'dangerous goods'], ['incomplete', 'incomplete request']];
  for (const [g, label] of modes) {
    const ms = of(g); if (!ms.length) continue;
    textStep(`rfq:${label}`, 'enquiry (as written)', 'enquiry', 'haiku', () => enquiryTask(ms[0]!, 'written'));
    for (const lv of ['realistic', 'heavy'] as const) textStep(`rfq:${label}`, `enquiry (${lv})`, 'enquiry', 'haiku', () => enquiryTask(ms[0]!, lv), { coldWarm: false });
    for (const [i, m] of ms.slice(1).entries()) textStep(`rfq:${label}`, `enquiry (as written, mail ${i + 2})`, 'enquiry', 'haiku', () => enquiryTask(m, 'written'), { coldWarm: false });
    textStep(`rfq:${label}`, 'mood-read (first customer mail)', MOOD_TASK, 'haiku', () => ({ name: MOOD_TASK, instructions: MOOD_INSTRUCTIONS, schema: MOOD_SCHEMA, text: moodModelText({ mailText: pad(ms[0]!.text ?? '', 'realistic'), language: 'en', earlierCustomerMails: 0 }) }));
  }
  // possible RFQ made into an RFQ: the same enquiry call; one that is dismissed makes no call. The classifier runs only on mail the rules could not decide.
  for (const [i, m] of of('possible').entries()) textStep('possible RFQ', `mail-classify (mail ${i + 1})`, 'mail-classify', 'haiku', () => ({ name: 'mail-classify', instructions: CLASSIFY_INSTRUCTIONS, schema: CLASSIFY_SCHEMA, text: wrapped(classifyModelText(mailOf(m, 'realistic'))) }));
  for (const [i, m] of of('possible').entries()) textStep('possible RFQ', `enquiry when made an RFQ (mail ${i + 1})`, 'enquiry', 'haiku', () => enquiryTask(m, 'realistic'), { coldWarm: false });
  // a colleague's plain request (inside mail)
  for (const [i, m] of of('sea_fcl').slice(0, 2).entries()) textStep('inside request', `plain-request (mail ${i + 1})`, 'plain-request', 'haiku', () => ({ name: 'plain-request', instructions: PLAIN_REQUEST_INSTRUCTIONS, schema: PLAIN_REQUEST_SCHEMA, text: wrapped(plainModelText(mailOf(m, 'realistic'))) }));
  // 4. questions to the customer: the customer's answers are read by mood-read (rules read the values)
  for (const m of of('incomplete')) if (/r2|answer|reply/i.test(m.note ?? '')) textStep('incomplete request, answer to our question', `mood-read (${m.id})`, MOOD_TASK, 'haiku', () => ({ name: MOOD_TASK, instructions: MOOD_INSTRUCTIONS, schema: MOOD_SCHEMA, text: moodModelText({ mailText: pad(m.text ?? '', 'realistic'), language: 'en', earlierCustomerMails: 1 }) }));
  // 8. the customer's answer to a quotation
  for (const [i, m] of of('customer_answer').entries()) {
    textStep('customer answer', `mood-read (${m.note?.slice(0, 30) ?? m.id})`, MOOD_TASK, 'haiku', () => ({ name: MOOD_TASK, instructions: MOOD_INSTRUCTIONS, schema: MOOD_SCHEMA, text: moodModelText({ mailText: m.text ?? '', language: 'en', earlierCustomerMails: 2 }) }));
    textStep('customer answer', `customer-answer when the rules do not decide (${m.id})`, 'customer-answer', 'haiku', () => ({ name: 'customer-answer', instructions: CUSTOMER_ANSWER_INSTRUCTIONS, schema: CUSTOMER_ANSWER_SCHEMA, text: answerModelText({ subject: m.subject ?? '', body: m.text ?? '' } as never) }));
    void i;
  }
  // 5. partner replies (Sonnet): the text call, by reply kind and at three lengths
  const lane = (m: Mail) => ({ mode: m.lane?.mode ?? 'FCL', equipment: EQUIP[m.lane?.mode ?? 'FCL'] ?? EQUIP.FCL! });
  const pq = (m: Mail, level: typeof LEVELS[number], attach = false): JsonTask => ({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, maxTokens: 4000,
    text: `${askedFor({ today: T0, lane: lane(m) } as never)}${partnerModelText({ subject: m.subject ?? '', body: pad(m.text ?? '', level), ...(attach && m.attachments?.[0]?.text ? { attachments: m.attachments[0].text } : {}) })}` });
  const kinds: Array<[string, string]> = [['partner_text', 'plain text'], ['partner_partial', 'quotes only part of the route'], ['partner_revision', 'revised price']];
  for (const [g, label] of kinds) for (const [i, m] of of(g).entries()) textStep(`partner reply: ${label}`, `partner-quote (${m.id}${m.lane ? ', ' + m.lane.mode : ''})`, PARTNER_QUOTE_TASK, 'sonnet', () => pq(m, 'realistic'));
  const pt = of('partner_text')[0];
  if (pt) for (const lv of ['written', 'heavy'] as const) textStep('partner reply: plain text', `partner-quote (${lv})`, PARTNER_QUOTE_TASK, 'sonnet', () => pq(pt, lv), { coldWarm: false });
  for (const m of of('partner_table_pdf')) textStep('partner reply: PDF rate sheet', `partner-quote on the cover mail (${m.id}): no figure in the body`, PARTNER_QUOTE_TASK, 'sonnet', () => pq({ ...m, text: (m.text ?? '').slice(0, 900) }, 'written'));
  for (const m of of('partner_table_pdf')) textStep('partner reply: PDF rate sheet', `partner-quote with the sheet's text as .csv (${m.id})`, PARTNER_QUOTE_TASK, 'sonnet', () => pq(m, 'written', true));
  for (const m of of('partner_sheet')) textStep('partner reply: spreadsheet', `partner-quote on the body only (${m.id}); the .xlsx is stored, not sent`, PARTNER_QUOTE_TASK, 'sonnet', () => pq(m, 'realistic'));
  for (const m of of('partner_sheet')) textStep('partner reply: spreadsheet', `partner-quote with the rows as .csv (${m.id})`, PARTNER_QUOTE_TASK, 'sonnet', () => pq(m, 'written', true));
  // 7. a long thread: every mail is read alone (quoted history cut): customer mails by mood-read, partner mails by partner-quote
  for (const t of of('thread')) (t.thread ?? []).forEach((x, i) => {
    const fromAddr = typeof x.from === 'string' ? x.from : x.from.address;
    const partner = /partner|agent|line|carrier|cargo|shipping|air|freight|logistic|transport|consol/i.test(fromAddr) && !/customer|buyer/i.test(fromAddr);
    if (i === 0 || i % 2 === 1 || partner) textStep('long thread (16 mails)', `mail ${i + 1}: ${partner ? 'partner-quote' : 'mood-read'}`, partner ? PARTNER_QUOTE_TASK : MOOD_TASK, partner ? 'sonnet' : 'haiku', () => partner
      ? pq({ id: `t${i}`, group: 'thread', subject: x.subject ?? t.subject, text: x.text, lane: { mode: 'FCL', origin: 'A', destination: 'B' } }, 'written')
      : ({ name: MOOD_TASK, instructions: MOOD_INSTRUCTIONS, schema: MOOD_SCHEMA, text: moodModelText({ mailText: x.text, language: 'en', earlierCustomerMails: Math.floor(i / 2) }) }));
  });
  // WhatsApp customer line: the chat becomes an RFQ (enquiry); a status question is read by the rules
  for (const m of of('whatsapp_enquiry')) textStep('WhatsApp customer line: enquiry', `enquiry on the chat (${m.id})`, 'enquiry', 'haiku', () => ({ name: 'enquiry', instructions: ENQUIRY_INSTRUCTIONS, schema: ENQUIRY_SCHEMA, text: wrapped(enquiryModelText({ fromName: '', from: '', subject: '', body: (m.chat ?? []).map((x) => x.text).join('\n') })) }), { coldWarm: false });
  // 10. Aqeel (Haiku): the planner for every question; the presenter when there are results; the polish only when switched on
  const known: KnownId[] = Array.from({ length: 12 }, (_, i) => ({ type: 'rfq', id: `rfq-${i}`, ref: `RFQ-2026-${1180 + i}`, name: `Harbour Stores ${i + 1}` }));
  const qs = of('aqeel_questions');
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ ref: `RFQ-2026-${1100 + i}`, customer: `Harbour Stores ${i + 1} Trading LLC`, status: ['waiting for partners', 'check', 'price', 'sent'][i % 4], step: ['compare', 'drafts', 'price', 'sent'][i % 4], mode: ['FCL', 'LCL', 'air'][i % 3], origin: 'Shanghai', destination: 'Jebel Ali', age_days: 1 + (i % 9), partners_asked: 3, partners_replied: i % 4 }));
  for (const [i, q] of qs.entries()) {
    const long = i >= qs.length - 2, lookup = i >= 2 && i < 4;
    textStep('Aqeel', `plan (${long ? 'long chatty' : lookup ? 'needs data' : 'short'} question ${i + 1})`, 'aqeel-plan', 'haiku', () => planTask({ question: q.text ?? '', today: '2026-12-12', earlier: i % 2 ? ['What is waiting for me?', 'Which partners have not replied?'] : [], known }));
    if (!(i < 2)) textStep('Aqeel', `answer (${long ? 'long chatty' : 'needs data'} question ${i + 1})`, 'aqeel-answer', 'haiku', () => answerTask({ question: q.text ?? '', lang: 'en', results: [{ tool: 'partner_replies', data: rows(lookup ? 14 : 8) }, { tool: 'rate_history', data: rows(6) }], untrusted: lookup ? [{ source: 'partner_reply', id: 'm1', text: pad(of('partner_text')[0]?.text ?? '', 'written') }] : [] }));
    else textStep('Aqeel', `answer (short question ${i + 1})`, 'aqeel-answer', 'haiku', () => answerTask({ question: q.text ?? '', lang: 'en', results: [{ tool: 'my_rfqs', data: rows(10) }], untrusted: [] }));
  }
  textStep('Aqeel', 'polish (a draft note, switched on)', 'aqeel-polish', 'haiku', () => polishTask({ note: 'Hi, can you confirm the free time at destination and whether the rate includes THC? We need an answer by Thursday please.', lang: 'en', reference: 'RFQ-2026-1187' }));
}

// ── preparing images for the vision steps ──
const RS = path.join(root, 'fixtures/rate-sheets');
async function visionPlan(): Promise<Array<{ label: string; kind: string; file: string; prepared: () => Promise<Prepared> }>> {
  const out: Array<{ label: string; kind: string; file: string; prepared: () => Promise<Prepared> }> = [];
  const pdf = (id: string) => async () => prepareImages([{ id, filename: `${id}.pdf`, mime: 'application/pdf', bytes: new Uint8Array(fs.readFileSync(path.join(RS, `${id}.pdf`))) }], { textPdfs: 'send' });
  const files = fs.readdirSync(RS).filter((f) => /^rs\d+\.pdf$/.test(f)).sort();
  const info: Array<{ id: string; kb: number; pages: number; images: number; text: number }> = [];
  for (const f of files) { const id = f.replace('.pdf', ''); const p = await pdf(id)(); const fl = p.files[0]; info.push({ id, kb: Math.round(fs.statSync(path.join(RS, f)).size / 1024), pages: fl?.pages ?? 0, images: fl?.images?.length ?? 0, text: fl?.pageText?.length ?? 0 }); }
  const textOnly = info.filter((i) => i.images === 0 && i.text > 0).sort((a, b) => a.pages - b.pages);
  const mixed = info.filter((i) => i.images > 0).sort((a, b) => b.images - a.images);
  if (textOnly[0]) out.push({ label: `text-PDF rate sheet, ${textOnly[0].pages} page(s) as text (${textOnly[0].id}, ${textOnly[0].kb} KB)`, kind: 'text_pdf', file: textOnly[0].id, prepared: pdf(textOnly[0].id) });
  const tmulti = textOnly.at(-1); if (tmulti && tmulti.pages > 1) out.push({ label: `multi-page text-PDF rate sheet, ${tmulti.pages} pages as text (${tmulti.id}, ${tmulti.kb} KB)`, kind: 'multi_text', file: tmulti.id, prepared: pdf(tmulti.id) });
  if (mixed[0]) out.push({ label: `PDF rate sheet with image pages, ${mixed[0].pages} pages, ${mixed[0].images} as images (${mixed[0].id}, ${mixed[0].kb} KB)`, kind: 'multi_image', file: mixed[0].id, prepared: pdf(mixed[0].id) });
  const scan = path.join(root, 'fixtures/image-cases/files/scan-fax-table.png');
  if (fs.existsSync(scan)) out.push({ label: `a scanned fax of a rate table (scan-fax-table.png, ${Math.round(fs.statSync(scan).size / 1024)} KB)`, kind: 'scan', file: 'scan-fax-table.png', prepared: async () => prepareImages([{ id: 'scan', filename: 'scan-fax-table.png', mime: 'image/png', bytes: new Uint8Array(fs.readFileSync(scan)) }]) });
  return out;
}

// ── the run ──
interface Row { run: string; scenario: string; step: string; phase: Phase; task: string; model: string; in: number | null; cw: number | null; cr: number | null; out: number | null; cost: number | null; status: string; ms: number }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  fs.mkdirSync(DIR, { recursive: true });
  buildSteps();
  const DRY = cmd !== 'measure' && cmd !== 'probe';
  if (!DRY) loadEnv();
  if (!DRY && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed).'); process.exitCode = 2; return; }
  const maxUsd = Number(process.env.MAX_USD ?? 4), maxCalls = Number(process.env.MAX_CALLS ?? 400);
  let cur = { scenario: '', step: '', phase: 'warm' as Phase }; let marker: string | null = null;
  const rows: Row[] = []; let t0 = 0;
  setUsageSink((e) => {
    if (/:image$/.test(e.task) || e.status === 'replayed') return;
    rows.push({ run: RUN, ...cur, task: e.task, model: e.model, in: e.inputTokens, cw: e.cacheCreationTokens ?? null, cr: e.cacheReadTokens ?? null, out: e.outputTokens, cost: e.cost, status: e.status, ms: Math.round(performance.now() - t0) });
  });
  // the client: the real one under a cap; the marker goes on the end of the instructions so a COLD call cannot meet an earlier cache
  const real = DRY ? null : cappedClient(anthropicClient(process.env.ANTHROPIC_API_KEY ?? ''), { maxCalls, maxUsd }, { stopOnRefusal: true });
  const stats = real?.stats ?? emptyCapStats();
  const client: MessagesCreate = {
    beta: { messages: { create: async (params: Record<string, unknown>) => {
      if (!real) throw new Error('dry');
      const p = { ...params } as { system?: Array<{ type: string; text: string; cache_control?: unknown }> };
      if (marker && Array.isArray(p.system) && p.system[0]) p.system = [{ ...p.system[0], text: `${p.system[0].text}\n[measurement run ${marker}]` }, ...p.system.slice(1)];
      t0 = performance.now();
      return real.client.beta.messages.create(p as unknown as Record<string, unknown>);
    } } },
  };
  const gw = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'live', client });
  // a counting reader for `plan`: no call, the call counted and priced from the characters (4 per token) and the task's earlier average
  const planned: Array<{ scenario: string; step: string; task: string; model: string; calls: number; chars: number }> = [];
  const counting: JsonReader = { id: 'plan', failures: 0, async readJson(t: JsonTask) { const last = planned.at(-1); const chars = (t.instructions?.length ?? 0) + JSON.stringify(t.schema).length + (t.text?.length ?? 0) + (t.images?.length ?? 0) * 9200; if (last && last.scenario === cur.scenario && last.step === cur.step) { last.calls++; last.chars += chars; } else planned.push({ scenario: cur.scenario, step: cur.step, task: t.name, model: t.name === PARTNER_QUOTE_TASK || /^vision/.test(t.name) ? 'sonnet' : 'haiku', calls: 1, chars }); return null; } } as JsonReader;
  const reader: JsonReader = DRY ? counting : (gw as unknown as JsonReader);
  const ctx: Ctx = { reader, tag: (scenario, step, phase) => { cur = { scenario, step, phase }; }, marker: (t) => { marker = t ? `${RUN}-${t}` : null; } };

  if (cmd === 'report') { const { report } = await import('./lib/unit-economics-report.ts'); await report(); return; }
  if (cmd === 'load') { const { loadMeasure } = await import('./lib/unit-economics-load.ts'); await loadMeasure(); return; }

  if (cmd === 'probe') {
    // THE CACHE LIFETIME: one task, the same instructions, called at 0 s, +4 min (inside five minutes: expect a read) and +9.5 min (five minutes after the last read: expect a write again)
    const m = of('sea_fcl')[0]!; const task: JsonTask = { name: 'enquiry', instructions: ENQUIRY_INSTRUCTIONS, schema: ENQUIRY_SCHEMA, text: wrapped(enquiryModelText(mailOf(m, 'written'))) };
    ctx.marker('probe');
    for (const [i, wait] of [[0, 0], [1, 240], [2, 330]] as Array<[number, number]>) { await sleep(wait * 1000); cur = { scenario: 'cache lifetime probe', step: `call ${i + 1} at +${[0, 4, 9.5][i]} min`, phase: 'warm' }; await reader.readJson(task).catch(() => null); }
    fs.appendFileSync(USAGE, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    for (const r of rows) console.log(`${r.step}: in ${r.in} write ${r.cw} read ${r.cr} out ${r.out} USD ${r.cost}`);
    return;
  }
  const vp = await visionPlan();
  // text steps: cold + warm for the first call of a task (same marker, back to back), warm for the rest
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
  const order = STEPS.filter((s) => !only || only.test(s.scenario));
  for (const s of order) {
    if (halted()) break;
    if (s.coldWarm) { ctx.marker(s.task); await s.run(ctx, 'cold'); await s.run(ctx, 'warm'); } else { const mk = marker as string | null; if (!mk || !mk.endsWith(`-${s.task}`)) ctx.marker(s.task); await s.run(ctx, 'warm'); }
  }
  // vision steps: the first reading (and, for a single unproven quote, the second); cold then warm
  const lane = { mode: 'FCL', equipment: { container_type: '40HC', count: 1 } };
  const vctx = { reader, today: T0, places: { origin: { locode: null, names: ['Shanghai'] }, destination: { locode: null, names: ['Jebel Ali'] }, codeOf: () => null }, lane, incoterm: 'FOB', cargo: { weightKg: 18000, volumeCbm: null } };
  for (const v of (only && !only.test('vision') ? [] : vp)) {
    if (halted()) break;
    const prepared = await v.prepared();
    ctx.marker(`vision-read-${v.kind}`);
    for (const phase of ['cold', 'warm'] as Phase[]) {
      cur = { scenario: `partner reply: ${v.kind === 'scan' ? 'scan' : v.kind === 'text_pdf' ? 'text PDF rate sheet' : v.kind === 'multi_text' ? 'multi-page rate sheet (text)' : 'multi-page rate sheet (images)'}`, step: `vision-read: ${v.label}`, phase };
      await readPartnerQuoteFromImagesDetailed(prepared, reader as never, vctx as never).catch(() => null);
      if (DRY) break;
    }
    {
      // the second, independent reading as the product makes it (its own task name and instructions); measured on every kind, but the product runs it only for a single quote the arithmetic does not prove
      ctx.marker(`vision-read-second-${v.kind}`);
      for (const phase of ['cold', 'warm'] as Phase[]) { cur = { scenario: cur.scenario, step: `vision-read-second: ${v.label}`, phase }; await readPartnerQuoteFromImagesDetailed(prepared, reader as never, vctx as never, { pass: 'second' } as never).catch(() => null); if (DRY) break; }
    }
  }
  function halted(): boolean { return stats.capHit || stats.stopped !== null; }

  if (DRY) {
    const PRICE = { haiku: { in: 0.1, out: 0.5 }, sonnet: { in: 2, out: 10 } } as const;
    let calls = 0, usd = 0;
    for (const s of STEPS) for (let i = 0; i < (s.coldWarm ? 2 : 1); i++) { calls++; }
    const rowsOut = planned.map((p) => { const tok = p.chars / 4; const out = p.model === 'sonnet' ? 400 : 150; const c = (tok * PRICE[p.model as 'haiku' | 'sonnet'].in + out * PRICE[p.model as 'haiku' | 'sonnet'].out) / 1e6; return { ...p, tok: Math.round(tok), c }; });
    // `planned` holds one entry per step (first run only); cold+warm doubles the steps marked coldWarm
    const dbl = new Set(STEPS.filter((s) => s.coldWarm).map((s) => `${s.scenario}|${s.step}`));
    for (const r of rowsOut) { const n = r.calls * (dbl.has(`${r.scenario}|${r.step}`) ? 2 : 1); usd += r.c * n; }
    const liveCalls = rowsOut.reduce((n, r) => n + r.calls * (dbl.has(`${r.scenario}|${r.step}`) ? 2 : 1), 0);
    const byTask = new Map<string, { n: number; usd: number }>();
    for (const r of rowsOut) { const n = r.calls * (dbl.has(`${r.scenario}|${r.step}`) ? 2 : 1); const b = byTask.get(r.task) ?? { n: 0, usd: 0 }; b.n += n; b.usd += r.c * n; byTask.set(r.task, b); }
    console.log(`mail loaded: ${MAILS.length} items (${[...new Set(MAILS.map((m) => m.group))].length} groups)`);
    console.log(`planned live calls: ${liveCalls} (text steps ${calls}, plus the vision steps counted from what was prepared), expected cost about USD ${usd.toFixed(3)} (4 characters a token, output guessed 150 Haiku / 400 Sonnet; images 2,300 tokens a page)`);
    for (const [t, b] of byTask) console.log(`  ${t}: ${b.n} calls, about USD ${b.usd.toFixed(4)}`);
    console.log(`vision steps: ${vp.map((v) => v.label).join(' | ')}`);
    return;
  }
  fs.appendFileSync(USAGE, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  const usd = rows.reduce((s, r) => s + (r.cost ?? 0), 0);
  console.log(`done: ${stats.answered} answered, ${stats.refused} refused/failed; ${rows.length} usage rows appended to fixtures/unit-economics/usage.jsonl; USD ${usd.toFixed(4)}`);
  if (stats.stopped) { console.error(`PROVIDER REFUSED (${stats.stopped}): stopped`); process.exitCode = 5; }
  if (stats.capHit) { console.error('CAP REACHED: stopped early'); process.exitCode = 3; }
  await closeLocalReaders();
  void sleep; void word; void renderPdfPage;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
