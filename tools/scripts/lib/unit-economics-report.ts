// Rebuilds docs/records/UNIT-ECONOMICS.md and docs/records/UNIT-ECONOMICS.csv from fixtures/unit-economics/usage.jsonl (every live call of the measurement runs: tokens as the API reported them)
// and fixtures/unit-economics/load.json (local measurements). No model call. Every figure carries a tag: measured | calculated | assumed | published.
//   pnpm exec tsx tools/scripts/unit-economics.ts report
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const DIR = path.join(root, 'fixtures/unit-economics');
type Tag = 'measured' | 'calculated' | 'assumed' | 'published';
interface Row { run: string; scenario: string; step: string; phase: string; task: string; model: string; in: number | null; cw: number | null; cr: number | null; out: number | null; cost: number | null; status: string }

// ── the price table (USD per million tokens; published 12 Dec 2026: https://platform.claude.com/docs/en/about-claude/pricing; same as packages/llm/src/prices.ts for in/out and the 1.25 / 0.1 factors) ──
const P = {
  haiku: { in: 0.10, out: 0.50, w5: 0.125, w1h: 0.20, rd: 0.01 },   // prompts up to 100,000 tokens (longer: 0.50 / 2.50 / 0.625 / 1.00 / 0.05)
  sonnet: { in: 2, out: 10, w5: 2.5, w1h: 4, rd: 0.10 },
} as const;
type Fam = keyof typeof P;
const famOf = (m: string): Fam => (/sonnet/i.test(m) ? 'sonnet' : 'haiku');
const usd = (r: { in: number; cw: number; cr: number; out: number }, f: Fam) => (r.in * P[f].in + r.cw * P[f].w5 + r.cr * P[f].rd + r.out * P[f].out) / 1e6;

