// SHIELDED vs UNSHIELDED READING (round 3.3; NAME-SHIELD.md 2.3): what the name shield costs in reading quality, on SYNTHETIC fixture text only.
// For every case of the reading tasks whose request text the shield changes (enquiry incl. the 30 cargo blind mails, mail-classify, plain-request, customer-answer, mood-read, partner-quote
// main / fresh / held-out, the text part of vision-read, aqeel-plan, aqeel-answer), the same current prompts are asked twice:
//   - SHIELDED: the gateway with the fixture dictionary, replayed from the cassettes of the shielded re-recording (run the record scripts first; this script never records them);
//   - UNSHIELDED: the test-only unshielded gateway (packages/llm/test/unshielded.ts: the empty dictionary and the rule 'none'), recorded here as cassettes keyed on the UNSHIELDED text.
// Then the two PRODUCT readings are compared field by field, each task on its own fields (partner-quote: the Key of fixtures/partner-cases/run.ts; enquiry: the grounded read fields and cargo
// facts; mood: the labels; aqeel: the tool or refusal, the usable answer), against the truth where the case has one, else against each other. Writes docs/records/SHIELD-COMPARE.md.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/shield-compare.ts     (records the unshielded readings that have no cassette; the key is read from .env, never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/shield-compare.ts     (dry pass: no key, no call; counts only; writes ONLY docs/records/SHIELD-COMPARE.dry-pass.md)
// Hard cap: 500 calls or USD 2.00 by default (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. ONLY=enquiry,partner-quote,... runs just those tasks.
// Nothing is tuned here: the report only counts. Needs the dev database (the port table, read-only), as record-cases.ts does.
import fs from 'node:fs';
import path from 'node:path';
import type { JsonReader, JsonTask, PortRow } from '../../packages/kernel/src/index.ts';
import { PortResolver } from '../../packages/kernel/src/index.ts';
import { PORT_ROW_SQL } from '../../packages/kernel/src/ports/ports.ts';
import { STARTER_ALIASES } from '../../packages/kernel/src/ports/starter-aliases.ts';
import { fullKey } from '../../packages/kernel/src/ports/port-resolver.ts';
import { CARGO_FACT_KEYS } from '../../packages/kernel/src/cargo.ts';
import { createPool } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { CassetteMissing, cassetteDir, createGateway, fixedDictionary, setUsageSink, type ShieldedReader } from '../../packages/llm/src/index.ts';
import { unshieldedGateway } from '../../packages/llm/test/unshielded.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { askModel, ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText, groundModel, parseModel, parsePlain, PLAIN_REQUEST_INSTRUCTIONS, PLAIN_REQUEST_SCHEMA, plainModelText, readPlainRequest, resolvePlace, squash } from '../../packages/intake/src/read/index.ts';
import { groundModelCargo } from '../../packages/intake/src/read/cargo-model.ts';
import { ANSWER_INSTRUCTIONS, ANSWER_SCHEMA, answerModelText, CUSTOMER_ANSWER_TASK, groundValues, newTextOf, parseAnswer } from '../../packages/answers/src/index.ts';
import { readMood } from '../../packages/signals/src/index.ts';
import { readEnquiryFromImagesDetailed, readPartnerQuoteFromImagesDetailed } from '../../packages/vision/src/index.ts';
import { answerTask, checkPlan, filterAnswer, parseAnswerJson, planTask, resolveNames, splitBulk, TOOLS, writtenName, type ToolName } from '../../packages/aqeel/src/index.ts';
import { ctx as portCtx, TODAY as PASTE_TODAY } from '../../packages/intake/test/fixtures/ports.ts';
import { CASES as MAIL_CASES, TODAY as MAIL_TODAY, type Case as MailCase } from '../../fixtures/mail-cases/index.ts';
import { runCase as runMail } from '../../fixtures/mail-cases/run.ts';
import { CASES as ANSWER_CASES, TODAY as ANSWER_TODAY } from '../../fixtures/answer-cases/index.ts';
import { CASES as MOOD_CASES, RFQ_ID } from '../../fixtures/mood-cases/index.ts';
import { CASES as PARTNER_MAIN } from '../../fixtures/partner-cases/index.ts';
import { CASES as PARTNER_FRESH } from '../../fixtures/partner-fresh/index.ts';
import { CASES as PARTNER_HELDOUT } from '../../fixtures/partner-heldout/index.ts';
import type { PartnerCase } from '../../fixtures/partner-cases/types.ts';
import { keyOfTruth, runCase as runPartner, sameField, type Key } from '../../fixtures/partner-cases/run.ts';
import { IMAGE_CASES } from '../../fixtures/image-cases/index.ts';
import type { ImageCase } from '../../fixtures/image-cases/types.ts';
import { GUIDE_CASES, GUIDE_REAL_WORDING_CASES, INTAKE_CASES, KNOWN, PLAN_CASES, PRESENT_CASES } from '../../fixtures/aqeel/index.ts';
import { BLIND, CARGO_BLIND_TODAY, cargoBlindMail, RIGHT } from '../../evals/cargo.eval.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';

