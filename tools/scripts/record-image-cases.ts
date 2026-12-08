// THE IMAGE RECORDING RUN. Calls the live model on SYNTHETIC images (fixtures/image-cases) through the real vision readers and writes cassettes + a per-field report.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-image-cases.ts   (the key is read from .env; never printed). Calls only what has no cassette; writes IMAGE-RECORDING-RUN2.md.
//   ONLY=multiline   with SPOT_RECORD=1: only the 13 multi-line cases may call the model; every other case is replayed.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-image-cases.ts   (dry pass: replays cassettes; no key, no call, no cost; writes ONLY docs/records/IMAGE-RECORDING-RUN.dry-pass.md)
// Hard cap: 40 calls or USD 0.50 by default (MAX_CALLS / MAX_USD replace it). One call per case (all of a case's files in one request, as the product does).
// Round 4.0: plus the SECOND READING (task vision-read-second), exactly as the product makes it: a partner case whose first reading gave one price not proved by arithmetic, an enquiry case with a figure not
// proved by arithmetic. Its result (the fields where the two readings differ) is in the report's own section; it never changes the first reading's per-field scores.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { createGateway, fixedDictionary, cassetteDir, setUsageSink } from '../../packages/llm/src/index.ts';
import type { CapStats } from '../../packages/llm/src/record.ts';
import { capOf, dropKeyOnDryPass, endRun, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { prepareImages, quoteArithmetic, readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed, secondReadingOfEnquiry, secondReadingOfQuote, TWO_READINGS_KEY } from '../../packages/vision/src/index.ts';
import { IMAGE_CASES } from '../../fixtures/image-cases/index.ts';
import type { ImageCase } from '../../fixtures/image-cases/types.ts';
import { createPool } from '../../packages/db/src/index.ts';
import { resolvePlace } from '../../packages/intake/src/read/index.ts';
import { PortResolver, type PortRow } from '../../packages/kernel/src/index.ts';
import { PORT_ROW_SQL } from '../../packages/kernel/src/ports/ports.ts';
import { fullKey } from '../../packages/kernel/src/ports/port-resolver.ts';
import { STARTER_ALIASES } from '../../packages/kernel/src/ports/starter-aliases.ts';

const CAP = capOf({ calls: 40, usd: 0.5 });
/** The client stops BEFORE a call once this much is spent: the room under the cap for the call about to be made (USD 0.04, more than one image call), so the total cannot pass CAP.usd. */
const STOP_AT_USD = Math.max(0, CAP.usd - 0.04);
const MULTILINE = ['photo-rate-sheet', 'low-res-scan', 'arabic-rate-sheet', 'merged-cells', 'image-only-pdf'];
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const reportOnly = REPORT_ONLY;
const usage: Array<{ task: string; status: string; cost: number | null }> = [];
type V = 'right' | 'wrong' | 'blank' | 'n/a';
const near = (a: number, b: number) => Math.abs(a - b) < 0.006;

// ── SCORING: places by resolved UN/LOCODE (the product's resolver over the dev database's ref_unlocode table, read-only), goods by meaning (a small explicit table, no model) ──
const GOODS_SYNONYMS: Record<string, string> = { 'بلاط': 'tiles', 'سيراميك': 'ceramic' };
const goodsWords = (s: string) => s.toLowerCase().split(/[\s,]+/).filter(Boolean).map((w) => GOODS_SYNONYMS[w] ?? w);
const sameGoods = (a: string, b: string) => { const x = goodsWords(a), y = goodsWords(b); const [s, l] = x.length <= y.length ? [x, y] : [y, x]; return s.every((w) => l.includes(w)); };
async function placeResolver(): Promise<PortResolver> {
  const pool = createPool(process.env.DATABASE_OWNER_URL);
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const rows = (await client.query(PORT_ROW_SQL)).rows as PortRow[];
    await client.query('ROLLBACK');
    return new PortResolver(rows, new Map(STARTER_ALIASES.map((a) => [fullKey(a.written), a.locode]))).withHome('QA');
  } finally { client.release(); await pool.end(); }
}

