// Shared by the recording scripts (round 3.3): the cap (each script's default, replaced by MAX_CALLS / MAX_USD), the client of a run (on a dry pass one that can never call),
// and the dry-pass count of the live calls a recording run would make now (a request whose cassette is missing for its SHIELDED text, counted once per cassette key).
// A dry pass (REPORT_ONLY=1) replays only: it reads no key (the key is removed from the environment if loadEnv put it there), calls nothing and writes only its *.dry-pass.md.
import fs from 'node:fs';
import path from 'node:path';
import type { JsonTask } from '../../../packages/kernel/src/index.ts';
import { createGateway, fixedDictionary, HAIKU, isTask, modelFor, type ShieldedReader } from '../../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../../fixtures/shield/dictionary.ts';
import { preflightTask } from './preflight-task.ts';
import { anthropicClient, cappedClient, emptyCapStats, type CapStats, type MessagesCreate } from '../../../packages/llm/src/record.ts';

export const REPORT_ONLY = process.env.REPORT_ONLY === '1';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');

/** Call after loadEnv on a dry pass: the key and the record switch leave the environment, so nothing below can reach the model. */
export function dropKeyOnDryPass(): void {
  if (!REPORT_ONLY) return;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SPOT_RECORD;
}

export interface Cap { calls: number; usd: number }
/** The script's default cap, replaced by MAX_CALLS and / or MAX_USD when set (a number, 0 or more). A bad value is refused, never silently ignored. */
export function capOf(def: Cap, env: NodeJS.ProcessEnv = process.env): Cap {
  const read = (name: 'MAX_CALLS' | 'MAX_USD'): number | null => {
    const v = env[name]?.trim();
    if (!v) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name}=${v} is not a number of 0 or more`);
    return n;
  };
  return { calls: read('MAX_CALLS') ?? def.calls, usd: read('MAX_USD') ?? def.usd };
}

export class DryPassNoCall extends Error {}
/** A client that never calls: every request fails. What a dry pass hands the gateway, so even a mistake in a script cannot reach the model. */
export const dryClient: MessagesCreate = { beta: { messages: { create: async () => { throw new DryPassNoCall('dry pass: no live call'); } } } };

/**
 * The client of a run: the dry client on a dry pass, else the real client under the cap, which STOPS AT THE FIRST PROVIDER REFUSAL (stopOnRefusal: a 400 such as
 * "credit balance too low", 401, 403, 404, or a 5xx the SDK's retries did not cure). `real` replaces the Anthropic client (a fake in the unit tests).
 */
export function runClient(cap: Cap, real?: MessagesCreate): { client: MessagesCreate; stats: CapStats } {
  if (REPORT_ONLY && !real) return { client: dryClient, stats: emptyCapStats() };
  return cappedClient(real ?? anthropicClient(process.env.ANTHROPIC_API_KEY ?? ''), { maxCalls: cap.calls, maxUsd: cap.usd }, { stopOnRefusal: true });
}

/** True once the run must end: the cap is reached or the provider refused a call. Every script's loop ends on it. */
export const halted = (s: CapStats): boolean => s.capHit || s.stopped !== null;

/** The report's count of live calls, from what the provider did (never from the attempts): "Live calls: N answered, M refused/failed". */
export const liveCallsLine = (s: CapStats): string => `Live calls: ${s.answered} answered, ${s.refused} refused/failed`;

/** What the report says when the run ended early (empty when it did not). */
export const haltNote = (s: CapStats): string =>
  s.stopped ? ` **PROVIDER REFUSED (${s.stopped}): the run stopped at the first refusal; the cases after it were not run**` : s.capHit ? ' **CAP REACHED: the run stopped early**' : '';

/** Exit code 5: the provider refused a call. */
export const EXIT_REFUSED = 5;
/** Exit code 3: the cap was reached. */
export const EXIT_CAP = 3;

/** Call last, after the report and the usage log are written: says how the run ended and sets a non-zero exit code when it ended early. True when it did. */
export function endRun(s: CapStats, log: (line: string) => void = (l) => console.error(l)): boolean {
  if (s.stopped) {
    log(`RUN STOPPED: the provider refused a call (${s.stopped}). ${liveCallsLine(s)}. What was recorded before the refusal is kept. Run the pre-flight (tools/scripts/preflight.ts) before trying again.`);
    process.exitCode = EXIT_REFUSED;
    return true;
  }
  if (s.capHit) { process.exitCode = EXIT_CAP; return true; }
  return false;
}

/**
 * USD per call by task and model, averaged over every ok call in the usage logs of the earlier recording runs (fixtures/<set>/usage.jsonl, the API's own token counts priced by
 * packages/llm/src/prices.ts). vision-read has no usage log: its average is from docs/records/IMAGE-RECORDING-RUN.md and RUN2.md (USD 0.8767 over 40 Sonnet calls).
 */
export function perCallUsd(): Map<string, { usd: number; from: string }> {
  const out = new Map<string, { usd: number; from: string }>();
  const sums = new Map<string, { n: number; usd: number }>();
  for (const set of fs.readdirSync(path.join(root, 'fixtures'))) {
    const f = path.join(root, 'fixtures', set, 'usage.jsonl');
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const u = JSON.parse(line) as { task: string; model: string; status: string; cost: number | null };
      if (u.status !== 'ok' || u.cost == null) continue;
      const s = sums.get(`${u.task} ${u.model}`) ?? { n: 0, usd: 0 };
      s.n++; s.usd += u.cost;
      sums.set(`${u.task} ${u.model}`, s);
    }
  }
  for (const [k, s] of sums) out.set(k, { usd: s.usd / s.n, from: `${s.n} earlier calls (usage logs)` });
  if (!out.has('vision-read claude-sonnet-5-5')) out.set('vision-read claude-sonnet-5-5', { usd: 0.8767 / 40, from: '40 earlier calls (IMAGE-RECORDING-RUN.md, RUN2.md)' });
  return out;
}

export interface PendingRow { task: string; model: string; calls: number; cases: number; maxPerCase: number; usdPerCall: number | null; usd: number | null; from: string }

/**
 * Counts, on a dry pass, the requests a recording run would send to the model now: a request whose cassette (keyed on the shielded text, the current prompt and the model) is
 * missing. One count per cassette key, so a request the direct ask and the flow both make counts once, as the live run (which writes it on the first) makes it once.
 * A request the shield refuses is not counted: the model would not be asked.
 */
export class PendingCalls {
  /** The case being run (set by the script), so the report can say how many calls each case makes. */
  caseId = '';
  private readonly byFile = new Map<string, { task: string; model: string; cases: Set<string> }>();

  /** Wraps a gateway: every request is looked up before it is sent. */
  watch<T extends ShieldedReader>(gw: T): T {
    const read = gw.readJson.bind(gw);
    gw.readJson = async (t: JsonTask) => { await this.note(gw, t); return read(t); };
    return gw;
  }

  /** Notes one request (also for a script that decides from the cassette itself and never sends it on a dry pass). */
  async note(gw: ShieldedReader, t: JsonTask, caseId = this.caseId): Promise<boolean> {
    const f = await gw.cassetteFileOf(t);
    if (!f || fs.existsSync(f)) return false;
    const e = this.byFile.get(f) ?? { task: t.name, model: isTask(t.name) ? modelFor(t.name) : HAIKU, cases: new Set<string>() };
    e.cases.add(caseId);
    this.byFile.set(f, e);
    return true;
  }

  get total(): number { return this.byFile.size; }

  rows(): PendingRow[] {
    const prices = perCallUsd();
    const by = new Map<string, { task: string; model: string; calls: number; perCase: Map<string, number> }>();
    for (const e of this.byFile.values()) {
      const k = `${e.task} ${e.model}`;
      const r = by.get(k) ?? { task: e.task, model: e.model, calls: 0, perCase: new Map<string, number>() };
      r.calls++;
      for (const c of e.cases) r.perCase.set(c, (r.perCase.get(c) ?? 0) + 1);
      by.set(k, r);
    }
    return [...by.values()].map((r) => {
      const p = prices.get(`${r.task} ${r.model}`) ?? null;
      return { task: r.task, model: r.model, calls: r.calls, cases: r.perCase.size, maxPerCase: Math.max(0, ...r.perCase.values()), usdPerCall: p?.usd ?? null, usd: p ? p.usd * r.calls : null, from: p?.from ?? 'no earlier call: no estimate' };
    }).sort((a, b) => a.task.localeCompare(b.task));
  }

  /** The dry-pass section of a report, and one machine-readable line on stdout (DRY-PASS-CALLS) for a summary over all scripts. */
  report(script: string, cap: Cap, capFlags: string, extra: string[] = []): string[] {
    const rows = this.rows();
    const usd = rows.reduce((a, r) => a + (r.usd ?? 0), 0);
    console.log(`DRY-PASS-CALLS ${JSON.stringify({ script, total: this.total, usd: Math.round(usd * 1e6) / 1e6, cap, rows })}`);
    return [
      '', '## Live calls a recording run would make now (dry pass: counted, not made)',
      `Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **${this.total}**, expected about **USD ${usd.toFixed(4)}** at the earlier runs' average cost per call.`,
      `This script's cap: ${cap.calls} calls or USD ${cap.usd} (${capFlags}). ${this.total > cap.calls ? `**The cap is lower than the calls needed: raise it (MAX_CALLS) for one full run.**` : 'The cap covers the calls needed.'}`,
      '',
      '| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |', '|---|---|---|---|---|---|---|---|',
      ...(rows.length ? rows.map((r) => `| ${r.task} | ${r.model} | ${r.calls} | ${r.cases} | ${r.maxPerCase} | ${r.usdPerCall === null ? '-' : r.usdPerCall.toFixed(6)} | ${r.usd === null ? '-' : r.usd.toFixed(4)} | ${r.from} |`) : ['| (none) | | 0 | 0 | 0 | | 0 | |']),
      ...extra,
    ];
  }
}