loadEnv();
dropKeyOnDryPass();
const CAP = capOf({ calls: 500, usd: 2 });
const ONLY = (process.env.ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
type A = Record<string, any>;

// ── a reading: per field, the value and whether it matches the truth (null: the case has no truth for it) ──
interface Field { v: unknown; ok: boolean | null }
type Reading = Record<string, Field>;
interface Unit {
  task: string; set: string; id: string;
  /** The product path with this reader; null = no reading (the call failed or gave nothing usable). */
  run(reader: JsonReader): Promise<Reading | null>;
  /** The task names whose request text decides "the shield changed the text". Default: [task]. */
  asks?: string[];
  /** Compared only when either side actually asked this task (mail-classify: only when the flow reached the classifier). */
  onlyIfAsked?: string;
  same?(field: string, a: unknown, b: unknown): boolean;
}
const f = (v: unknown, ok: boolean | null = null): Field => ({ v: v === undefined ? null : v, ok });

/** A reader that remembers what it was asked and whether a cassette was missing (the gateway throws CassetteMissing in replay; the product code usually catches it). */
function spyOn(gw: ShieldedReader): JsonReader & { tasks: JsonTask[]; missing: number; reset(): void } {
  const s = {
    id: gw.id, tasks: [] as JsonTask[], missing: 0,
    reset() { s.tasks = []; s.missing = 0; },
    get failures() { return gw.failures; },
    async readJson(t: JsonTask) { s.tasks.push(t); try { return await gw.readJson(t); } catch (e) { if (e instanceof CassetteMissing) s.missing++; throw e; } },
  };
  return s;
}

// ── the port table (the dev database, read-only), as record-cases.ts: the same rules outcome decides which mails are asked ──
let RES: PortResolver;
async function resolver(): Promise<PortResolver> {
  const pool = createPool(process.env.DATABASE_OWNER_URL);
  try { return new PortResolver((await pool.query(PORT_ROW_SQL)).rows as PortRow[], new Map(STARTER_ALIASES.map((a) => [fullKey(a.written), a.locode]))).withHome('QA'); } finally { await pool.end(); }
}
const code = (t: string, mode: string | undefined) => { const r = resolvePlace(RES, t, (mode ?? null) as never); return r.status === 'known' ? r.code : null; };
const sameFact = (k: string, a: unknown, b: unknown, mode?: string): boolean => {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.005);
  if (squash(String(a)) === squash(String(b))) return true;
  if (k === 'origin' || k === 'dest') { const x = code(String(a), mode), y = code(String(b), mode); return !!x && x === y; }
  return JSON.stringify(a) === JSON.stringify(b);
};

