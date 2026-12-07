// THE MODEL RECORDING RUN. Calls the live model on SYNTHETIC mail (fixtures/mail-cases) for every reader, writes the cassettes, and reports.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-cases.ts            (the key is read from .env; it is never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-cases.ts            (dry pass: replay only, no key, no call; writes ONLY docs/records/MODEL-RECORDING-RUN.dry-pass.md, with the live calls a run would make now)
// Hard cap: 150 calls or USD 0.50 by default (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. Cassettes hold only the synthetic text, never a customer's.
// For every case: the rules alone, then the model (asked directly), then the whole flow with the model (the classifier for a card). Differences are listed, with which side matched a person's reading (truth).
import fs from 'node:fs';
import path from 'node:path';
import { createPool } from '../../packages/db/src/index.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { PortResolver, type PortRow } from '../../packages/kernel/src/index.ts';
import { PORT_ROW_SQL } from '../../packages/kernel/src/ports/ports.ts';
import { STARTER_ALIASES } from '../../packages/kernel/src/ports/starter-aliases.ts';
import { fullKey } from '../../packages/kernel/src/ports/port-resolver.ts';
import { createGateway, fixedDictionary, setUsageSink, cassetteDir } from '../../packages/llm/src/index.ts';
import { emptyCapStats, type CapStats } from '../../packages/llm/src/record.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { resolvePlace, askModel, ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText, groundModel, parseModel, PLAIN_REQUEST_INSTRUCTIONS, PLAIN_REQUEST_SCHEMA, parsePlain, plainModelText, squash } from '../../packages/intake/src/read/index.ts';
import { CASES, TODAY, type Case, type Truth } from '../../fixtures/mail-cases/index.ts';
import { runCase, type Outcome } from '../../fixtures/mail-cases/run.ts';

loadEnv();
dropKeyOnDryPass();
const CAP = capOf({ calls: 150, usd: 0.5 });
const CAP_CALLS = CAP.calls, CAP_USD = CAP.usd;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
let cap: CapStats = emptyCapStats();

async function resolver(): Promise<PortResolver> {
  const pool = createPool(process.env.DATABASE_OWNER_URL);
  const rows = (await pool.query(PORT_ROW_SQL)).rows as PortRow[];
  await pool.end();
  return new PortResolver(rows, new Map(STARTER_ALIASES.map((a) => [fullKey(a.written), a.locode]))).withHome('QA');
}

// ── comparing a reading with a person's ──
type Facts = { mode?: string; origin?: string; dest?: string; count?: number; kg?: number; cbm?: number; incoterm?: string; ready?: string };
const KEYS: Array<keyof Facts> = ['mode', 'origin', 'dest', 'count', 'kg', 'cbm', 'incoterm', 'ready'];
let RES: PortResolver | null = null;
const code = (t: string, mode: string | undefined) => { const r = resolvePlace(RES!, t, (mode ?? null) as never); return r.status === 'known' ? r.code : null; };
const same = (k: keyof Facts, a: unknown, b: unknown, mode?: string): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.005);
  if (squash(String(a)) === squash(String(b))) return true;
  if ((k === 'origin' || k === 'dest') && RES) { const x = code(String(a), mode), y = code(String(b), mode); return !!x && x === y; }   // the same place written in another script
  return false;
};
function factsOfRead(r: NonNullable<Outcome['read']>): Facts {
  const eq = r.equipment as Record<string, number>;
  return { mode: r.mode ?? undefined, origin: r.origin.text || undefined, dest: r.dest.text || undefined, count: eq.count ?? eq.trucks ?? eq.pallets, kg: r.cargo.weightKg ?? undefined, cbm: r.cargo.volumeCbm ?? undefined, incoterm: r.cargo.incoterm ?? undefined, ready: r.cargo.readyDate ?? undefined };
}
function factsOfGrounded(g: ReturnType<typeof groundModel>): Facts {
  return { mode: g.mode, origin: g.originText, dest: g.destText, count: g.containerCount ?? g.trucks ?? g.pallets, kg: g.weightKg, cbm: g.volumeCbm, incoterm: g.incoterm, ready: g.readyDate };
}