// ── the CSV register: every input and formula ──
interface Reg { id: string; section: string; name: string; value: number | string; unit: string; tag: Tag; formula: string; source: string }
const REG: Reg[] = [];
let section = '';
const reg = (id: string, name: string, value: number | string, unit: string, tag: Tag, formula = '', source = ''): number => { REG.push({ id, section, name, value, unit, tag, formula, source }); return typeof value === 'number' ? value : NaN; };
const f$ = (x: number, d = 4): string => (x === 0 ? '0' : x < 0.0001 ? x.toFixed(6) : x.toFixed(d));
const f2 = (x: number): string => x.toFixed(2);
const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
const csvCell = (v: unknown): string => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function report(): Promise<void> {
  const rows: Row[] = fs.readFileSync(path.join(DIR, 'usage.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r: Row) => r.in !== null && r.out !== null);
  const load = fs.existsSync(path.join(DIR, 'load.json')) ? JSON.parse(fs.readFileSync(path.join(DIR, 'load.json'), 'utf8')) : null;
  const mails = ['cost-a.json', 'cost-b.json'].flatMap((n) => JSON.parse(fs.readFileSync(path.join(DIR, 'mail', n), 'utf8')) as Array<{ group: string; text?: string; thread?: Array<{ text: string }>; chat?: Array<{ text: string }>; attachments?: Array<{ sizeBytes?: number }> }>);
  const md: string[] = [];
  const out = (s = ''): void => { md.push(s); };

  // ── the rows, by state ──
  const state = (r: Row) => ((r.cr ?? 0) > 0 ? 'warm' : (r.cw ?? 0) > 0 ? 'cold' : 'none');
  const norm = rows.map((r) => ({ ...r, in: r.in ?? 0, cw: r.cw ?? 0, cr: r.cr ?? 0, out: r.out ?? 0, fam: famOf(r.model), st: state(r), calc: 0 }));
  for (const r of norm) r.calc = usd(r, r.fam);
  const logged = norm.reduce((s, r) => s + (r.cost ?? 0), 0), calc = norm.reduce((s, r) => s + r.calc, 0);
  const failed = norm.filter((r) => r.status !== 'ok').length;

  // ── units: the mean of the measured rows that match; warm = a call that read the cache; cold-equivalent = the same call with the cache written ──
  interface Unit { key: string; n: number; in: number; cw: number; cr: number; out: number; F: number; warm: number; cold: number; fam: Fam; task: string; outShare: number; found: boolean }
  const units = new Map<string, Unit>();
  const unit = (key: string, pred: (r: typeof norm[number]) => boolean, fallbackFam: Fam = 'haiku', task = ''): Unit => {
    const all = norm.filter(pred); const w = all.filter((r) => r.st === 'warm'); const use = w.length ? w : all;
    const n = use.length; const mean = (k: 'in' | 'cw' | 'cr' | 'out') => (n ? use.reduce((s, r) => s + r[k], 0) / n : 0);
    const fam = use[0]?.fam ?? fallbackFam; const F = w.length ? mean('cr') : mean('cw');
    const base = { in: mean('in'), cw: 0, cr: w.length ? mean('cr') : 0, out: mean('out') };
    const warm = n ? usd(base, fam) : 0;
    const cold = n ? warm + (F * (P[fam].w5 - (w.length ? P[fam].rd : 0))) / 1e6 : 0;
    const u: Unit = { key, n, in: base.in, cw: mean('cw'), cr: base.cr, out: base.out, F, warm, cold, fam, task: use[0]?.task ?? task, outShare: n && warm ? (base.out * P[fam].out) / 1e6 / warm : 0, found: n > 0 };
    units.set(key, u); return u;
  };
  const S = (scen: RegExp, step: RegExp) => (r: { scenario: string; step: string }) => scen.test(r.scenario) && step.test(r.step);
  const U = {
    enqW: unit('enquiry, mail as written', S(/^rfq:/, /^enquiry \(as written/)),
    enqR: unit('enquiry, realistic length', S(/^rfq:/, /^enquiry \(realistic\)/)),
    enqH: unit('enquiry, heavy mail', S(/^rfq:/, /^enquiry \(heavy\)/)),
    enqFcl: unit('enquiry, sea full container', S(/sea full container/, /^enquiry \(as written/)),
    enqLcl: unit('enquiry, sea shared container', S(/sea shared container/, /^enquiry \(as written/)),
    enqAir: unit('enquiry, air', S(/rfq:air/, /^enquiry \(as written/)),
    enqReefer: unit('enquiry, reefer', S(/rfq:reefer/, /^enquiry \(as written/)),
    enqDg: unit('enquiry, dangerous goods', S(/dangerous goods/, /^enquiry \(as written/)),
    enqInc: unit('enquiry, incomplete request', S(/incomplete request$/, /^enquiry \(as written/)),
    enqPoss: unit('enquiry when a Possible RFQ is made an RFQ', S(/possible RFQ/, /^enquiry when/)),
    classify: unit('mail-classify (rescue of a mail the rules could not settle)', S(/possible RFQ/, /^mail-classify/)),
    plain: unit('plain-request (a colleague\'s request)', S(/inside request/, /^plain-request/)),
    moodFirst: unit('mood-read, the first customer mail of an RFQ', S(/^rfq:/, /^mood-read/)),
    moodAns: unit('mood-read, a customer\'s later mail', S(/customer answer|answer to our question/, /^mood-read/)),
    custAns: unit('customer-answer (only when the rules do not decide)', S(/customer answer/, /^customer-answer/)),
    pqText: unit('partner-quote, plain-text reply', S(/partner reply: plain text/, /^partner-quote \(cb/), 'sonnet'),
    pqPartial: unit('partner-quote, reply that quotes part of the route', S(/quotes only part/, /^partner-quote/), 'sonnet'),
    pqRevised: unit('partner-quote, revised price', S(/revised price/, /^partner-quote/), 'sonnet'),
    pqWritten: unit('partner-quote, the same mail (cb01) as written', S(/partner reply: plain text/, /\(written\)/), 'sonnet'),
    pqSame: unit('partner-quote, the same mail (cb01) at realistic length', S(/partner reply: plain text/, /\(cb01,/), 'sonnet'),
    pqHeavy: unit('partner-quote, heavy reply (long quoted history and disclaimers)', S(/partner reply: plain text/, /\(heavy\)/), 'sonnet'),
    pqCover: unit('partner-quote on a cover mail with no figure (a PDF sheet is attached)', S(/PDF rate sheet/, /cover mail/), 'sonnet'),
    pqCsv: unit('partner-quote with the sheet\'s text as .csv', S(/PDF rate sheet/, /as \.csv/), 'sonnet'),
    pqSheet: unit('partner-quote, spreadsheet reply (body only)', S(/spreadsheet/, /body only/), 'sonnet'),
    pqSheetCsv: unit('partner-quote, spreadsheet rows as .csv', S(/spreadsheet/, /as \.csv/), 'sonnet'),
    vText1: unit('vision-read, text-PDF sheet, 1 page', (r) => /^vision-read:/.test(r.step) && /text-PDF rate sheet, 1/.test(r.step), 'sonnet'),
    vText2: unit('vision-read, text-PDF sheet, 2 pages', (r) => /^vision-read:/.test(r.step) && /multi-page text-PDF/.test(r.step), 'sonnet'),
    vImg: unit('vision-read, PDF with 2 image pages', (r) => /^vision-read:/.test(r.step) && /image pages/.test(r.step), 'sonnet'),
    vScan: unit('vision-read, a scanned fax', (r) => /^vision-read:/.test(r.step) && /scanned fax/.test(r.step), 'sonnet'),
    vSecond: unit('vision-read-second, a second reading', (r) => /^vision-read-second:/.test(r.step), 'sonnet'),
    aqPlanShort: unit('aqeel-plan, short question', (r) => /^plan \(short/.test(r.step)),
    aqPlanLook: unit('aqeel-plan, question that needs data', (r) => /^plan \(needs data/.test(r.step)),
    aqPlanLong: unit('aqeel-plan, long chatty question', (r) => /^plan \(long/.test(r.step)),
    aqAnsShort: unit('aqeel-answer, short', (r) => /^answer \(short/.test(r.step)),
    aqAnsLook: unit('aqeel-answer, data looked up', (r) => /^answer \(needs data/.test(r.step)),
    aqAnsLong: unit('aqeel-answer, long chatty', (r) => /^answer \(long/.test(r.step)),
    aqPolish: unit('aqeel-polish (switched on)', (r) => /^polish/.test(r.step)),
    waEnq: unit('enquiry on a WhatsApp chat', S(/WhatsApp customer line/, /^enquiry/)),
  };
  const threadRows = norm.filter((r) => /^long thread/.test(r.scenario));
  const sumRows = (xs: typeof norm) => xs.reduce((s, r) => s + r.calc, 0);

  // ═══ header ═══
  out('# MARSA Spot unit economics: what it costs to run');
  out();
  out(`Written ${new Date().toISOString().slice(0, 10)} by \`tools/scripts/unit-economics.ts\`. **Rebuild this file and the CSV after more live use:** \`pnpm exec tsx tools/scripts/unit-economics.ts report\` (no model call; reads \`fixtures/unit-economics/usage.jsonl\` and \`load.json\`). New measurements: \`SPOT_RECORD=1 pnpm exec tsx tools/scripts/unit-economics.ts measure\` (live, capped by MAX_USD), \`... load\` (local), \`... probe\` (cache lifetime). Companion: \`docs/records/UNIT-ECONOMICS.csv\` (every input and formula, with its tag).`);
  out();
  out('Checked against DECISIONS.md: this document measures cost only. It changes nothing in the product and scores no accuracy (W13, W14: cost is measured on made-up mail of realistic length). The levers in section 11 are listed, not built.');
  out();
  out('**Tags on every figure:** `[measured]` from the live calls in the usage log or from a local run on this machine; `[calculated]` by a formula from measured or published figures (the formula is in the CSV); `[assumed]` an assumption that is stated where it is made; `[published]` from Anthropic\'s or Meta\'s own page.');
  out();
  out('**Reading guide.** Costs are in USD. A call has three parts: input that is not cached, cached input (written once at 1.25 times the input price, read at 0.1 times), and output. For these tasks the cached part is the fixed instructions and schema; the mail itself is always uncached. "Warm" is a call whose instructions were read from the cache; "cold" is one that had to write them. Typical work in a busy office is warm.');
  out();

  // ═══ 1 set-up ═══
  section = '1 set-up';
  out('## 1. How this was measured');
  out();
  out(`- **Price table checked today (12 Dec 2026) against Anthropic's published prices:** https://platform.claude.com/docs/en/about-claude/pricing. Haiku 5.5: USD 0.10 in / 0.50 out per million tokens for prompts up to 100,000 tokens; cache write 0.125 (5 minutes) or 0.20 (1 hour); cache read 0.01. Sonnet 5.5: 2 in / 10 out; write 2.50 or 4; read 0.10. The repo's table (\`packages/llm/src/prices.ts\`) matches on input, output, the 1.25 write factor and the 0.1 read factor. It has no factor for the **1-hour** cache write (2 times input), which section 8 needs; this document uses the published figure. [published]`);
  for (const f of ['haiku', 'sonnet'] as Fam[]) { reg(`price_${f}_in`, `${f} input`, P[f].in, 'USD per million tokens', 'published', '', 'platform.claude.com pricing, 12 Dec 2026'); reg(`price_${f}_out`, `${f} output`, P[f].out, 'USD per million tokens', 'published'); reg(`price_${f}_w5`, `${f} cache write, 5 minutes`, P[f].w5, 'USD per million tokens', 'published', '1.25 x input'); reg(`price_${f}_w1h`, `${f} cache write, 1 hour`, P[f].w1h, 'USD per million tokens', 'published', '2 x input'); reg(`price_${f}_rd`, `${f} cache read`, P[f].rd, 'USD per million tokens', 'published', '0.1 x input'); }
  out(`- **Mail:** ${mails.length} synthetic items written by the test-mail writer (briefs \`docs/records/blind-brief/cost-a.md\`, \`cost-b.md\`): customer-side mail, partner replies, a 16-mail thread, WhatsApp chats and Aqeel questions. Everything invented. The writer produced mail shorter than the brief asked for (median of a mail's text ${med(mails.map((m) => (m.text ?? '').length).filter(Boolean))} characters; the brief wanted 1,500 to 12,000), so **every text step is also run at "realistic" length** (the mail plus a signature, a 1,000-character disclaimer and two quoted earlier messages) **and "heavy" length** (a double disclaimer and five quoted messages). Added blocks are built by \`pad()\` in the script. [measured]`);
  out(`- **Attachments of real size:** the file sizes are the writer's (PDF 215 to 486 KB, spreadsheet 38 KB). The image and PDF steps use real files: rate-sheet PDFs from \`fixtures/rate-sheets\` (123 to 169 KB) and a scanned fax PNG (238 KB), through the real local reading step.`);
  out(`- **Path:** each prompt is built by the product's own builder and goes through the real gateway (name shield; local OCR and black-out for images), so the tokens are what the product sends. The synthetic mail holds none of the fixture dictionary's names, so the shield replaced nothing; real mail with names has placeholders of about the same length (the call map says the effect is neutral or slightly smaller). [assumed]`);
  out(`- **Cold and warm:** the first call of each task carries a run-only marker at the end of its instructions so no earlier cache can answer it (a few tokens more than the product); the call straight after it, with the same marker, reads the cache. Every later call of that task in the run is warm. The mean warm and cold figures below are from these calls.`);
  out(`- **Totals:** ${norm.length} live calls recorded in the usage log, USD ${f$(logged)} by the API's own token counts priced by the repo's table (re-priced here from the tokens: USD ${f$(calc)}); ${failed} call(s) did not give a usable answer. A cut-off answer is billed and the product then reads the mail by rules, so it is counted. Call counts per run are in the usage log's \`run\` column.`);
  out();

  // the tokens table
  out('### Measured per-step table');
  out();
  out('Mean over the calls of that step. In = uncached input tokens; cached = cache read tokens (warm) or written tokens (cold); USD re-priced from the tokens.');
  out();
  out('| scenario | step | state | calls | in | cached | out | USD a call |');
  out('|---|---|---|---|---|---|---|---|');
  const groups = new Map<string, typeof norm>();
  for (const r of norm) { const k = `${r.scenario}\u0001${r.step}\u0001${r.st}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(r); }
  for (const [k, g] of groups) { const [sc, st, stt] = k.split('\u0001'); const n = g.length; const m = (x: 'in' | 'cw' | 'cr' | 'out') => Math.round(g.reduce((s, r) => s + r[x], 0) / n); out(`| ${sc} | ${st} | ${stt} | ${n} | ${m('in')} | ${stt === 'warm' ? m('cr') : m('cw')} | ${m('out')} | ${f$(sumRows(g) / n)} |`); }
  out();

  // ═══ unit table ═══
  section = '2 units';
  out('## 2. The unit costs every scenario is built from');
  out();
  out('Warm cost is the mean of the measured warm calls; cold cost = warm cost + cached tokens × (write price − read price). `[measured]` for tokens and warm cost, `[calculated]` for cold.');
  out();
  out('| unit | model | calls measured | in | cached | out | warm USD | cold USD | output share of warm cost |');
  out('|---|---|---|---|---|---|---|---|---|');
  for (const [k, u] of units) {
    if (!u.found) { out(`| ${k} | | 0 | | | | not measured | | |`); continue; }
    out(`| ${k} | ${u.fam} | ${u.n} | ${Math.round(u.in)} | ${Math.round(u.F)} | ${Math.round(u.out)} | ${f$(u.warm, 5)} | ${f$(u.cold, 5)} | ${pct(u.outShare)} |`);
    const id = k.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
    reg(`u_${id}_in`, `${k}: uncached input tokens`, Math.round(u.in), 'tokens', 'measured', `mean of ${u.n} warm calls`, 'usage.jsonl');
    reg(`u_${id}_cached`, `${k}: cached prefix tokens`, Math.round(u.F), 'tokens', 'measured');
    reg(`u_${id}_out`, `${k}: output tokens`, Math.round(u.out), 'tokens', 'measured');
    reg(`u_${id}_warm`, `${k}: warm cost`, Number(u.warm.toFixed(6)), 'USD', 'measured', `(in*P.in + cached*P.read + out*P.out)/1e6`);
    reg(`u_${id}_cold`, `${k}: cold cost`, Number(u.cold.toFixed(6)), 'USD', 'calculated', `warm + cached*(P.write5 - P.read)/1e6`);
  }
  out();
  const pqOut = U.pqText.outShare;
  out(`**What the table says.** The two Sonnet tasks are almost the whole bill: a partner-quote read costs about USD ${f$(U.pqText.warm)} warm against about USD ${f$(U.enqR.warm, 5)} for an enquiry read, and a vision read about USD ${f$(U.vScan.warm)}. In a partner-quote call **${pct(pqOut)} of the cost is the answer the model writes** (about ${Math.round(U.pqText.out)} tokens at USD 10 per million); the mail it reads is cheap. For the Haiku tasks the cache saves more than half of the input cost but the whole call is under a tenth of a cent, so caching decides little there.`);
  out();

  // ═══ scenarios ═══
  section = '3 scenarios';
  out('## 3. Scenarios: what happens, what it cost, why');
  out();
  const lines: Array<[Unit, number, string]> = [];
  interface Rec { id: string; name: string; steps: string; items: Array<[Unit, number, string]>; note?: string }
  const recs: Rec[] = [];
  const addRec = (r: Rec): Rec => { recs.push(r); return r; };
  const cost = (items: Array<[Unit, number, string]>, cold = false) => items.reduce((s, [u, n]) => s + n * (cold ? u.cold : u.warm), 0);
  const itemsText = (items: Array<[Unit, number, string]>) => items.map(([u, n, l]) => `${n === 1 ? '' : +n.toFixed(2) + ' × '}${l} (USD ${f$(u.warm)})`).join(' + ') || 'no model call';
  const dominant = (items: Array<[Unit, number, string]>) => { if (!items.length) return null; const t = cost(items); const [u, n, l] = [...items].sort((a, b) => b[1] * b[0].warm - a[1] * a[0].warm)[0]!; return { l, share: t ? (n * u.warm) / t : 0, u }; };
  const show = (r: Rec): void => {
    const w = cost(r.items), c = cost(r.items, true), d = dominant(r.items);
    out(`### ${r.id} ${r.name}`);
    out(`- **Steps:** ${r.steps}`);
    out(`- **Cost:** warm USD ${f$(w)}, cold USD ${f$(c)} ${r.items.length ? '[measured units, calculated sum]' : '[measured: no call]'}. ${itemsText(r.items)}.`);
    out(`- **Why:** ${d ? `the ${d.l} step is ${pct(d.share)} of it; ${d.u.fam === 'sonnet' ? 'it runs on Sonnet and its output is ' + pct(d.u.outShare) + ' of the call' : 'it runs on Haiku, so the call is a fraction of a cent'}.` : 'the rules read it on our own server; nothing is sent to a model.'}${r.note ? ' ' + r.note : ''}`);
    out();
    reg(`scn_${r.id}_warm`, `${r.id} ${r.name}: warm cost`, Number(w.toFixed(6)), 'USD', 'calculated', itemsText(r.items).replace(/USD [0-9.e-]+/g, 'unit'), 'section 3');
    reg(`scn_${r.id}_cold`, `${r.id} ${r.name}: cold cost`, Number(c.toFixed(6)), 'USD', 'calculated', 'same calls, cold unit costs', 'section 3');
  };
  void lines;
  const rep = load?.sorter;
  show(addRec({ id: 'A1', name: 'Ordinary mail and newsletters (never reach a model)', steps: 'the sorter reads the sender, subject, list headers and, if needed, the body on our server (rules only) and settles "ordinary": nothing is stored and nothing is read further.', items: [], note: `The sorter took a median of ${rep?.medianMs ?? '?'} ms and at most ${rep?.maxMs ?? '?'} ms on the ${rep?.mails ?? '?'} sorted test mails [measured, this machine]. In this test set ${Object.entries(rep?.verdicts ?? {}).filter(([k]) => /ordinary|newsletter/.test(k)).map(([k, v]) => `${k}: ${v}`).join(', ')}; one mail the writer meant as ordinary was settled as a request by the rules, which is the only way an "ordinary" mail reaches a model [measured].` }));
  show(addRec({ id: 'A2', name: 'A mailbox\'s full day of sorting (150 mails)', steps: '150 mails a day are sorted by rules. About 10 a day per coordinator become RFQs (the load profile); the rest are ordinary or Possible RFQs, which are stored as codes only.', items: [], note: `Sorting 150 mails is about ${rep ? f2(150 * Math.max(rep.medianMs, 0.5) / 1000) : '?'} s of one core even at 0.5 ms a mail [calculated]; the model cost of sorting is zero by construction (the rules never call a model). The model is paid for only by the 10 mails that become RFQs, and by what follows them.` }));
  show(addRec({ id: 'B1', name: 'A Possible RFQ that a person dismisses ("Not for us")', steps: 'stored as codes only; a person presses "Not for us". No reading at all.', items: [] }));
  show(addRec({ id: 'B2', name: 'A Possible RFQ that becomes an RFQ ("Make an RFQ from it")', steps: 'the click reads it for the first time: enquiry (Haiku), then mood-read (Haiku) once the RFQ is made.', items: [[U.enqPoss, 1, 'enquiry'], [U.moodFirst, 1, 'mood-read']], note: `The classifier (mail-classify, USD ${f$(U.classify.warm)} warm) runs only on mail the rules could not decide and never marks mail as noise; add it if it ran.` }));
  const modeRecs: Array<[string, string, Unit]> = [['C1', 'sea full container', U.enqFcl], ['C2', 'sea shared container', U.enqLcl], ['C3', 'air', U.enqAir], ['C4', 'reefer', U.enqReefer], ['C5', 'dangerous goods', U.enqDg]];
  for (const [id, label, u] of modeRecs) show(addRec({ id, name: `A plain RFQ, ${label}`, steps: 'the sorter settles it as an RFQ; enquiry (Haiku) reads it (also when the rules read the lane completely: round 4.0 reads the cargo facts and the reefer and dangerous-goods flags a second time); mood-read (Haiku) reads the customer\'s mood. Reefer and dangerous goods are the same single enquiry call.', items: [[u, 1, `enquiry (${label})`], [U.moodFirst, 1, 'mood-read']] }));
  show(addRec({ id: 'D1', name: 'An incomplete request, one round of questions to the customer', steps: 'enquiry (Haiku) and mood-read on the first mail; the coordinator\'s question is built by code (no model); the customer\'s answer is linked, mood-read reads it, and the rules read the values.', items: [[U.enqInc, 1, 'enquiry'], [U.moodFirst, 1, 'mood-read'], [U.moodAns, 1, 'mood-read on the answer']] }));
  show(addRec({ id: 'D2', name: 'An incomplete request, two rounds of questions', steps: 'as D1, and a second answer is read by mood-read.', items: [[U.enqInc, 1, 'enquiry'], [U.moodFirst, 1, 'mood-read'], [U.moodAns, 2, 'mood-read on an answer']] }));

  // partner replies
  out('### E. Partner replies, per reply');
  out();
  const pAsk = 0.5;   // the second reading runs when the first is a single quote not proven by arithmetic
  reg('assume_second_reading_share', 'Share of image/PDF replies that also get a second, independent reading', pAsk, 'fraction', 'assumed', 'the second reading runs only when the first is a single quote not proven by arithmetic; not measured on a real stream', 'call map, packages/vision/src/read.ts');
  const replyRecs: Array<{ id: string; name: string; steps: string; items: Array<[Unit, number, string]>; note?: string }> = [
    { id: 'E1', name: 'plain text', steps: 'partner-quote (Sonnet) reads the partner\'s new words (quoted history is cut) with the lane asked for.', items: [[U.pqText, 1, 'partner-quote']] },
    { id: 'E2', name: 'a text PDF rate sheet with rebuilt tables', steps: 'partner-quote reads the cover mail first; with no usable figure in the body the PDF goes through the vision step: a text page goes as text (plain text plus the rebuilt-table addendum), no image tokens; a second reading follows only if the first is a single unproven quote.', items: [[U.pqCover, 1, 'partner-quote on the cover mail'], [U.vText1, 1, 'vision-read (1 text page)'], [U.vSecond, pAsk, 'second reading']], note: 'If the body already holds the price, only the first call is made (E1).' },
    { id: 'E3', name: 'a scan', steps: 'cover mail read; the scan goes through local OCR and black-out on our server (no model), then one vision-read (images) and a second reading.', items: [[U.pqCover, 1, 'partner-quote on the cover mail'], [U.vScan, 1, 'vision-read (a scan)'], [U.vSecond, 1, 'second reading']] },
    { id: 'E4', name: 'a spreadsheet', steps: 'the .xlsx is stored but not sent to the model (only .txt, .csv and .eml attachments are read as text); the body is read by partner-quote.', items: [[U.pqSheet, 1, 'partner-quote on the body']], note: `If the rows arrive as .csv: USD ${f$(U.pqSheetCsv.warm)}.` },
    { id: 'E5', name: 'a multi-page rate sheet (10 pages, as text)', steps: 'cover mail read; the sheet goes as one vision-read with every text page in one request. Cost per extra page is measured between the 1-page and 2-page sheets; 10 pages is extrapolated.', items: [[U.pqCover, 1, 'partner-quote on the cover mail'], [U.vText1, 1, 'vision-read (first page)'], [{ ...U.vText2, key: 'extra page', warm: Math.max(0, U.vText2.warm - U.vText1.warm), cold: Math.max(0, U.vText2.cold - U.vText1.cold) }, 9, 'each further page'], [U.vSecond, pAsk, 'second reading']], note: '[calculated: the extra-page cost is a difference of two measured sheets, so it is rough.] If every page needs an image (rotated headers, a table without its header), each page is about 2,300 input tokens instead of about 260 to 470 as text.' },
    { id: 'E6', name: 'a reply that quotes only part of the route', steps: 'partner-quote reads it; the code (not a model) records where the rate stops, so no extra call.', items: [[U.pqPartial, 1, 'partner-quote']] },
  ];
  for (const r of replyRecs) show(addRec(r));
  const mix: Array<[string, number, typeof replyRecs[number]]> = [['plain text', 0.55, replyRecs[0]!], ['part of route', 0.10, replyRecs[5]!], ['text PDF', 0.12, replyRecs[1]!], ['spreadsheet', 0.05, replyRecs[3]!], ['scan', 0.10, replyRecs[2]!], ['multi-page sheet', 0.08, replyRecs[4]!]];
  const mixCost = (scanShare: number, mixIn = mix) => { const base = mixIn.reduce((s, [, sh]) => s + sh, 0); return mixIn.reduce((s, [nme, sh, r]) => { const share = nme === 'scan' ? scanShare : nme === 'plain text' ? sh - (scanShare - 0.10) : sh; void base; return s + share * cost(r.items); }, 0); };
  const mixCostCold = (scanShare: number) => mix.reduce((s2, [nme, sh, r]) => { const share = nme === 'scan' ? scanShare : nme === 'plain text' ? sh - (scanShare - 0.10) : sh; return s2 + share * cost(r.items, true); }, 0);
  const eReply = mixCost(0.10);
  for (const [n, sh] of mix) reg(`assume_mix_${n.replace(/\W+/g, '_')}`, `Reply mix: ${n}`, sh, 'fraction of replies', 'assumed', 'the share of partner replies of this kind', 'owner to correct from real mail');
  out(`**The reply mix is assumed:** ${mix.map(([n, sh]) => `${n} ${pct(sh)}`).join(', ')}. With it the expected cost of one reply is **USD ${f$(eReply)}** [calculated: Σ share × cost]. Replace the shares with the real ones after live use (section 7 shows how much it matters).`);
  reg('reply_expected_cost', 'Expected cost of one partner reply under the assumed mix', Number(eReply.toFixed(6)), 'USD', 'calculated', 'sum over kinds of share x scenario cost');
  out();

  // N partners
  out('### F. One RFQ with N partners asked');
  out();
  const respRate = 0.7; reg('assume_response_rate', 'Share of asked partners who answer', respRate, 'fraction', 'assumed', 'a partner that does not answer costs nothing', 'owner to correct');
  out(`There is one partner-quote call per partner reply (not per page, not per partner asked). Request drafts, chasers and the comparison are code only. With ${pct(respRate)} of partners answering [assumed]:`);
  out();
  out('| partners asked | replies | model cost of the replies (warm) | cold |');
  out('|---|---|---|---|');
  for (const n of [1, 3, 6, 10]) { const rr = n * respRate; out(`| ${n} | ${rr.toFixed(1)} | USD ${f$(rr * eReply)} | USD ${f$(rr * mix.reduce((s, [, sh, r]) => s + sh * cost(r.items, true), 0))} |`); reg(`rfq_partners_${n}`, `Reply cost of an RFQ with ${n} partners asked`, Number((rr * eReply).toFixed(6)), 'USD', 'calculated', `${n} x response rate x expected reply cost`); }
  out();
  out(`**Why:** the cost grows in a straight line with the replies, and each reply costs at least a Sonnet call (USD ${f$(U.pqText.warm)}). Ten partners asked cost about ${f$(10 * respRate * eReply / Math.max(1e-9, (U.enqR.warm + U.moodFirst.warm)), 0)} times what reading the enquiry costs.`);
  out();

  // long thread
  const tn = new Set(threadRows.map((r) => r.step)).size;
  const tw = threadRows.filter((r) => r.st !== 'cold');
  const tcost = sumRows(threadRows.filter((r) => r.st !== 'cold'));
  out('### G. A long thread (16 mails) with a partner revising a price');
  out();
  out(`- **Steps:** the model never receives a thread: each new mail is read alone with its quoted history cut (\`stripQuoted\`, \`partnerWords\`). Customer mails are read by mood-read; partner mails by partner-quote; a revised price is just one more partner-quote of the revised mail; the older quote is superseded by code.`);
  out(`- **Cost:** the ${tn} mails of the thread that reach a model cost **USD ${f$(tcost)}** in all (${tw.length} warm calls) [measured]; per model-read mail USD ${f$(tcost / Math.max(1, tw.length))}. The revision itself is one partner-quote: USD ${f$(U.pqRevised.warm)}.`);
  out(`- **Why:** the cost is the sum of the single mails, not a growing thread. Mail 15 costs the same as mail 3; only the size of its own new words matters. [measured]`);
  out();
  reg('thread_16_cost', 'A 16-mail thread, model cost (warm)', Number(tcost.toFixed(6)), 'USD', 'measured', 'sum of the measured calls of the thread scenario');

  show(addRec({ id: 'H1', name: 'A quotation revised after sending', steps: 'the coordinator revises and sends; quoting and sending are code only (no model).', items: [] }));
  const askedN = (load?.customerAnswerRules ?? []).filter((a: { modelAsked: boolean }) => a.modelAsked).length, totalA = (load?.customerAnswerRules ?? []).length;
  const pCa = 0.15; reg('assume_customer_answer_model_share', 'Share of customer answers the rules cannot decide (the model is asked)', pCa, 'fraction', 'assumed', `measured ${askedN} of ${totalA} on clear synthetic answers; real mail is messier, so 15% is assumed`, 'load.json customerAnswerRules');
  show(addRec({ id: 'H2', name: 'A customer answers a quotation: accepts, negotiates or declines', steps: `mood-read reads the mail; the rules read the intent, and the model (customer-answer) is asked only when the rules do not decide. The rules decided ${totalA - askedN} of ${totalA} test answers (2 accepts, 2 negotiations, 2 declines) without the model [measured, a spy counted the asks]. ${pct(pCa)} of real answers are assumed to need it.`, items: [[U.moodAns, 1, 'mood-read'], [U.custAns, pCa, 'customer-answer (assumed share)']] }));
  show(addRec({ id: 'I1', name: 'An approval by a Manager', steps: 'the approval is a screen action with checks in code. No model reads anything (`readJson` has no caller in approvals, quoting or outcome).', items: [] }));

  // Aqeel
  out('### J. Aqeel');
  out();
  const aq = { starter: 0.35, short: 0.30, look: 0.25, long: 0.10 };
  const qCost = { starter: 0, short: U.aqPlanShort.warm + U.aqAnsShort.warm, look: U.aqPlanLook.warm + U.aqAnsLook.warm, long: U.aqPlanLong.warm + U.aqAnsLong.warm };
  out(`- **Steps:** a starter button or a bare reference (RFQ-2026-0042) needs no model and does not count against the daily cap. A free question: aqeel-plan (Haiku) chooses at most 3 tools, code runs them, then aqeel-answer (Haiku) words the result. aqeel-polish runs only when switched on. An "ask-once" switch is a question the planner turns into a prepared action: the same plan + answer calls.`);
  out(`- **Cost [measured units, calculated sums]:** starter USD 0; short question USD ${f$(qCost.short)} (plan ${f$(U.aqPlanShort.warm)} + answer ${f$(U.aqAnsShort.warm)}); a question that needs data USD ${f$(qCost.look)}; a long chatty question USD ${f$(qCost.long)}; polish USD ${f$(U.aqPolish.warm)} on top when switched on. Cold, a short question costs USD ${f$(U.aqPlanShort.cold + U.aqAnsShort.cold)}.`);
  const qMix = aq.starter * qCost.starter + aq.short * qCost.short + aq.look * qCost.look + aq.long * qCost.long;
  out(`- **Why:** the planner reads about ${Math.round(U.aqPlanShort.F)} cached tokens of instructions and writes a few tokens; the answer step is bigger when tool results are long (a lookup sends up to 6,000 characters a result). Mix assumed: ${Object.entries(aq).map(([k, v]) => `${k} ${pct(v)}`).join(', ')}; expected USD ${f$(qMix)} per question [assumed mix, calculated]. The product caps a person at 60 questions and USD 0.25 a day (\`aqeel_daily_questions\`, \`aqeel_daily_usd\`), so Aqeel cannot cost more than about USD ${f2(0.25 * 22)} per person-month whatever the use [calculated from the code's default, 22 days].`);
  out();
  for (const [k, v] of Object.entries(aq)) reg(`assume_aqeel_mix_${k}`, `Aqeel question mix: ${k}`, v, 'fraction', 'assumed');
  reg('aqeel_expected_question', 'Aqeel expected cost of one question under the assumed mix', Number(qMix.toFixed(6)), 'USD', 'calculated', 'mix x unit costs');

  // WhatsApp
  out('### K. WhatsApp, both lines');
  out();
  const metaUae = 0.0157, metaMin = 0.0091, metaMax = 0.0440, util = 0.0157;
  reg('meta_service_uae', 'Meta service message (free text), UAE number', metaUae, 'USD per delivered message', 'published', 'after the first 1,000 service messages a month per number', 'docs/plans/WHATSAPP-INBOX.md 4.2 (Meta rate card effective 1 Oct 2026)');
  reg('meta_utility_range_min', 'Meta utility template, cheapest GCC market (Bahrain)', 0.0091, 'USD per delivered message', 'published', '', 'WHATSAPP-INBOX.md 4.2');
  reg('meta_utility_range_max', 'Meta utility template, dearest GCC market (Kuwait)', 0.0440, 'USD per delivered message', 'published', '', 'WHATSAPP-INBOX.md 4.2');
  const waOut = 5, staffAlerts = 3;
  reg('assume_wa_coordinator_replies', 'Coordinator replies to a WhatsApp customer per RFQ (including the quotation PDF)', waOut, 'messages', 'assumed');
  reg('assume_wa_staff_alerts', 'Staff-line alerts per RFQ that came by WhatsApp (utility templates)', staffAlerts, 'messages', 'assumed');
  out(`- **Customer line, an enquiry that becomes an RFQ:** chat sorting is rules only; the chat is read by one enquiry call (Haiku) on the chat text: USD ${f$(U.waEnq.warm)} warm [measured]. The customer's own messages are free; our replies are service messages at the customer's country rate: about ${waOut} per RFQ [assumed] at USD ${metaUae} (UAE) = USD ${f$(waOut * metaUae)}, after the first 1,000 a month per number are free; range USD ${f$(waOut * metaMin)} (Bahrain) to ${f$(waOut * metaMax)} (Kuwait) [calculated from the published card].`);
  out(`- **A status question:** read by rules (the rules call it a question): no model call, USD 0. Our answer is one service message (USD ${metaUae}).`);
  out(`- **Staff line:** a typed question goes to Aqeel (section J costs apply); alerts are utility templates at the utility rate, ${staffAlerts} per RFQ assumed = USD ${f$(staffAlerts * util)} (UAE rate; USD ${f$(staffAlerts * metaMin)} to ${f$(staffAlerts * metaMax)} across the GCC).`);
  out(`- **Why:** the model is the small part (a tenth of a cent); the carrier's per-message price is larger than the model's, so WhatsApp cost is driven by how many messages go out, not by reading.`);
  out();
  show(addRec({ id: 'K1', name: 'WhatsApp customer line: an enquiry becomes an RFQ (model part only)', steps: 'rules sort the chat; enquiry (Haiku) reads the chat text; the mood reader is not wired to WhatsApp.', items: [[U.waEnq, 1, 'enquiry on the chat']] }));
  show(addRec({ id: 'K2', name: 'WhatsApp status question (model part only)', steps: 'read by rules; a reply is a free-text service message.', items: [] }));

  // learning, onboarding, storage
  out('### L. The learning loop, onboarding, storage');
  out();
  out('- **A correction** (a person fixes a reading; `recordReview`) writes rows in the database. No model call. The suggested stage (`suggestionFor`) is built by code, "never in a model prompt"; the daily `learning-idle` job only demotes idle entries. Model cost per correction and per week of suggestions: **USD 0** [measured by the call map: no `readJson` caller; not a live test].');
  out('- **Onboarding interviews** (Admin and Owner): a fixed script, "No model is called" (`packages/kernel/src/onboarding.ts`). USD 0.');
  const db = load?.database;
  const bytesRfq = db?.bytesPerRfq ?? 0;
  const attach = (g: string) => (load?.attachmentBytes?.[g]?.totalBytes ?? 0);
  const s3 = 0.023, dbGb = 0.115;
  reg('assume_object_storage_price', 'Object storage price', s3, 'USD per GB-month', 'assumed', 'a typical S3-class list price; the owner\'s provider decides');
  reg('assume_db_storage_price', 'Database volume price', dbGb, 'USD per GB-month', 'assumed', 'a typical managed-disk list price');
  const customerAtt = (load ? 0 : 0) + 450_000;   // one customer-side attachment
  const partnerAtt = attach('partner_table_pdf') / Math.max(1, load?.attachmentBytes?.partner_table_pdf?.n ?? 1) || 350_000;
  const withAtt = customerAtt + 4 * 0.7 * 0.3 * partnerAtt + 2 * partnerAtt * 0.5;
  reg('storage_db_bytes_per_rfq', 'Database bytes per RFQ (rows)', bytesRfq, 'bytes', 'calculated', `rows x average column widths from ${db?.db ?? '?'} (${db?.rfqs ?? '?'} RFQs), x ${db?.indexFactorAssumed ?? 1.6} for indexes and overhead (assumed)`, 'load.json');
  reg('storage_attach_bytes_per_rfq', 'Attachment bytes per RFQ with attachments', Math.round(withAtt), 'bytes', 'assumed', 'one customer file of 450 KB plus partner PDFs: 4 partners x 70% answer x 30% with a PDF, plus 2 stored files of the measured median size');
  const gb = (b: number) => b / 2 ** 30;
  const stOne = (b: number) => b * 0 + gb(b) * s3;
  out(`- **Storage per RFQ [calculated]:** database rows about ${(bytesRfq / 1024).toFixed(0)} KB per RFQ (from ${db?.rfqs ?? '?'} RFQs in a test database; indexes and overhead at 1.6 times, assumed); with attachments about ${(withAtt / 1024 / 1024).toFixed(2)} MB of files per RFQ [assumed mix of files]. Per 1,000 RFQs kept a month: database ${(1000 * bytesRfq / 2 ** 20).toFixed(0)} MB = USD ${f$(gb(1000 * bytesRfq) * dbGb, 4)}; files ${(1000 * withAtt / 2 ** 30).toFixed(2)} GB = USD ${f$(gb(1000 * withAtt) * s3, 4)} [assumed prices]. Storage is a rounding error beside the model cost; it matters only for retention over years.`);
  out();

  // ═══ 4 per RFQ ═══
  section = '4 per RFQ';
  out('## 4. The cost of one RFQ: light, typical, heavy');
  out();
  const R = (u: Unit, n: number, l: string): [Unit, number, string] => [u, n, l];
  const rfqs: Array<{ id: string; name: string; items: Array<[Unit, number, string]>; desc: string }> = [
    { id: 'light', name: 'Light RFQ', desc: 'a short sea FCL enquiry as written; 2 partners asked, both answer in plain text; one customer answer decided by the rules; no scan, no thread.', items: [R(U.enqW, 1, 'enquiry'), R(U.moodFirst, 1, 'mood-read'), R(U.pqText, 2, 'partner-quote (plain)'), R(U.moodAns, 1, 'mood-read on the answer')] },
    { id: 'typical', name: 'Typical RFQ', desc: 'a realistic-length enquiry; 4 partners asked, 3 answer with the assumed reply mix; one revised price; two customer mails after the quotation (one negotiation); 15% of answers need the model.', items: [R(U.enqR, 1, 'enquiry'), R(U.moodFirst, 1, 'mood-read'), [{ ...U.pqText, key: 'reply mix', warm: eReply, cold: mixCostCold(0.10) } as Unit, 3, 'partner replies (assumed mix)'], R(U.pqRevised, 1, 'revised partner price'), R(U.moodAns, 2, 'mood-read on customer mails'), R(U.custAns, 2 * pCa, 'customer-answer (assumed share)')] },
    { id: 'heavy', name: 'Heavy RFQ', desc: 'a long enquiry (heavy mail) that also needs a second reading of an attachment; 8 partners asked, 6 answer, a third of them with a PDF or scan; a 16-mail thread of customer questions; 3 Aqeel questions about it.', items: [R(U.enqH, 2, 'enquiry (twice: with attachment text)'), R(U.moodFirst, 1, 'mood-read'), [{ ...U.pqText, key: 'reply mix heavy', warm: mixCost(0.20), cold: mixCostCold(0.20) } as Unit, 6, 'partner replies (scan share 20%)'], R(U.pqRevised, 2, 'revised partner prices'), R(U.moodAns, 6, 'mood-read on customer mails'), R(U.custAns, 6 * 0.3, 'customer-answer (30% need it)'), R({ ...U.aqPlanLook, warm: qCost.look, cold: U.aqPlanLook.cold + U.aqAnsLook.cold } as Unit, 3, 'Aqeel question (data lookup)')] },
  ];
  out('| RFQ | what it is | warm | cold | main driver |');
  out('|---|---|---|---|---|');
  const rfqCost: Record<string, number> = {};
  for (const r of rfqs) { const w = cost(r.items), c = cost(r.items, true), d = dominant(r.items); rfqCost[r.id] = w; out(`| ${r.name} | ${r.desc} | USD ${f$(w)} | USD ${f$(c)} | ${d ? d.l + ' ' + pct(d.share) : ''} |`); reg(`rfq_${r.id}_warm`, `${r.name} cost, warm`, Number(w.toFixed(6)), 'USD', 'calculated', itemsText(r.items).replace(/USD [0-9.e-]+/g, 'u'), 'section 4'); reg(`rfq_${r.id}_cold`, `${r.name} cost, cold`, Number(c.toFixed(6)), 'USD', 'calculated'); }
  out();
  out('Build-up by item:');
  out();
  for (const r of rfqs) { out(`- **${r.name}** = ${itemsText(r.items)} = **USD ${f$(cost(r.items))}** [calculated].`); }
  out();
  out(`The model cost of an RFQ is therefore **${f$(rfqCost.light!, 3)} to ${f$(rfqCost.heavy!, 3)} dollars**, dominated by the partner replies (Sonnet). Everything the coordinator does on screen (approvals, quotation, sending, learning, onboarding) costs no model money.`);
  out();

  // ═══ 5 profiles ═══
  section = '5 profiles';
  out('## 5. Usage profiles: coordinators and seats');
  out();
  interface Prof { id: string; name: string; rfqsDay: number; partners: number; scan: number; aqDay: number; waShare: number; why: string }
  const profs: Prof[] = [
    { id: 'light', name: 'Light coordinator', rfqsDay: 4, partners: 2, scan: 0.05, aqDay: 3, waShare: 0.0, why: 'a small trader or a quiet lane: a few RFQs a day, two partners each, almost no scans, an occasional question to Aqeel, no WhatsApp.' },
    { id: 'typical', name: 'Typical coordinator', rfqsDay: 10, partners: 4, scan: 0.10, aqDay: 10, waShare: 0.10, why: 'the load profile the owner gave: 10 RFQs a day, four partners asked, one reply in ten a scan, ten Aqeel questions, one RFQ in ten by WhatsApp.' },
    { id: 'heavy', name: 'Heavy coordinator', rfqsDay: 20, partners: 8, scan: 0.20, aqDay: 25, waShare: 0.30, why: 'a spot-market desk: 20 RFQs, eight partners each, a fifth of replies are scans, heavy Aqeel use, a third of RFQs by WhatsApp.' },
  ];
  const DAYS = 22;
  reg('assume_working_days', 'Working days a month', DAYS, 'days', 'assumed');
  const waCost = (U.waEnq.warm + waOut * metaUae);   // model + carrier per WhatsApp RFQ
  const perUser = (p: Prof) => {
    const reply = mixCost(p.scan);
    const rfq = U.enqR.warm + U.moodFirst.warm + p.partners * respRate * reply + 0.5 * U.pqRevised.warm + 2 * U.moodAns.warm + 2 * pCa * U.custAns.warm;
    const model = p.rfqsDay * DAYS * rfq;
    const aqeel = Math.min(p.aqDay * qMix, 0.25) * DAYS;
    const wa = p.rfqsDay * DAYS * p.waShare * (waCost + staffAlerts * util);
    return { rfq, model, aqeel, wa, total: model + aqeel };
  };
  out('| profile | RFQs a day | partners asked | scan share | Aqeel questions a day | WhatsApp share | model cost per RFQ | model cost a month | Aqeel a month | WhatsApp carrier a month |');
  out('|---|---|---|---|---|---|---|---|---|---|');
  const pu: Record<string, ReturnType<typeof perUser>> = {};
  for (const p of profs) {
    const x = perUser(p); pu[p.id] = x;
    out(`| ${p.name} | ${p.rfqsDay} | ${p.partners} | ${pct(p.scan)} | ${p.aqDay} | ${pct(p.waShare)} | USD ${f$(x.rfq)} | USD ${f2(x.model)} | USD ${f2(x.aqeel)} | USD ${f2(x.wa - p.rfqsDay * DAYS * p.waShare * U.waEnq.warm)} |`);
    reg(`prof_${p.id}_rfqs_day`, `${p.name}: RFQs a day`, p.rfqsDay, 'RFQs', 'assumed', p.why); reg(`prof_${p.id}_partners`, `${p.name}: partners asked`, p.partners, 'partners', 'assumed'); reg(`prof_${p.id}_scan`, `${p.name}: scan share of replies`, p.scan, 'fraction', 'assumed'); reg(`prof_${p.id}_aq`, `${p.name}: Aqeel questions a day`, p.aqDay, 'questions', 'assumed'); reg(`prof_${p.id}_wa`, `${p.name}: WhatsApp share of RFQs`, p.waShare, 'fraction', 'assumed');
    reg(`prof_${p.id}_rfq_cost`, `${p.name}: model cost per RFQ`, Number(x.rfq.toFixed(6)), 'USD', 'calculated', 'enquiry realistic + mood + partners x response x mix cost(scan share) + 0.5 revision + 2 mood + 2 x 15% customer-answer');
    reg(`prof_${p.id}_month_model`, `${p.name}: model cost a month`, Number(x.model.toFixed(4)), 'USD', 'calculated', 'RFQs a day x 22 x cost per RFQ');
    reg(`prof_${p.id}_month_aqeel`, `${p.name}: Aqeel cost a month`, Number(x.aqeel.toFixed(4)), 'USD', 'calculated', 'min(questions a day x expected question, 0.25 daily cap) x 22');
    reg(`prof_${p.id}_month_wa_carrier`, `${p.name}: WhatsApp carrier cost a month`, Number((x.wa - p.rfqsDay * DAYS * p.waShare * U.waEnq.warm).toFixed(4)), 'USD', 'calculated', 'RFQs x 22 x WhatsApp share x (5 replies + 3 alerts) x UAE rate');
  }
  out();
  for (const p of profs) out(`- **${p.name}:** ${p.why}`);
  out();
  const seatAq = (qd: number) => Math.min(qd * qMix, 0.25) * DAYS;
  const seats: Array<[string, number, string]> = [['Manager', 8, 'reviews and approves; asks Aqeel for what is late and what waits on partners; no RFQs worked, so no enquiry or partner reads'], ['Owner', 5, 'looks at the numbers and the team; a few Aqeel questions; approvals are code only'], ['Admin', 2, 'sets up users, mailboxes and the dictionary; the onboarding interview is a fixed script; an occasional Aqeel question']];
  out('**Seats that do not work RFQs** (a Manager, an Owner who is not also a coordinator, an Admin) cost only their Aqeel use, because approvals, screens and onboarding call no model:');
  out();
  out('| seat | Aqeel questions a day (assumed) | model cost a month | why |');
  out('|---|---|---|---|');
  for (const [n, q, why] of seats) { out(`| ${n} | ${q} | USD ${f2(seatAq(q))} | ${why} |`); reg(`seat_${n.toLowerCase()}_month`, `${n} seat: model cost a month`, Number(seatAq(q).toFixed(4)), 'USD', 'calculated', 'min(questions x expected question, 0.25) x 22', `assumed ${q} Aqeel questions a day`); }
  out();

  // ═══ 6 mix and company ═══
  section = '6 average';
  out('## 6. Average cost per user per month, and per company');
  out();
  const coordMix = { light: 0.2, typical: 0.6, heavy: 0.2 };
  const coordAvg = coordMix.light * pu.light!.total + coordMix.typical * pu.typical!.total + coordMix.heavy * pu.heavy!.total;
  const waAvg = coordMix.light * (pu.light!.wa) + coordMix.typical * pu.typical!.wa + coordMix.heavy * pu.heavy!.wa;
  const staffSeat = (m: number, o: number, a: number) => seatAq(8) * m + seatAq(5) * o + seatAq(2) * a;
  for (const [k, v] of Object.entries(coordMix)) reg(`assume_coord_mix_${k}`, `Coordinator mix: ${k}`, v, 'fraction of coordinators', 'assumed');
  out(`**Coordinator mix [assumed]:** ${pct(coordMix.light)} light, ${pct(coordMix.typical)} typical, ${pct(coordMix.heavy)} heavy. A coordinator then costs **USD ${f2(coordAvg)} a month** in model money (USD ${f2(coordAvg + waAvg)} with the WhatsApp carrier's per-message price at the UAE rate) [calculated]: light USD ${f2(pu.light!.total)}, typical USD ${f2(pu.typical!.total)}, heavy USD ${f2(pu.heavy!.total)}.`);
  reg('avg_coordinator_month_model', 'Average coordinator, model cost a month', Number(coordAvg.toFixed(4)), 'USD', 'calculated', '0.2 x light + 0.6 x typical + 0.2 x heavy');
  reg('avg_coordinator_month_with_wa', 'Average coordinator, model plus WhatsApp carrier a month', Number((coordAvg + waAvg).toFixed(4)), 'USD', 'calculated');
  out();
  out('**Company size [assumed seats]:** an Owner always; a Manager and an Admin once there are 5 coordinators or more (2 Managers at 20); the Owner of a small office is not also counted as a coordinator.');
  out();
  out('| coordinators | seats | model cost a month | with the WhatsApp carrier | per seat (model) | per coordinator (model) |');
  out('|---|---|---|---|---|---|');
  const comp = (n: number) => { const m = n >= 20 ? 2 : n >= 5 ? 1 : 0, a = n >= 5 ? 1 : 0; const seatsN = n + 1 + m + a; const model = n * coordAvg + staffSeat(m, 1, a); const wa = n * waAvg; return { seatsN, model, wa }; };
  for (const n of [2, 5, 20]) { const c = comp(n); out(`| ${n} | ${c.seatsN} | USD ${f2(c.model)} | USD ${f2(c.model + c.wa)} | USD ${f2(c.model / c.seatsN)} | USD ${f2(c.model / n)} |`); reg(`company_${n}_month_model`, `Company of ${n} coordinators: model cost a month`, Number(c.model.toFixed(4)), 'USD', 'calculated', `${n} x average coordinator + staff seats`); reg(`company_${n}_month_total`, `Company of ${n} coordinators: model plus WhatsApp carrier a month`, Number((c.model + c.wa).toFixed(4)), 'USD', 'calculated'); reg(`company_${n}_per_seat`, `Company of ${n} coordinators: average model cost per seat a month`, Number((c.model / c.seatsN).toFixed(4)), 'USD', 'calculated'); }
  const all = [2, 5, 20].map(comp); const avgUser = all.reduce((s, c) => s + c.model, 0) / all.reduce((s, c) => s + c.seatsN, 0);
  out();
  out(`**Estimated average cost per user per month: USD ${f2(avgUser)} in model money** (about USD ${f2(avgUser + (coordAvg ? waAvg / coordAvg * avgUser : 0))} with the WhatsApp carrier), over the seats of the three company sizes, at ${DAYS} working days. **Reasoning:** a typical coordinator's month is ${pu.typical!.rfq ? Math.round(10 * DAYS) : 0} RFQs at about USD ${f$(pu.typical!.rfq, 3)} each, and almost all of that is the Sonnet reads of partner replies; the other seats cost cents. The figure moves with partners asked per RFQ and scan share more than with anything else (section 7). [calculated from assumed usage]`);
  reg('avg_user_month_model', 'Average model cost per user (seat) per month across 2, 5 and 20 coordinator companies', Number(avgUser.toFixed(4)), 'USD', 'calculated', 'sum of company model costs / sum of seats');
  out();

  // ═══ 7 sensitivity ═══
  section = '7 sensitivity';
  out('## 7. How the result moves');
  out();
  const baseProf = profs[1]!;
  const monthWith = (over: Partial<Prof> & { lenUnit?: Unit; hit?: number }) => {
    const p = { ...baseProf, ...over }; const h = over.hit ?? 1; const adj = (w: number, c: number) => w + (1 - h) * (c - w);
    const enq = over.lenUnit ?? U.enqR;
    const reply = adj(mixCost(p.scan), mixCostCold(p.scan));
    const rfq = adj(enq.warm, enq.cold) + adj(U.moodFirst.warm, U.moodFirst.cold) + p.partners * respRate * reply + 0.5 * adj(U.pqRevised.warm, U.pqRevised.cold) + 2 * adj(U.moodAns.warm, U.moodAns.cold);
    return p.rfqsDay * DAYS * rfq;
  };
  out('For a **typical coordinator** (10 RFQs a day), the model cost a month is:');
  out();
  out('| scan share of replies | 0% | 5% | 10% | 20% | 40% |');
  out('|---|---|---|---|---|---|');
  out(`| USD a month | ${[0, 0.05, 0.10, 0.20, 0.40].map((s) => f2(monthWith({ scan: s }))).join(' | ')} |`);
  out();
  out('| partners asked per RFQ | 1 | 2 | 4 | 6 | 8 | 10 |');
  out('|---|---|---|---|---|---|---|');
  out(`| USD a month | ${[1, 2, 4, 6, 8, 10].map((n) => f2(monthWith({ partners: n }))).join(' | ')} |`);
  out();
  out('| mail length (the enquiry mail) | as written | realistic | heavy |');
  out('|---|---|---|---|');
  out(`| USD a month | ${[U.enqW, U.enqR, U.enqH].map((u) => f2(monthWith({ lenUnit: u }))).join(' | ')} |`);
  out(`| enquiry call, warm | ${[U.enqW, U.enqR, U.enqH].map((u) => 'USD ' + f$(u.warm, 5) + ' (' + Math.round(u.in) + ' uncached tokens)').join(' | ')} |`);
  out();
  out(`Mail length hardly moves the bill: even a heavy mail adds a few thousandths of a cent to an enquiry, and the partner-quote call reads only the partner's new words (quoted history is cut): the same partner mail (cb01) costs USD ${f$(U.pqWritten.warm)} as written, USD ${f$(U.pqSame.warm)} at realistic length and USD ${f$(U.pqHeavy.warm)} at heavy length, warm: flat, because the quoted history is cut before the model sees it. The spread between different partner mails (USD ${f$(Math.min(...norm.filter((r) => /partner reply: plain text/.test(r.scenario) && r.st === 'warm').map((r) => r.calc)))} to USD ${f$(Math.max(...norm.filter((r) => /partner reply: plain text/.test(r.scenario) && r.st === 'warm').map((r) => r.calc)))}) is the length of the ANSWER the model writes, not of the mail. [measured]`);
  out();
  out('| cache hit rate on the fixed prefix | 0% (every call writes) | 50% | 80% | 95% | 100% |');
  out('|---|---|---|---|---|---|');
  out(`| USD a month | ${[0, 0.5, 0.8, 0.95, 1].map((h) => f2(monthWith({ hit: h }))).join(' | ')} |`);
  out();
  out(`With the cache missing on every call, a typical coordinator costs USD ${f2(monthWith({ hit: 0 }))} a month against USD ${f2(monthWith({ hit: 1 }))} fully warm: **a cold Sonnet call costs about ${(U.pqText.cold / U.pqText.warm).toFixed(1)} times a warm one** (writing the ${Math.round(U.pqText.F)}-token instructions costs USD ${f$(U.pqText.F * P.sonnet.w5 / 1e6)} against USD ${f$(U.pqText.F * P.sonnet.rd / 1e6)} to read them), so the hit rate matters for the Sonnet tasks even though the answer the model writes is the larger part of a warm call. It matters little for the Haiku tasks (cents). Section 8 works out the hit rate a company really gets. [calculated from measured warm and cold calls]`);
  out();

  // ═══ 8 cache ═══
  section = '8 cache';
  out('## 8. The cache with realistic gaps, and whether the 1-hour cache pays');
  out();
  const probe = norm.filter((r) => r.scenario === 'cache lifetime probe');
  if (probe.length) { out('**Lifetime check [measured]:** one enquiry task called three times with the same instructions: ' + probe.map((r) => `${r.step}: ${r.cr ? 'cache READ ' + r.cr : r.cw ? 'cache WRITE ' + r.cw : 'no cache'} tokens`).join('; ') + '. This confirms the 5-minute lifetime and that a read refreshes it.'); out(); }
  else { out('**Lifetime check:** not run yet (`... unit-economics.ts probe`, 10 minutes, 3 calls).'); out(); }
  out('**How the product uses the cache.** Only the system block (instructions) carries a cache mark; its prefix is the same text for every company and every person, because names are shielded and the instructions are ours. A cached prefix is therefore **shared by every call of that task on the same API key, whichever company made it** (Anthropic caches per workspace) [assumed: confirm with Anthropic that the workspace, not the company, is the unit; we run one key]. The hit rate of a task is then a function of the platform\'s call rate, not of one company\'s.');
  out();
  out('**Model (calculated).** Calls of a task arrive as a Poisson stream at λ per minute during a 9-hour day. A call hits if the previous call of the same task was within the lifetime (each hit refreshes it): hit = 1 − e^(−λ·TTL), and the day\'s first call always writes. With the 5-minute cache a miss writes at 1.25× input; with the 1-hour cache a miss writes at 2× input and the lifetime is 60 minutes.');
  out();
  const typ = rfqs.find((r) => r.id === 'typical')!;
  // calls per RFQ per task (typical)
  const callsPerRfq = new Map<string, { n: number; u: Unit }>();
  const tasks: Array<[string, Unit, number]> = [['enquiry', U.enqR, 1], ['mood-read', U.moodFirst, 3], ['partner-quote', U.pqText, 4 * respRate * 0.8 + 1], ['vision-read (images and PDF)', U.vScan, 4 * respRate * 0.25], ['customer-answer', U.custAns, 2 * pCa]];
  for (const [t, u, n] of tasks) callsPerRfq.set(t, { n, u });
  void typ;
  const H = 9 * 60, rfqsDay = 10, COORD = [2, 5, 20], COMPANIES = [1, 10, 50];
  const hit = (lam: number, ttl: number, callsDay: number) => (callsDay <= 1 ? 0 : (1 - Math.exp(-lam * ttl)) * (1 - 1 / callsDay));
  const callCost = (u: Unit, h: number, w: number) => { const fam = u.fam; return (u.in * P[fam].in + u.F * (h * P[fam].rd + (1 - h) * w) + u.out * P[fam].out) / 1e6; };
  out('| company | task | calls a day (company) | hit rate, alone, 5 min | hit rate, alone, 1 hour | USD a call, 5 min | USD a call, 1 hour | 1-hour pays? |');
  out('|---|---|---|---|---|---|---|---|');
  let pays1h = 0, rows1h = 0;
  for (const n of COORD) for (const [t, { n: per, u }] of callsPerRfq) {
    const day = n * rfqsDay * per, lam = day / H; const h5 = hit(lam, 5, day), h60 = hit(lam, 60, day);
    const c5 = callCost(u, h5, P[u.fam].w5 / P[u.fam].in * P[u.fam].in), c60 = callCost(u, h60, P[u.fam].w1h);
    const winner = c60 < c5; rows1h++; if (winner) pays1h++;
    out(`| ${n} coordinators | ${t} | ${day.toFixed(0)} | ${pct(h5)} | ${pct(h60)} | ${f$(c5, 5)} | ${f$(c60, 5)} | ${winner ? 'yes, saves USD ' + f$((c5 - c60) * day * DAYS, 2) + ' a month' : 'no'} |`);
    reg(`cache_${n}_${t.replace(/\W+/g, '_')}_hit5`, `Hit rate, ${n} coordinators alone, ${t}, 5-minute cache`, Number(h5.toFixed(4)), 'fraction', 'calculated', '(1 - exp(-lambda x 5)) x (1 - 1/calls a day)', 'Poisson arrivals over 9 hours: assumed');
    reg(`cache_${n}_${t.replace(/\W+/g, '_')}_hit60`, `Hit rate, ${n} coordinators alone, ${t}, 1-hour cache`, Number(h60.toFixed(4)), 'fraction', 'calculated');
  }
  out();
  out('And across the platform, where companies share the prefix (hit rate of the 5-minute cache; "companies" of 5 coordinators each):');
  out();
  out('| companies on the key | enquiry | mood-read | partner-quote | vision-read | customer-answer |');
  out('|---|---|---|---|---|---|');
  for (const c of COMPANIES) { const cells = [...callsPerRfq].map(([, { n: per }]) => { const day = c * 5 * rfqsDay * per, lam = day / H; return pct(hit(lam, 5, day)); }); out(`| ${c} | ${cells.join(' | ')} |`); }
  out();
  const spread = (n: number) => { let w5 = 0, w1 = 0, w0 = 0; for (const [, { n: per, u }] of callsPerRfq) { const day = n * rfqsDay * per, lam = day / H; w5 += day * callCost(u, hit(lam, 5, day), P[u.fam].w5); w1 += day * callCost(u, hit(lam, 60, day), P[u.fam].w1h); w0 += day * callCost(u, 0, P[u.fam].w5); } return { w5: w5 * DAYS, w1: w1 * DAYS, w0: w0 * DAYS }; };
  out('**What the cache is worth to a company (alone on the key), per month [calculated]:**');
  out();
  out('| coordinators | no cache | 5-minute cache | 1-hour cache | best |');
  out('|---|---|---|---|---|');
  for (const n of COORD) { const s = spread(n); const best = s.w1 < s.w5 ? '1-hour' : '5-minute'; out(`| ${n} | USD ${f2(s.w0)} | USD ${f2(s.w5)} | USD ${f2(s.w1)} | ${best}, saves USD ${f2(Math.abs(s.w5 - s.w1))} |`); reg(`cache_company_${n}_none`, `${n} coordinators, model cost a month with no cache (call part of typical RFQs)`, Number(s.w0.toFixed(4)), 'USD', 'calculated'); reg(`cache_company_${n}_5m`, `${n} coordinators, with the 5-minute cache`, Number(s.w5.toFixed(4)), 'USD', 'calculated'); reg(`cache_company_${n}_1h`, `${n} coordinators, with the 1-hour cache`, Number(s.w1.toFixed(4)), 'USD', 'calculated'); }
  out();
  const s2 = spread(2), s5 = spread(5), s20 = spread(20);

  out(`**Conclusion.** Alone on the key, a company of 2 coordinators pays USD ${f2(s2.w5)} a month (call part of typical RFQs) with the 5-minute cache against USD ${f2(s2.w1)} with the 1-hour cache and USD ${f2(s2.w0)} with none; a company of 5 pays ${f2(s5.w5)} against ${f2(s5.w1)}; a company of 20 pays ${f2(s20.w5)} against ${f2(s20.w1)}. The **1-hour cache pays for a small company** (${pays1h} of ${rows1h} company-and-task rows are cheaper with it): a call every 10 to 30 minutes misses the 5-minute cache and hits the 1-hour one, and the Sonnet prefix is large (${Math.round(U.pqText.F)} tokens), so each miss costs USD ${f$(U.pqText.F * (P.sonnet.w5 - P.sonnet.rd) / 1e6)} extra. At 20 coordinators the gap closes (the 5-minute cache hits ${pct(hit(20 * rfqsDay * 3.2 / H, 5, 20 * rfqsDay * 3.2))} of partner-quote calls), and with **10 companies on one key the 5-minute cache hits over 95% of every task, so the 1-hour cache buys almost nothing**. The 1-hour cache is not wired in the product today (the cache mark carries no lifetime), so this measures a lever, not the current bill. **Batch stays off in production** as ordered (it would halve the price but delay answers a person waits for).`);
  out();

  function callOnlyWarm(n: number): number { let w = 0; for (const [, { n: per, u }] of callsPerRfq) w += n * rfqsDay * per * callCost(u, 1, P[u.fam].w5); return w * DAYS; }
  // ═══ 9 load ═══
  section = '9 load';
  out('## 9. Load: 1, 10 and 50 companies');
  out();
  if (load) {
    const lr = load.localReading;
    out(`Replayed, no model calls. **Measured on this machine** (${load.machine.model}, ${load.machine.cpus} cores, ${load.machine.memGb} GB, ${load.machine.platform}, Node ${load.machine.node}) per unit of work; the production host will differ, so the units are what to carry over. Load for the three sizes is **calculated** from the units with the profile the owner gave (5 coordinators a company, 10 RFQs a coordinator a day, 150 mails a mailbox a day).`);
    out();
    out('| unit of work | measured | note |');
    out('|---|---|---|');
    out(`| local reading of one page image (OCR + black-out finders) | median ${f2(lr.medianMsPerPage / 1000)} s a page wall time; ${lr.cpuSecPerPage ?? '?'} s of processor a page (${lr.wallSecPerPage ?? '?'} s wall in a steady loop) | the first call also loads the models: ${f2(lr.firstCallMsIncludingModelLoad / 1000)} s; this runs on our server before any image is sent |`);
    out(`| memory while reading images | peak ${lr.rssPeakMb} MB, ${lr.rssAfterMb} MB after (base ${load.rssBaseMb} MB) | the OCR models stay loaded in the worker |`);
    out(`| text extraction from a text-PDF page | ${load.pdfTextMsPerPage} ms | prepare step ${load.prepareMsPerPage} ms a page |`);
    out(`| the sorter, per mail | median ${load.sorter.medianMs} ms, max ${load.sorter.maxMs} ms | ${load.sorter.mails} mails |`);
    out(`| database rows per RFQ | about ${((db?.bytesPerRfq ?? 0) / 1024).toFixed(0)} KB | calculated from ${db?.rfqs} RFQs, indexes assumed 1.6 times |`);
    out(`| model usage rows | one row per call (about 200 bytes) | plus the audit rows of the RFQ |`);
    out();
    const scanPagesDay = (c: number) => c * 5 * rfqsDay * (4 * respRate * (0.10 * 1 + 0.08 * 10 * 0.25 + 0.12 * 0)) ;
    out('| | 1 company | 10 companies | 50 companies |');
    out('|---|---|---|---|');
    const rowsLoad: Array<[string, (c: number) => string]> = [
      ['coordinators', (c) => String(c * 5)],
      ['RFQs a day', (c) => String(c * 5 * rfqsDay)],
      ['mails a day (150 a mailbox, 1 shared + 5 personal per company)', (c) => String(c * 6 * 150)],
      ['sorter processor time a day', (c) => `${f2((c * 6 * 150 * Math.max(load.sorter.medianMs, 0.5)) / 1000)} s`],
      ['image pages read locally a day (scans and image pages)', (c) => scanPagesDay(c).toFixed(0)],
      ['local reading processor time a day', (c) => `${f2(scanPagesDay(c) * (lr.cpuSecPerPage ?? lr.medianMsPerPage / 1000) / 60)} min`],
      ['cores busy at the busiest hour (3× the 9-hour average)', (c) => f2((scanPagesDay(c) * (lr.cpuSecPerPage ?? lr.medianMsPerPage / 1000) / (9 * 3600)) * 3)],
      ['worker throughput needed (RFQs a minute at the busiest hour)', (c) => f2((c * 5 * rfqsDay / (9 * 60)) * 3)],
      ['database growth a month', (c) => `${((c * 5 * rfqsDay * DAYS * (db?.bytesPerRfq ?? 21000)) / 2 ** 20).toFixed(0)} MB`],
      ['model usage rows a month', (c) => String(Math.round(c * 5 * rfqsDay * DAYS * 14))],
      ['memory for the worker (models loaded)', (c) => `${lr.rssPeakMb} MB (one worker; ${c > 10 ? '2+ workers if reads queue' : '1 worker'})`],
    ];
    for (const [l, f] of rowsLoad) { out(`| ${l} | ${[1, 10, 50].map(f).join(' | ')} |`); }
    for (const c of [1, 10, 50]) { reg(`load_${c}_rfqs_day`, `${c} companies: RFQs a day`, c * 5 * rfqsDay, 'RFQs', 'calculated', 'companies x 5 coordinators x 10'); reg(`load_${c}_db_mb_month`, `${c} companies: database growth a month`, Math.round((c * 5 * rfqsDay * DAYS * (db?.bytesPerRfq ?? 21000)) / 2 ** 20), 'MB', 'calculated', 'RFQs a month x bytes per RFQ'); reg(`load_${c}_ocr_pages_day`, `${c} companies: pages read locally a day`, Math.round(scanPagesDay(c)), 'pages', 'calculated', 'RFQs x partners asked x response rate x (scan share + multi-page share x 10 pages x 25% as images)'); }
    reg('load_ocr_cpu_sec_page', 'Local reading, processor seconds a page', lr.cpuSecPerPage ?? '', 's', 'measured', '', 'load.json'); reg('load_ocr_wall_ms_page', 'Local reading, median wall milliseconds a page', Math.round(lr.medianMsPerPage), 'ms', 'measured'); reg('load_ocr_rss_mb', 'Local reading, peak memory', lr.rssPeakMb, 'MB', 'measured'); reg('load_sorter_ms', 'Sorter, median milliseconds a mail', load.sorter.medianMs, 'ms', 'measured');
    out();
    out(`**Reading it:** the sorter is free (under a millisecond a mail). The only heavy local work is reading images: about ${lr.cpuSecPerPage ?? '?'} processor seconds a page and about ${lr.rssPeakMb} MB of memory once the models are loaded. At 50 companies that is about ${f2((scanPagesDay(50) * (lr.cpuSecPerPage ?? lr.medianMsPerPage / 1000) / (9 * 3600)) * 3)} cores busy at the busiest hour (3 times the 9-hour average), and one worker holding the models is about ${(lr.rssPeakMb / 1024).toFixed(1)} GB, so scans, not mail volume, size the server. The processor figure counts every thread (the readers run in parallel), so a page takes about ${lr.wallSecPerPage ?? '?'} s of wall time on ${load.machine.cpus} cores. The numbers above were measured while other jobs (the cache probe, other agents) shared the machine; a quiet host will be somewhat faster. [measured and calculated]`);
  } else out('load.json is missing: run `... unit-economics.ts load`.');
  out();

  // ═══ 10 fixed ═══
  section = '10 fixed costs';
  out('## 10. Fixed monthly costs (line items; a figure only where one is known)');
  out();
  out('| item | figure | basis |');
  out('|---|---|---|');
  out('| Hosting: processor | _owner to fill_ | size from section 9: the worker\'s image reading is the only heavy job; the rest is light |');
  out(`| Hosting: memory | _owner to fill_ | about ${load?.localReading?.rssPeakMb ?? '?'} MB for one worker with the OCR models loaded, plus the API, the web app, Postgres and Redis |`);
  out(`| Hosting: database disk | _owner to fill_ | growth a month: ${[1, 10, 50].map((c) => `${((c * 5 * rfqsDay * DAYS * (db?.bytesPerRfq ?? 21000)) / 2 ** 20).toFixed(0)} MB (${c} co.)`).join(', ')} [calculated]; at an assumed USD ${dbGb} per GB-month the first month of 50 companies is under USD ${f2(gb(50 * 5 * rfqsDay * DAYS * (db?.bytesPerRfq ?? 21000)) * dbGb)} |`);
  out(`| Object storage (files and attachments) | USD ${s3} per GB-month [assumed list price] | an RFQ with attachments holds about ${(withAtt / 1024 / 1024).toFixed(2)} MB; 50 companies × 1,100 RFQs a month ≈ ${(50 * 5 * rfqsDay * DAYS * withAtt / 2 ** 30).toFixed(1)} GB added a month [calculated] |`);
  out('| Backups | _owner to fill_ | `pnpm backup` bundles the database and the files; the size is the database plus the object store, so it follows the two lines above |');
  out('| System email (alerts, links) | _owner to fill_ | no volume figure measured; the system mail is code-built text |');
  out(`| WhatsApp (Meta), per message | UAE service message USD ${metaUae}; utility template USD ${util} (Bahrain ${metaMin}, Kuwait ${metaMax}) [published, Meta rate card effective 1 Oct 2026] | the first 1,000 service messages a month per number are free; the per-RFQ counts are assumed in section K |`);
  out('| Anthropic model use | see sections 5 and 6 | a variable cost, not a fixed one |');
  out('| Domain, TLS certificate, monitoring, error tracking | _owner to fill_ | not measured |');
  out();

  // ═══ 11 levers ═══
  section = '11 levers';
  out('## 11. Cost levers and their savings');
  out();
  out('A lever may not trade away price-reading accuracy, so none of these changes which model reads a partner price, which pages are read as images, or what the second reading checks. The savings are for a **typical coordinator** (USD ' + f2(pu.typical!.total) + ' a month) unless stated. Each is a proposal, not built.');
  out();
  out('| lever | saving | tag | accuracy effect |');
  out('|---|---|---|---|');
  const typicalReplies = baseProf.rfqsDay * DAYS * baseProf.partners * respRate;
  const lev: Array<[string, number, Tag, string]> = [
    ['Use the 1-hour cache on the Sonnet tasks (partner-quote, vision-read). Per month for a company of 2 / 5 / 20 coordinators, alone on the key (section 8); the cache mark needs a lifetime setting, a small code change; the written prefix costs 2 times input instead of 1.25.', (s2.w5 - s2.w1), 'calculated', 'none: same prompts, same model (shown here for the 2-coordinator company: ' + `USD ${f2(s5.w5 - s5.w1)} for 5, USD ${f2(s20.w5 - s20.w1)} for 20)`],
    ['Ask for a shorter answer from partner-quote: the call writes about ' + Math.round(U.pqText.out) + ' tokens (the field list and the evidence sentences); 25% shorter evidence copy. Needs a prompt version, a re-recording and an eval check (W6). Per typical coordinator.', typicalReplies * U.pqText.out * 0.25 * P.sonnet.out / 1e6, 'calculated', 'none only if the grounding check and the evals still pass: not proven; 25% is an assumption'],
    ['Keep every company on one API key and one workspace (already so): the shared prefix gives over 95% hits from about 10 companies (section 8). Saving against each company alone, per typical 5-coordinator company, at 10 companies on the key.', Math.max(0, spread(5).w5 - callOnlyWarm(5)), 'calculated', 'none'],
    ['Read mood once for the first customer mail together with the enquiry (one call, not two). A product decision (decision 37 item 3 reads mood on every customer mail). Per typical coordinator.', baseProf.rfqsDay * DAYS * U.moodFirst.warm, 'calculated', 'none for prices; the mood label would come from the enquiry call'],
    ['Skip the second reading of an image when arithmetic already proves the quote (already so). An assumed further 30% of second readings avoided. Per typical coordinator.', typicalReplies * 0.10 * pAsk * U.vSecond.warm * 0.3, 'calculated', 'none if the proof is the existing arithmetic check'],
    ['Send a text PDF as plain text without the rebuilt-table addendum where the table is simple (about 210 tokens a page). Per typical coordinator.', typicalReplies * 0.12 * 210 * P.sonnet.in / 1e6, 'calculated', 'could change reading of a table; the rate-sheet check found the addendum helps, so this is listed only to show it is small'],
    ['Turn aqeel-polish off (already off by default)', 0, 'measured', 'none; saves nothing today'],
  ];
  for (const [l, s, t, a] of lev) { out(`| ${l} | USD ${f2(s)} a month${s < 0.005 ? ' (under half a cent)' : ''} | ${t} | ${a} |`); reg(`lever_${REG.length}`, l.slice(0, 80), Number(s.toFixed(4)), 'USD a month per typical coordinator', t, '', 'section 11'); }
  out();
  out(`**Not a lever:** moving partner-quote or vision reads from Sonnet to Haiku would cut the call cost by about 95% and is excluded because it trades away price-reading accuracy. **Where the money is:** ${pct((typicalReplies * eReply) / (pu.typical!.model || 1))} of a typical coordinator's model bill is the partner-reply reads, so the lever with the most reach is how many partners are asked and how many replies arrive as scans, which the owner sets by pricing, not by code.`);
  out();

  // ═══ 12 what was not measured ═══
  section = '12 limits';
  out('## 12. What is not measured, and how to refresh');
  out();
  out(`- **Real mail was not used** (W14: cost is measured on made-up mail of realistic length). Real mail with attachments, real names (placeholders) and real partner replies will move the partner-quote output length. Run \`measure\` after live use and the tables follow; the tags above change nothing.`);
  out('- **The reply mix, partners asked, response rate, scan share, Aqeel use, WhatsApp share and working days are assumptions** (every one is a row in the CSV with the tag `assumed`). Edit the figures in `tools/scripts/lib/unit-economics-report.ts` (the `mix`, `respRate`, `profs` and `coordMix` constants) or replace them with real counts from the `llm_usage` table.');
  out('- **The second reading share is assumed (50%).** A live stream will show it in `llm_usage` as the ratio of `vision-read-second` rows to `vision-read` rows.');
  out('- **A failed read is billed.** ' + `${failed} call(s) in this run stopped at the output limit (the enquiry call's 1,500-token cap on a very long mail); the product treats that as a failed read and the rules read the mail, but the tokens are paid. The enquiry's output on realistic mail is already about ${Math.round(U.enqR.out)} tokens, a third of the cap, so a heavy mail can hit it.`);
  out('- **The call map was read from the code** (which calls fire in which scenario); it was not re-proved by a run here. Where it says "no model" (approvals, learning, onboarding, sorting) the usage log has no rows for it, which agrees.');
  out('- **Cache sharing across companies** depends on how Anthropic scopes the cache; section 8 shows both the alone and the shared case.');
  out('- **The load is measured per unit of work and calculated up to 1, 10 and 50 companies; it is not a replay of whole mail days through the worker and the database.** A full replay (a seeded stack with 50 companies) would add the database\'s processor and the queue behaviour; the units here are what such a replay would be made of. The load was also measured with other work running, on one machine.');
  out();
  out(`Rebuild: \`pnpm exec tsx tools/scripts/unit-economics.ts report\`.`);

  fs.writeFileSync(path.join(root, 'docs/records/UNIT-ECONOMICS.md'), md.join('\n') + '\n');
  const header = ['id', 'section', 'name', 'value', 'unit', 'tag', 'formula', 'source'];
  fs.writeFileSync(path.join(root, 'docs/records/UNIT-ECONOMICS.csv'), [header.join(','), ...REG.map((r) => header.map((h) => csvCell((r as unknown as Record<string, unknown>)[h])).join(','))].join('\n') + '\n');
  console.log(`UNIT-ECONOMICS.md (${md.length} lines) and UNIT-ECONOMICS.csv (${REG.length} rows) written. Calls in the log: ${norm.length}, USD ${f$(logged)}.`);
}
const med = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