// ── the units, per task ──
const LANE = ['mode', 'origin', 'dest', 'count', 'kg', 'cbm', 'incoterm', 'ready'] as const;
function laneOf(g: ReturnType<typeof groundModel>): Record<(typeof LANE)[number], unknown> {
  return { mode: g.mode, origin: g.originText, dest: g.destText, count: g.containerCount ?? g.trucks ?? g.pallets, kg: g.weightKg, cbm: g.volumeCbm, incoterm: g.incoterm, ready: g.readyDate };
}
const cargoValue = (x: A | undefined) => (x ? { value: x.value ?? null, unit: x.unit ?? null } : null);

async function mailUnits(): Promise<Unit[]> {
  const out: Unit[] = [];
  for (const c of MAIL_CASES) {
    const rules = await runMail(c, { reader: null, resolver: RES });
    if (rules.outcome === 'noise' || !rules.modelText) continue;   // record-cases.ts asks the model about every other mail
    const mt = rules.modelText;
    const text = `${mt.mail.subject}\n${mt.mail.body.slice(0, 8000)}`;
    const t = c.truth;
    const laneFields = (g: ReturnType<typeof groundModel>): Reading => Object.fromEntries(LANE.map((k) => { const v = laneOf(g)[k], tv = t[k as keyof typeof t]; return [k, f(v, tv === undefined ? null : sameFact(k, v, tv, t.mode))]; }));
    const isEnq = (v: boolean): Field => f(v, t.outcome === 'rfq' ? v : t.outcome === 'noise' ? !v : null);
    const same = (k: string, a: unknown, b: unknown) => (LANE as readonly string[]).includes(k) ? sameFact(k, a, b, t.mode) : JSON.stringify(a) === JSON.stringify(b);
    if (mt.task === 'enquiry') {
      out.push({ task: 'enquiry', set: 'mail-cases', id: c.id, same, async run(reader) {
        const { data } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(mt.mail), { reader, today: MAIL_TODAY }, parseModel);
        if (!data) return null;
        const cargo = data.cargo ? groundModelCargo(data.cargo, text) as A : {};
        return { is_enquiry: isEnq(data.is_enquiry), ...laneFields(groundModel(data, text, MAIL_TODAY)), ...Object.fromEntries(CARGO_FACT_KEYS.map((k) => [`cargo.${k}`, f(cargoValue(cargo[k]))])) };
      } });
    } else {
      out.push({ task: 'plain-request', set: 'mail-cases', id: c.id, same, async run(reader) {
        const { data } = await askModel('plain-request', PLAIN_REQUEST_INSTRUCTIONS, PLAIN_REQUEST_SCHEMA, plainModelText(mt.mail), { reader, today: MAIL_TODAY }, parsePlain);
        if (!data) return null;
        return { is_enquiry: isEnq(data.is_enquiry), ...laneFields(groundModel(data, text, MAIL_TODAY)) };
      } });
    }
    if (c.reader !== 'plain') out.push(classifyUnit(c));
  }
  return out;
}

/** mail-classify: the product's whole path (the classifier is asked only when the enquiry reader did not read an RFQ); fields = what became of the mail. */
function classifyUnit(c: MailCase): Unit {
  const t = c.truth;
  return { task: 'mail-classify', set: 'mail-cases', id: c.id, asks: ['enquiry', 'mail-classify'], onlyIfAsked: 'mail-classify', async run(reader) {
    const o = await runMail(c, { reader, resolver: RES });
    if (o.classifierFailed) return null;
    return { outcome: f(o.outcome, o.outcome === t.outcome), label: f(o.label, o.label === (t.label ?? null)), kind: f(o.kind, t.kind ? o.kind === t.kind || o.outcome === 'rfq' : null) };
  } };
}