/** The pre-flight's cap: one call, USD 0.01. */
export const PREFLIGHT_CAP: Cap = { calls: 1, usd: 0.01 };

/**
 * The pre-flight (tools/scripts/preflight.ts): ONE tiny Haiku call through the same capped client and the same gateway as a recording run ('live' mode: nothing is written),
 * so it fails exactly as a recording would. "PREFLIGHT OK" when the provider answered; "PREFLIGHT REFUSED: <status> <error type>" when it refused (never the key).
 */
export async function preflight(real: MessagesCreate): Promise<{ ok: boolean; line: string; stats: CapStats }> {
  const run = runClient(PREFLIGHT_CAP, real);
  const gw = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'live', model: HAIKU, client: run.client, dir: path.join(root, 'fixtures/llm-cassettes') });
  const answer = await gw.readJson(preflightTask());
  const s = run.stats;
  if (s.refused || s.stopped) return { ok: false, line: `PREFLIGHT REFUSED: ${s.stopped ?? 'unknown'}`, stats: s };
  if (!s.answered) return { ok: false, line: 'PREFLIGHT REFUSED: no-status not-sent (the gateway did not send the call)', stats: s };
  return { ok: true, line: `PREFLIGHT OK (${HAIKU} answered${answer === null ? ', with no usable JSON: the provider accepts calls' : ''})`, stats: s };
}