/**
 * The classifier is asked only when the enquiry reader did not read an RFQ, so on a dry pass (no new enquiry answer) it is reached only where the rules alone send the mail there.
 * The last recorded flow (fixtures/mail-cases/observed.json) says where it went: a kind is set only by the classifier.
 */
function classifierNote(): string[] {
  const f = path.join(root, 'fixtures/mail-cases/observed.json');
  if (!fs.existsSync(f)) return [];
  const o = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, { withModel: { kind: string | null } | null }>;
  const ids = Object.entries(o).filter(([, v]) => v.withModel?.kind).map(([k]) => k);
  return ['', `mail-classify follows the enquiry answers, so its row above is not exact: on a dry pass the enquiry request finds no cassette, the flow falls back to the rules, and the classifier is reached wherever the rules alone send the mail to it. A live run asks it only where the new enquiry answer does not read an RFQ. In the last recorded flow (observed.json) the classifier was asked in ${ids.length} cases (${ids.join(', ') || 'none'}).`];
}

async function main(): Promise<void> {
  const reportOnly = REPORT_ONLY;   // replays the cassettes already recorded: no key, no call, no cost
  if (!reportOnly && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed). Nothing was called.'); process.exitCode = 2; return; }
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const res = await resolver(); RES = res;
  const capped = runClient(CAP);
  const client = capped.client; cap = capped.stats;
  const dir = cassetteDir();
  const recorder = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client, dir });   // direct calls: the model is asked about EVERY case, rules complete or not
  const flow = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client, dir });         // the product's own path: replays what was just recorded, calls only for the classifier
  const pending = new PendingCalls();   // dry pass: the requests with no cassette (what a live run would call)
  if (reportOnly) { pending.watch(recorder); pending.watch(flow); }

  const results: Array<{ c: Case; rules: Outcome; withModel: Outcome | null; modelFacts: Facts | null; modelDropped: string[]; modelSaidEnquiry: boolean | null; modelFailed: boolean }> = [];
  for (const c of CASES) {
    if (halted(cap)) break;
    pending.caseId = c.id;
    const rules = await runCase(c, { reader: null, resolver: res });
    let withModel: Outcome | null = null, modelFacts: Facts | null = null, modelFailed = false, modelSaid: boolean | null = null; let dropped: string[] = [];
    if (rules.outcome !== 'noise') {
      // 1. the model, asked directly, same text as the product sends
      const mt = rules.modelText!;
      const text = `${mt.mail.subject}\n${mt.mail.body.slice(0, 8000)}`;
      const before = recorder.failures;
      const ctx = { reader: recorder, today: TODAY };
      if (mt.task === 'enquiry') {
        const { data, failed } = await askModel('enquiry', ENQUIRY_INSTRUCTIONS, ENQUIRY_SCHEMA, enquiryModelText(mt.mail), ctx, parseModel);
        modelFailed = failed || recorder.failures > before;
        if (data) { const g = groundModel(data, text, TODAY); modelFacts = factsOfGrounded(g); modelSaid = data.is_enquiry; dropped = ['origin', 'destination', 'goods', 'weight_kg', 'volume_cbm', 'incoterm', 'container_count', 'trucks', 'pallets', 'ready_date', 'needed_by'].filter((f) => { const v = (data as Record<string, unknown>)[f]; const gk: Record<string, keyof typeof g> = { origin: 'originText', destination: 'destText', goods: 'goods', weight_kg: 'weightKg', volume_cbm: 'volumeCbm', incoterm: 'incoterm', container_count: 'containerCount', trucks: 'trucks', pallets: 'pallets', ready_date: 'readyDate', needed_by: 'neededBy' }; return !!v && g[gk[f]!] === undefined; }).map((f) => `${f}=${JSON.stringify((data as Record<string, unknown>)[f])}`); }
      } else {
        const { data, failed } = await askModel('plain-request', PLAIN_REQUEST_INSTRUCTIONS, PLAIN_REQUEST_SCHEMA, plainModelText(mt.mail), ctx, parsePlain);
        modelFailed = failed || recorder.failures > before;
        if (data) { const g = groundModel(data, text, TODAY); modelFacts = factsOfGrounded(g); modelSaid = data.is_enquiry; }
      }
      // 2. the product's whole path with the model (replays the cassette just written; the classifier is called live for a card)
      withModel = await runCase(c, { reader: flow, resolver: res });
    }
    results.push({ c, rules, withModel, modelFacts, modelDropped: dropped, modelSaidEnquiry: modelSaid, modelFailed });
    process.stdout.write(`${c.id.padEnd(20)} rules=${rules.outcome.padEnd(5)} model=${(withModel?.outcome ?? '-').padEnd(5)} truth=${c.truth.outcome}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }

  // ── the report ──
  const lines: string[] = [];
  const diffs: string[] = [];
  const outcomeLine = (o: Outcome | null) => (o ? `${o.outcome}${o.label ? ' (probably not an RFQ)' : ''}${o.kind ? ` [${o.kind}]` : ''}` : 'not asked');
  const stats = { cases: results.length, rulesRight: 0, finalRight: 0, outcomeDiff: 0 };
  for (const r of results) {
    const t = r.c.truth;
    const final = r.withModel ?? r.rules;
    const outOk = (o: Outcome) => o.outcome === t.outcome && (t.label ? o.label === t.label : true) && (!t.kind || o.kind === t.kind || o.outcome === 'rfq');
    if (outOk(r.rules)) stats.rulesRight++;
    if (outOk(final)) stats.finalRight++;
    const rowDiffs: string[] = [];
    if (r.withModel && outcomeLine(r.rules) !== outcomeLine(r.withModel)) { stats.outcomeDiff++; rowDiffs.push(`outcome: rules ${outcomeLine(r.rules)} / with model ${outcomeLine(r.withModel)} / truth ${t.outcome}${t.label ? ' (probably not an RFQ)' : ''}: ${outOk(r.withModel) && !outOk(r.rules) ? 'MODEL right' : outOk(r.rules) && !outOk(r.withModel) ? 'RULES right' : 'both wrong'}`); }
    else if (!outOk(final)) rowDiffs.push(`outcome: rules ${outcomeLine(r.rules)} / with model ${outcomeLine(r.withModel)} / truth ${t.outcome}${t.label ? ' (probably not an RFQ)' : ''}: both wrong`);
    if (r.rules.read && r.modelFacts) {
      const rf = factsOfRead(r.rules.read);
      for (const k of KEYS) {
        const tv = t[k as keyof Truth], rv = rf[k], mv = r.modelFacts[k];
        if (rv !== undefined && mv !== undefined && !same(k, rv, mv, t.mode)) rowDiffs.push(`${k}: rules "${rv}" / model "${mv}"${tv !== undefined ? ` / truth "${tv}": ${same(k, mv, tv, t.mode) ? 'MODEL right' : same(k, rv, tv, t.mode) ? 'RULES right' : 'both wrong'}` : ' / no truth set'}`);
        else if (tv !== undefined && rv === undefined && mv !== undefined) rowDiffs.push(`${k}: rules read nothing / model "${mv}" / truth "${tv}": ${same(k, mv, tv, t.mode) ? 'MODEL right (it filled a gap)' : 'model WRONG'}`);
        else if (tv !== undefined && rv === undefined && mv === undefined) rowDiffs.push(`${k}: NEITHER read it (truth "${tv}")`);
        else if (tv !== undefined && rv !== undefined && mv === undefined && !same(k, rv, tv, t.mode)) rowDiffs.push(`${k}: rules "${rv}" (wrong; truth "${tv}") / model read nothing`);
      }
    }
    if (r.modelDropped.length) rowDiffs.push(`model values NOT in the mail (dropped by the check): ${r.modelDropped.join(', ')}`);
    if (r.modelSaidEnquiry === false) rowDiffs.push(`the model said "not an enquiry" (truth: ${t.outcome})`);
    if (r.modelFailed) rowDiffs.push('the model call FAILED (rules stand)');
    if (r.withModel?.ungrounded.length) rowDiffs.push(`classifier promotion refused: values not in the mail: ${r.withModel.ungrounded.join(', ')}`);
    lines.push(`| ${r.c.id} | ${r.c.group} | ${t.outcome}${t.label ? '+label' : ''} | ${outcomeLine(r.rules)} | ${outcomeLine(r.withModel)} | ${rowDiffs.length ? rowDiffs.length : 'agree'} |`);
    for (const d of rowDiffs) diffs.push(`- **${r.c.id}** (${r.c.group}) ${d}`);
  }
  const total = usage.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => total.reduce((a, u) => a + (f(u) ?? 0), 0);
  const byTask: Record<string, { n: number; cost: number }> = {};
  for (const u of usage) { const x = (byTask[`${u.task} (${u.model})`] ??= { n: 0, cost: 0 }); if (u.status === 'ok' || u.status === 'failed') { x.n++; x.cost += u.cost ?? 0; } }
  const md = [
    `# Model recording run, ${new Date().toISOString().slice(0, 10)}${reportOnly ? ' (DRY PASS: replay only, no live call)' : ''}`,
    '',
    `Synthetic mail only (fixtures/mail-cases). ${stats.cases} cases. ${liveCallsLine(cap)} (cap ${CAP_CALLS}, counting both); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (cap ${CAP_USD})${haltNote(cap)}.`,
    `Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out. Failed reads in the usage log (refused calls, and requests the cap or a stop turned away unsent): ${usage.filter((u) => u.status === 'failed').length}.`,
    '',
    '## Per task', ...Object.entries(byTask).map(([k, v]) => `- ${k}: ${v.n} calls, USD ${v.cost.toFixed(6)}`),
    '',
    `## Outcomes: rules alone matched a person's reading in ${stats.rulesRight} of ${stats.cases}; the whole flow with the model in ${stats.finalRight} of ${stats.cases}; the outcome differed between the two in ${stats.outcomeDiff}.`,
    '',
    '| case | group | truth | rules alone | with model | differences |', '|---|---|---|---|---|---|', ...lines,
    '', '## Every difference', ...diffs,
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(reportOnly ? pending.report('record-cases', CAP, 'MAX_CALLS / MAX_USD', classifierNote()) : []),
  ].join('\n');
  fs.mkdirSync(path.join(root, 'docs/records'), { recursive: true });
  // a dry pass writes ONLY its own report: never the live run's report, the usage log or observed.json
  const reportFile = reportOnly ? 'MODEL-RECORDING-RUN.dry-pass.md' : 'MODEL-RECORDING-RUN.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md}\n`);
  if (!reportOnly) {
    if (usage.length) fs.appendFileSync(path.join(root, 'fixtures/mail-cases/usage.jsonl'), `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n`);
    // what the flow did, so the replay test can hold it still
    const observed = Object.fromEntries(results.map((r) => { return [r.c.id, { rules: { outcome: r.rules.outcome }, withModel: r.withModel ? { outcome: r.withModel.outcome, label: r.withModel.label, kind: r.withModel.kind, readBy: r.withModel.readBy } : null }]; }));
    // not after a refusal: a run cut short would drop the cases it did not reach from observed.json (the replay test holds it)
    if (!cap.stopped) fs.writeFileSync(path.join(root, 'fixtures/mail-cases/observed.json'), `${JSON.stringify(observed, null, 2)}\n`);
  }
  console.log(`\n${md.split('\n').slice(0, 14).join('\n')}\n(full report: docs/records/${reportFile})`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