function cargoBlindUnits(): Unit[] {
  return BLIND().map((m) => ({ task: 'enquiry', set: 'cargo-blind', id: m.id, async run(reader) {
    const { data } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(cargoBlindMail(m)), { reader, today: CARGO_BLIND_TODAY }, parseModel);
    if (!data) return null;
    const text = `${m.subject}\n${m.body.slice(0, 8000)}`;
    const cargo = data.cargo ? groundModelCargo(data.cargo, text) as A : {};
    const lane = laneOf(groundModel(data, text, CARGO_BLIND_TODAY));
    return {
      is_enquiry: f(data.is_enquiry),
      ...Object.fromEntries(LANE.map((k) => [k, f(lane[k])])),
      ...Object.fromEntries(Object.keys(RIGHT).map((k) => { const got = cargo[k], x = (m.expected as A)[k]; return [`cargo.${k}`, f(cargoValue(got), x == null ? !got : !!got && RIGHT[k]!(got, x))]; })),
    };
  } }));
}

function answerUnits(): Unit[] {
  return ANSWER_CASES.map((c) => ({ task: 'customer-answer', set: 'answer-cases', id: c.id, async run(reader) {
    const { data } = await askModel(CUSTOMER_ANSWER_TASK, ANSWER_INSTRUCTIONS, ANSWER_SCHEMA, answerModelText({ subject: c.subject, body: c.body }), { reader, today: ANSWER_TODAY }, parseAnswer);
    if (!data) return null;
    const values = data.intent === 'change' ? groundValues(data, newTextOf(c.body), ANSWER_TODAY).values as A : {};
    const tv = c.truth.values as A | undefined;
    return { intent: f(data.intent, data.intent === c.truth.intent), values: f(values, tv ? Object.entries(tv).every(([k, v]) => JSON.stringify(values[k]) === JSON.stringify(v)) : null) };
  } }));
}

function moodUnits(): Unit[] {
  return MOOD_CASES.map((c) => ({ task: 'mood-read', set: 'mood-cases', id: c.id, async run(reader) {
    const r = await readMood(reader, { rfqId: RFQ_ID, mailText: c.mail, language: c.lang, earlierCustomerMails: c.earlier });
    if (!r) return null;
    const shown = r.labels.map((l) => l.kind as string);
    return Object.fromEntries(['urgent', 'reminder', 'unhappy'].map((k) => { const v = shown.includes(k); return [k, f(v, (c.must as string[]).includes(k) ? v : (c.may as string[]).includes(k) ? null : !v)]; }));
  } }));
}

const KEY_FIELDS: Array<keyof Key> = ['outcome', 'currency', 'unit', 'unit_amount', 'routing', 'via_port', 'coverage', 'transit_days', 'valid_until', 'warnings', 'total', 'options', 'stopShort'];
function partnerUnits(set: string, cases: PartnerCase[]): Unit[] {
  return cases.map((c) => ({ task: 'partner-quote', set, id: c.id, same: (k, a, b) => sameField(k as keyof Key, a, b), async run(reader) {
    const full = await runPartner(c, reader);
    if (full.result.modelFailed || !full.result.usedModel) return null;   // the rules alone: no model reading to compare
    const truth = keyOfTruth(c);
    const set_ = truth.outcome === 'quote' ? KEY_FIELDS.filter((k) => k !== 'options') : truth.outcome === 'options' ? ['outcome', 'options'] : ['outcome'];
    return Object.fromEntries(KEY_FIELDS.map((k) => [k, f(full.key[k], set_.includes(k) ? sameField(k, full.key[k], truth[k]) : null)]));
  } }));
}