interface Row { id: string; group: string; kind: string; status: string; got: string; fields: Record<string, V>; calls: number; cost: number; notes: string[]; wrongAccepted: string[]; compared: string[]; /** The second reading: 'agree', the fields that differ, or why there was none. */ second: string }

/** The case's lane writes {type, count}; the product's lane holds container_type. */
const containerOf = (eq: Record<string, unknown>) => ({ ...eq, ...(typeof eq.type === 'string' ? { container_type: eq.type } : {}) });

async function main() {
  loadEnv();   // the script loads .env itself (the database address for the place table; the key on a live run); nothing from it is printed
  dropKeyOnDryPass();
  if (!reportOnly) { if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) { console.error('Set SPOT_RECORD=1 with the key in .env, or REPORT_ONLY=1.'); process.exitCode = 2; return; } }
  process.env.SPOT_OCR_REPLAY_DIR ??= path.join(root, 'fixtures/ocr-replay');   // round 4.1: the OCR of the synthetic images replays (vision/src/local-ocr.ts)
  setUsageSink((e) => { usage.push({ task: e.task, status: e.status, cost: e.cost }); });
  const capped = runClient({ calls: CAP.calls, usd: STOP_AT_USD });
  const cap: CapStats = capped.stats;
  const reader = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() });
  const ports = await placeResolver();
  const code = (t: string, mode: string | null) => { const r = resolvePlace(ports, t, mode as never); return r.status === 'known' ? r.code : null; };
  const replayOnly = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'replay', dir: cassetteDir() });
  const pending = new PendingCalls();   // dry pass: the requests with no cassette (what a live run would call)
  if (reportOnly) pending.watch(reader);
  const rows: Row[] = [];
  // the multi-line cases first: if the cap is reached, it is reached after them
  const cases = [...(IMAGE_CASES as ImageCase[])].sort((a, b) => Number(!MULTILINE.includes(a.group)) - Number(!MULTILINE.includes(b.group)));
  for (const c of cases) {
    if (cap.stopped) break;   // the provider refused a call: the run stops at once (no further call is sent, the report says so)
    pending.caseId = c.id;
    const rd = process.env.ONLY === 'multiline' && !MULTILINE.includes(c.group) ? replayOnly : reader;
    const files = c.files.map((f, i) => ({ id: `${c.id}-${i}`, filename: path.basename(f), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, 'fixtures/image-cases', f))) }));
    const costBefore = usage.reduce((s, u) => s + (u.cost ?? 0), 0), callsBefore = cap.calls;
    const row: Row = { id: c.id, group: c.group, kind: c.truth.kind, status: '', got: '', fields: {}, calls: 0, cost: 0, notes: [], wrongAccepted: [], compared: [], second: 'not made' };
    if (cap.capHit && c.truth.kind !== 'customer_rfq') { row.status = 'cap'; rows.push(row); continue; }
    const today = new Date(`${c.lane.today}T00:00:00Z`);
    if (c.truth.kind === 'customer_rfq') {
      const r = await readEnquiryFromImagesDetailed(files, rd, { today });
      row.status = r.result.kind; row.notes.push(...r.result.notes);
      if (r.result.kind === 'read' && !cap.stopped) {
        const s2 = await secondReadingOfEnquiry(await prepareImages(files), rd, { today }, r);
        const marked = s2.result.kind === 'read' ? s2.result.read.fields.filter((f) => f.readings === 'differ').map((f) => f.name) : [];
        row.second = marked.length ? `differ: ${marked.join(', ')}` : 'agree, or no usable second answer (on a dry pass: not recorded yet)';
      }
      const t = c.truth.rfq!;
      if (r.result.kind === 'read') {
        const f = r.result.read.facts as Record<string, unknown>;
        const parties = Object.fromEntries(r.result.read.parties.map((p) => [p.role, p.name]));
        const has = (a: unknown, b: string | null) => (b === null ? (a ? 'wrong' : 'right') : !a ? 'blank' : String(a).toLowerCase().includes(b.toLowerCase().split(',')[0]!.trim()) || b.toLowerCase().includes(String(a).toLowerCase()) ? 'right' : 'wrong') as V;
        // a place: the same UN/LOCODE is the same place, whatever the script; only where either text does not resolve are the words compared
        const place = (a: unknown, b: string | null): V => { if (!a || b === null) return has(a, b); const x = code(String(a), t.mode), y = code(b, t.mode); return x && y ? (x === y ? 'right' : 'wrong') : has(a, b); };
        const goods = (a: unknown, b: string | null): V => (!a || b === null ? has(a, b) : sameGoods(String(a), b) ? 'right' : has(a, b));
        for (const [what, a, b] of [['origin', f.originText, t.origin], ['destination', f.destText, t.destination]] as const) row.compared.push(`${what}: read “${String(a ?? '')}” (${a ? code(String(a), t.mode) ?? 'unresolved' : '-'}), truth “${b ?? ''}” (${b ? code(b, t.mode) ?? 'unresolved' : '-'})`);
        row.compared.push(`goods: read “${String(f.goods ?? '')}”, truth “${t.goods ?? ''}”`);
        row.fields = {
          mode: !f.mode ? 'blank' : f.mode === t.mode ? 'right' : 'wrong',
          origin: place(f.originText, t.origin), destination: place(f.destText, t.destination),
          equipment: t.equipment === null ? 'n/a' : !f.containerType ? 'blank' : String(f.containerType).toLowerCase().includes(t.equipment.type.toLowerCase().replace(/\s/g, '')) && Number(f.containerCount) === t.equipment.count ? 'right' : 'wrong',
          goods: goods(f.goods, t.goods), weight_kg: t.weight_kg === null ? (f.weightKg ? 'wrong' : 'right') : !f.weightKg ? 'blank' : near(Number(f.weightKg), t.weight_kg) ? 'right' : 'wrong',
          incoterm: has(f.incoterm, t.incoterm), ready_date: has(f.readyDate, t.ready_date),
          consignee: has(parties.consignee, t.consignee), shipper: has(parties.shipper, t.shipper), notify: has(parties.notify, t.notify),
        };
        row.got = `${f.mode ?? '-'} ${f.originText ?? '-'}→${f.destText ?? '-'} ${f.containerCount ?? ''}x${f.containerType ?? ''}`;
      } else row.got = r.result.kind === 'unreadable' ? r.result.reason : r.result.kind === 'capped' ? r.result.message : 'none';
      row.calls = cap.calls - callsBefore;
    } else {
      const vctx = { reader: rd, today, places: {
        origin: { locode: code(c.lane.origin, c.lane.mode), names: [c.lane.origin] }, destination: { locode: code(c.lane.destination, c.lane.mode), names: [c.lane.destination] }, codeOf: (w: string) => code(w, c.lane.mode),
      }, lane: { mode: c.lane.mode, equipment: containerOf(c.lane.equipment) }, incoterm: c.lane.incoterm, cargo: c.lane.cargo };
      const r = await readPartnerQuoteFromImagesDetailed(files, rd, vctx);
      const res = r.result; row.status = res.kind; row.notes.push(...r.notes);
      if (res.kind === 'quote' && !cap.stopped) {
        const s2 = await secondReadingOfQuote(await prepareImages(files), rd, vctx, r);
        const two = s2.result.kind === 'quote' ? s2.result.evidence[TWO_READINGS_KEY] : undefined;
        row.second = quoteArithmetic(res).rate ? 'not made: the rate is proved by arithmetic' : !two ? 'no mark: no usable second answer (on a dry pass: not recorded yet)' : two === 'agree' ? 'agree' : `differ: ${two}`;
      }
      const t = c.truth;
      if (t.kind !== 'partner_rate') {   // negatives: the right answer is "cannot read / not a quote"
        row.fields = { not_accepted: res.kind === 'quote' || res.kind === 'options' ? 'wrong' : 'right' };
        if (res.kind === 'quote' || res.kind === 'options') row.wrongAccepted.push(`accepted a ${res.kind} from a ${t.kind} image`);
      } else if (res.kind === 'quote') {
        const co = res.coverage;
        row.fields = {
          outcome: t.outcome === 'quote' ? 'right' : 'wrong', currency: res.currency === t.currency ? 'right' : 'wrong', unit: res.unit === t.unit ? 'right' : 'wrong',
          amount: t.unit_amount === undefined ? 'n/a' : near(res.unit_amount, t.unit_amount) ? 'right' : 'wrong',
          transit: t.transit_days == null ? (res.transit_days ? 'wrong' : 'right') : res.transit_days == null ? 'blank' : res.transit_days === t.transit_days ? 'right' : 'wrong',
          validity: t.valid_until == null ? (res.valid_until ? 'wrong' : 'right') : !res.valid_until ? 'blank' : res.valid_until === t.valid_until ? 'right' : 'wrong',
          routing: t.routing == null ? (res.routing ? 'wrong' : 'right') : !res.routing ? 'blank' : res.routing === t.routing ? 'right' : 'wrong',
          coverage: !t.coverage ? (co?.covers_to || co?.limited ? 'wrong' : 'right') : !co ? 'blank' : (co.covers_to ?? null) === (t.coverage.covers_to ?? null) && !!co.limited === false ? 'right' : 'wrong',
          warnings: t.warnings ? (res.warnings.length ? 'right' : 'blank') : res.warnings.length ? 'wrong' : 'right',
        };
        row.got = `${res.currency} ${res.unit_amount} ${res.unit} transit=${res.transit_days} valid=${res.valid_until} routing=${res.routing}`;
        if (res.confidence !== 'unsure' || !res.readFromImage) row.wrongAccepted.push('image read not marked unsure / from image');
      } else if (res.kind === 'options') {
        row.fields = { outcome: t.outcome === 'options' ? 'right' : 'blank', amount: 'blank' };
        row.got = `options (${res.options.length}) ${res.reason ?? ''}`;
        if (t.unit_amount !== undefined && res.options.some((o) => near(o.unit_amount, t.unit_amount!))) row.fields.amount = 'right';
      } else if (res.kind === 'declined') { row.fields = { outcome: t.outcome === 'declined' ? 'right' : 'wrong' }; row.got = 'declined'; }
      else { row.fields = { outcome: t.outcome === 'unreadable' ? 'right' : 'blank' }; row.got = res.kind === 'unreadable' ? res.reason : res.message; }
      if (res.kind === 'quote') for (const [f, v] of Object.entries(row.fields)) if (v === 'wrong' && ['amount', 'currency', 'unit', 'transit', 'validity', 'routing', 'coverage'].includes(f)) row.wrongAccepted.push(`${f} read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)`);
      row.calls = cap.calls - callsBefore;
    }
    row.cost = usage.reduce((s, u) => s + (u.cost ?? 0), 0) - costBefore;
    rows.push(row);
    process.stdout.write(`${c.id.padEnd(30)} ${c.truth.kind.padEnd(13)} ${row.status.padEnd(10)} ${row.got.slice(0, 60)}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }
  const fields = ['outcome', 'currency', 'unit', 'amount', 'transit', 'validity', 'routing', 'coverage', 'warnings', 'mode', 'origin', 'destination', 'equipment', 'goods', 'weight_kg', 'incoterm', 'ready_date', 'consignee', 'shipper', 'notify', 'not_accepted'];
  const tally = (rs: Row[]) => fields.map((f) => { const v = rs.map((r) => r.fields[f]).filter((x) => x && x !== 'n/a'); return v.length ? `| ${f} | ${v.filter((x) => x === 'right').length} | ${v.filter((x) => x === 'wrong').length} | ${v.filter((x) => x === 'blank').length} |` : null; }).filter(Boolean);
  const groups = [...new Set(rows.map((r) => r.group))];
  const total = usage.reduce((s, u) => s + (u.cost ?? 0), 0), liveCalls = cap.answered;   // calls the provider answered: a refused call is not a reading and costs no tokens
  const md = [
    `# Image recording run (${reportOnly ? 'replay' : 'live'})`, '',
    `Synthetic images only (fixtures/image-cases), ${rows.length} cases, ${IMAGE_CASES.reduce((s, c) => s + c.files.length, 0)} files. ${liveCallsLine(cap)} (cap ${CAP.calls}, counting both); cost from the usage log USD ${total.toFixed(4)} (cap ${CAP.usd})${haltNote(cap)}.`,
    liveCalls ? `Cost per image file: USD ${(total / IMAGE_CASES.reduce((s, c) => s + c.files.length, 0)).toFixed(4)} (average over all files); per call USD ${(total / liveCalls).toFixed(4)}.` : '',
    '', '## Per field (all cases)', '', '| field | right | wrong | blank |', '|---|---|---|---|', ...tally(rows), '',
    ...groups.flatMap((g) => [`### ${g}`, '', '| field | right | wrong | blank |', '|---|---|---|---|', ...tally(rows.filter((r) => r.group === g)), '']),
    '## Per case', '', '| case | group | read as | got | cost USD |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.id} | ${r.group} | ${r.status} | ${r.got.replace(/\|/g, '/').slice(0, 90)} | ${r.cost.toFixed(4)} |`), '',
    '## The second reading (round 4.0)', '', 'Task vision-read-second, prompts vision-read-quote-second and vision-read-enquiry-second. The quote or RFQ keeps the FIRST reading; only the names of the fields that differ are kept.', '',
    '| case | second reading |', '|---|---|', ...rows.filter((r) => r.second !== 'not made').map((r) => `| ${r.id} | ${r.second} |`), '',
    '## How the enquiry places and goods were compared', '', `Places by UN/LOCODE (the product's resolver over the dev database's ref_unlocode, read-only). Goods by the synonym table: ${Object.entries(GOODS_SYNONYMS).map(([a, b]) => `${a} = ${b}`).join(', ')}.`, '',
    ...rows.flatMap((r) => r.compared.map((c) => `- ${r.id}: ${c}`)), '',
    '## Wrong values with nothing to flag them', '', ...(rows.flatMap((r) => r.wrongAccepted.map((w) => `- ${r.id}: ${w}`)).length ? rows.flatMap((r) => r.wrongAccepted.map((w) => `- ${r.id}: ${w}`)) : ['none']), '',
    'Every image-read quote or RFQ is marked "Read from an image", is unsure, is never suggested, and cannot be chosen (or start partner requests) until a person confirms it: the confirmation panel is the safeguard for a wrong value.',
    ...(reportOnly ? pending.report('record-image-cases', CAP, `MAX_CALLS / MAX_USD; the client stops at USD ${STOP_AT_USD.toFixed(2)} spent; ONLY=multiline lets only the multi-line cases call`) : []),
  ].join('\n');
  // a dry pass writes ONLY its own report (IMAGE-RECORDING-REPLAY.md, the record of the last replay, is left as it is)
  fs.writeFileSync(path.join(root, `docs/records/IMAGE-RECORDING-${reportOnly ? 'RUN.dry-pass' : 'RUN2'}.md`), `${md}\n`);
  console.log(`\n${md.split('\n').slice(0, 40).join('\n')}`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