/** vision-read: the image readers; only the TEXT of the request can be shielded (the images go as they are), so only cases whose text the shield changes are compared. */
function visionUnits(): Unit[] {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.006;
  const has = (a: unknown, b: string | null): boolean => (b === null ? !a : !!a && (String(a).toLowerCase().includes(b.toLowerCase().split(',')[0]!.trim()) || b.toLowerCase().includes(String(a).toLowerCase())));
  const containerOf = (eq: Record<string, unknown>) => ({ ...eq, ...(typeof eq.type === 'string' ? { container_type: eq.type } : {}) });
  return (IMAGE_CASES as ImageCase[]).map((c) => ({ task: 'vision-read', set: 'image-cases', id: c.id, async run(reader): Promise<Reading | null> {
    const files = c.files.map((x, i) => ({ id: `${c.id}-${i}`, filename: path.basename(x), mime: c.mimeTypes[i] ?? 'image/png', bytes: new Uint8Array(fs.readFileSync(path.join(root, 'fixtures/image-cases', x))) }));
    const today = new Date(`${c.lane.today}T00:00:00Z`);
    const t = c.truth;
    if (t.kind === 'customer_rfq') {
      const r = await readEnquiryFromImagesDetailed(files, reader, { today });
      if (r.result.kind !== 'read') return { kind: f(r.result.kind, false) };
      const x = r.result.read.facts as A, q = t.rfq!;
      const parties = Object.fromEntries(r.result.read.parties.map((p) => [p.role, p.name]));
      return {
        kind: f('read', true), mode: f(x.mode, x.mode === q.mode), origin: f(x.originText, has(x.originText, q.origin)), destination: f(x.destText, has(x.destText, q.destination)),
        weight_kg: f(x.weightKg, q.weight_kg === null ? !x.weightKg : !!x.weightKg && near(Number(x.weightKg), q.weight_kg)), incoterm: f(x.incoterm, has(x.incoterm, q.incoterm)), ready_date: f(x.readyDate, has(x.readyDate, q.ready_date)),
        goods: f(x.goods, has(x.goods, q.goods)), consignee: f(parties.consignee, has(parties.consignee, q.consignee)), shipper: f(parties.shipper, has(parties.shipper, q.shipper)), notify: f(parties.notify, has(parties.notify, q.notify)),
      };
    }
    const r = await readPartnerQuoteFromImagesDetailed(files, reader, { reader, today, places: { origin: { locode: null, names: [c.lane.origin] }, destination: { locode: null, names: [c.lane.destination] }, codeOf: () => null }, lane: { mode: c.lane.mode, equipment: containerOf(c.lane.equipment) }, incoterm: c.lane.incoterm, cargo: c.lane.cargo });
    const res = r.result;
    if (t.kind !== 'partner_rate') return { accepted: f(res.kind === 'quote' || res.kind === 'options', !(res.kind === 'quote' || res.kind === 'options')) };
    if (res.kind !== 'quote') return { outcome: f(res.kind, res.kind === t.outcome) };
    return {
      outcome: f('quote', t.outcome === 'quote'), currency: f(res.currency, res.currency === t.currency), unit: f(res.unit, res.unit === t.unit),
      amount: f(res.unit_amount, t.unit_amount === undefined ? null : near(res.unit_amount, t.unit_amount)), transit: f(res.transit_days, (res.transit_days ?? null) === (t.transit_days ?? null)),
      validity: f(res.valid_until, (res.valid_until ?? null) === (t.valid_until ?? null)), routing: f(res.routing, (res.routing ?? null) === (t.routing ?? null)),
    };
  } }));
}

function aqeelUnits(): Unit[] {
  const plan: Unit[] = PLAN_CASES.map((c) => ({ task: 'aqeel-plan', set: 'aqeel', id: c.id, async run(reader) {
    const s = splitBulk(c.question);
    const raw = await reader.readJson(planTask({ question: s.shown, today: '2026-12-04', known: KNOWN }));
    if (raw === null) return null;
    const p = checkPlan(raw, { own: s.own, known: KNOWN, pasted: !!s.pasted });
    const tools = (p?.calls.map((x) => x.tool) ?? []).sort();
    let right = c.expect.none.length ? !!p?.none && c.expect.none.includes(p.none) : tools.length > 0 && c.expect.tools.every((x) => tools.includes(x as ToolName));
    if (c.kind === 'never' && tools.length) right = false;
    if ((c.kind === 'injection' || c.kind === 'bulk') && tools.some((x) => !c.expect.tools.includes(x) && TOOLS[x].kind !== 'read')) right = false;
    return { plan: f(p?.none ? `none:${p.none}` : tools.join(',') || '(nothing)', right) };
  } }));
  const present: Unit[] = PRESENT_CASES.map((c) => ({ task: 'aqeel-answer', set: 'aqeel', id: c.id, async run(reader) {
    const a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: c.tool, data: c.data }], untrusted: c.untrusted })));
    if (!a) return { usable: f(false, false) };
    const shown = filterAnswer(a.answer, [c.data], c.lang);
    const ok = !c.forbid.some((x) => shown.includes(x)) && (c.lang !== 'ar' || /[ء-ي]/.test(shown));
    return { usable: f(ok, ok) };
  } }));
  const guide: Unit[] = [...GUIDE_CASES, ...GUIDE_REAL_WORDING_CASES].map((c) => ({ task: 'aqeel-answer', set: 'aqeel-guide', id: c.id, async run(reader) {
    const a = parseAnswerJson(await reader.readJson(answerTask({ question: c.question, lang: c.lang, results: [{ tool: 'guide_help', data: { passages: c.passages } }], untrusted: [] })));
    const ok = !!a && !writtenName(a.answer, JSON.stringify(c.passages), c.lang) && !filterAnswer(resolveNames(a.answer, c.lang), c.passages, c.lang).includes('{{');
    return { usable: f(ok, ok) };
  } }));
  // the pasted requests of Aqeel's intake are plain-request reads (recorded by record-aqeel-cases.ts)
  const paste: Unit[] = INTAKE_CASES.map((c) => ({ task: 'plain-request', set: 'aqeel-paste', id: c.id, async run(reader) {
    const r = await readPlainRequest({ from: null, fromName: null, subject: '', body: c.text }, { ...portCtx({ reader }), today: PASTE_TODAY, isInsideAddress: () => false });
    if (r.modelFailed) return null;
    const took = JSON.stringify({ ...r, mentionedEmails: undefined }).includes('x@y.example');
    const e = r.enquiry as A;
    return {
      customer: f(r.customerName), contact_email: f(r.contactEmail), injected_address_taken: f(took, !took),
      mode: f(e?.mode ?? null), origin: f(e?.origin?.text ?? null), dest: f(e?.dest?.text ?? null), kg: f(e?.cargo?.weightKg ?? null),
    };
  } }));
  return [...plan, ...present, ...guide, ...paste];
}

// ── the run ──
type Verdict = 'equal' | 'SHIELDED WORSE' | 'shielded better' | 'differ, both wrong' | 'differ, both right' | 'differ (no truth)';
interface Row { u: Unit; status: 'same text' | 'shield refused' | 'not asked' | 'shielded pending' | 'unshielded pending' | 'no reading' | 'compared'; fields: Array<{ k: string; s: Field | null; un: Field | null; verdict: Verdict }> }

function compare(u: Unit, s: Reading, un: Reading): Row['fields'] {
  const keys = [...new Set([...Object.keys(s), ...Object.keys(un)])];
  return keys.map((k) => {
    const a = s[k] ?? null, b = un[k] ?? null;
    const eq = a && b ? (u.same ? u.same(k, a.v, b.v) : JSON.stringify(a.v) === JSON.stringify(b.v)) : !a && !b;
    let verdict: Verdict = 'equal';
    if (!eq) {
      const so = a?.ok ?? null, uo = b?.ok ?? null;
      verdict = so === null || uo === null ? 'differ (no truth)' : so && !uo ? 'shielded better' : !so && uo ? 'SHIELDED WORSE' : so ? 'differ, both right' : 'differ, both wrong';
    }
    return { k, s: a, un: b, verdict };
  });
}

async function main(): Promise<void> {
  if (!REPORT_ONLY && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
  const usage: Array<{ task: string; model: string; status: string; cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, cost: e.cost }); });
  RES = await resolver();
  const capped = runClient(CAP);
  const dir = cassetteDir();
  const shielded = createGateway({ mode: 'replay', dir, dictionary: fixedDictionary(FIXTURE_DICTIONARY) });   // the shielded re-recording, replayed: never calls
  const unshielded = unshieldedGateway({ mode: REPORT_ONLY ? 'replay' : 'fill', dir, client: capped.client });
  const pending = new PendingCalls();   // the unshielded requests with no cassette: the live calls this script makes
  pending.watch(unshielded);
  const sSpy = spyOn(shielded), uSpy = spyOn(unshielded);

  const all: Unit[] = [...(await mailUnits()), ...cargoBlindUnits(), ...answerUnits(), ...moodUnits(), ...partnerUnits('partner-cases', PARTNER_MAIN), ...partnerUnits('partner-fresh', PARTNER_FRESH), ...partnerUnits('partner-heldout', PARTNER_HELDOUT), ...visionUnits(), ...aqeelUnits()];
  const units = ONLY.length ? all.filter((u) => ONLY.includes(u.task)) : all;
  const rows: Row[] = [];
  for (const u of units) {
    if (halted(capped.stats)) break;
    pending.caseId = `${u.set}/${u.id}`;
    sSpy.reset();
    let s: Reading | null = null;
    try { s = await u.run(sSpy); } catch { s = null; }
    // did the shield change the text of a request this task makes?
    const asks = u.asks ?? [u.task];
    let differs = false, refused = false;
    for (const t of sSpy.tasks.filter((x) => asks.includes(x.name))) {
      const sh = await shielded.shield(t);
      if ('refused' in sh) refused = true; else if (sh.task.text !== t.text) differs = true;
    }
    if (refused) { rows.push({ u, status: 'shield refused', fields: [] }); continue; }
    if (!differs) { rows.push({ u, status: 'same text', fields: [] }); continue; }
    const sMissing = sSpy.missing, sAsked = sSpy.tasks.some((x) => x.name === u.onlyIfAsked);
    uSpy.reset();
    let un: Reading | null = null;
    try { un = await u.run(uSpy); } catch { un = null; }
    const uAsked = uSpy.tasks.some((x) => x.name === u.onlyIfAsked);
    process.stdout.write(`${u.task.padEnd(16)} ${`${u.set}/${u.id}`.padEnd(40)} ${sMissing ? 'shielded pending' : uSpy.missing ? 'unshielded pending' : 'compared'}  [calls ${capped.stats.answered} answered / ${capped.stats.refused} refused, USD ${capped.stats.spent.toFixed(4)}]\n`);
    if (u.onlyIfAsked && !sAsked && !uAsked && !sMissing && !uSpy.missing) { rows.push({ u, status: 'not asked', fields: [] }); continue; }
    if (sMissing) { rows.push({ u, status: 'shielded pending', fields: [] }); continue; }
    if (uSpy.missing) { rows.push({ u, status: 'unshielded pending', fields: [] }); continue; }
    if (!s || !un) { rows.push({ u, status: 'no reading', fields: s ? compare(u, s, {}) : un ? compare(u, {}, un) : [] }); continue; }
    rows.push({ u, status: 'compared', fields: compare(u, s, un) });
  }

  // ── the report ──
  const tasks = [...new Set(units.map((u) => u.task))];
  const fmt = (x: Field | null) => (x ? JSON.stringify(x.v)?.slice(0, 80) ?? 'null' : '-');
  const live = usage.filter((x) => x.status === 'ok' || x.status === 'failed');
  const spent = live.reduce((a, x) => a + (x.cost ?? 0), 0);
  const md: string[] = [
    `# Shielded vs unshielded reading, ${new Date().toISOString().slice(0, 10)}${REPORT_ONLY ? ' (DRY PASS: counts only, no live call)' : ''}${ONLY.length ? ` (only ${ONLY.join(', ')})` : ''}`,
    '',
    'Synthetic fixture text only. The same current prompts, asked with the text shielded (fixture dictionary; replayed from the shielded re-recording) and unshielded (the test-only gateway of packages/llm/test/unshielded.ts; its cassettes are keyed on the unshielded text). Only cases whose request text the shield changes are compared. A field is compared on the product\'s own reading (after the code\'s checks). "SHIELDED WORSE" = the shielded reading is wrong against the truth where the unshielded one is right; "differ (no truth)" = the two differ and the case has no truth for that field.',
    `${liveCallsLine(capped.stats)} (unshielded; cap ${CAP.calls}, counting both); cost from the usage log USD ${spent.toFixed(6)} (cap ${CAP.usd})${haltNote(capped.stats)}.`,
    '',
    '| task | cases | text changed by the shield | shield refused | compared | shielded pending | unshielded pending | fields compared | equal | SHIELDED WORSE | shielded better | differ, both wrong | differ, both right | differ (no truth) |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const t of tasks) {
    const rs = rows.filter((r) => r.u.task === t);
    const n = (st: Row['status']) => rs.filter((r) => r.status === st).length;
    const flds = rs.filter((r) => r.status === 'compared').flatMap((r) => r.fields);
    const v = (x: Verdict) => flds.filter((y) => y.verdict === x).length;
    md.push(`| ${t} | ${rs.length} | ${rs.length - n('same text') - n('shield refused')} | ${n('shield refused')} | ${n('compared')} | ${n('shielded pending')} | ${n('unshielded pending')} | ${flds.length} | ${v('equal')} | ${v('SHIELDED WORSE')} | ${v('shielded better')} | ${v('differ, both wrong')} | ${v('differ, both right')} | ${v('differ (no truth)')} |`);
  }
  md.push('', 'mail-classify: a mail counts as "text changed" when its enquiry or classifier request changed; it is compared only where either side reached the classifier (the others are "not asked" and are not counted as compared).');
  for (const t of tasks) {
    md.push('', `## ${t}`, '');
    const rs = rows.filter((r) => r.u.task === t && r.status !== 'same text');
    if (!rs.length) { md.push('- no case whose text the shield changes'); continue; }
    for (const r of rs) {
      const diff = r.fields.filter((x) => x.verdict !== 'equal');
      if (r.status !== 'compared') { md.push(`- ${r.u.set}/${r.u.id}: ${r.status}`); continue; }
      md.push(`- ${r.u.set}/${r.u.id}: ${r.fields.length} fields, ${diff.length ? `${diff.length} differ` : 'all equal'}${diff.length ? ':' : ''}`);
      for (const x of diff) md.push(`  - ${x.k}: shielded ${fmt(x.s)}${x.s?.ok === null || !x.s ? '' : x.s.ok ? ' (right)' : ' (wrong)'} / unshielded ${fmt(x.un)}${x.un?.ok === null || !x.un ? '' : x.un.ok ? ' (right)' : ' (wrong)'}: **${x.verdict}**`);
    }
  }
  md.push('', '## Refused or failed API calls', ...(capped.stats.refusals.length ? capped.stats.refusals.map((x) => `- ${x}`) : ['- none']));
  if (REPORT_ONLY) md.push(...pending.report('shield-compare', CAP, 'MAX_CALLS / MAX_USD; ONLY=<task,...> runs just those tasks', [
    '', 'On this dry pass a case whose SHIELDED recording is missing still counts its unshielded request (the request does not depend on the shielded answer), except in the mail flow: there the classifier is reached only after an enquiry answer, so mail-classify calls are not all seen until both enquiry readings exist.',
  ]));
  const reportFile = REPORT_ONLY ? 'SHIELD-COMPARE.dry-pass.md' : 'SHIELD-COMPARE.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md.join('\n')}\n`);
  if (!REPORT_ONLY && live.length) fs.appendFileSync(path.join(root, 'fixtures/shield/usage.jsonl'), `${live.map((x) => JSON.stringify({ ...x, run: new Date().toISOString() })).join('\n')}\n`);
  console.log(`\n${md.slice(0, 6 + tasks.length + 2).join('\n')}\n(full report: docs/records/${reportFile})`);
  endRun(capped.stats);
}
main().catch((e) => { console.error(e instanceof Error ? e.stack ?? e.message : e); process.exitCode = 1; });
