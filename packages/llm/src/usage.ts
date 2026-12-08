import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { withTenant, type Db } from '@spot/db';
import { costOf } from './prices.ts';

/**
 * Usage logging. Every model call, live or replayed, is written to llm_usage through an installed sink: task, model, status, tokens, cost. NEVER the text of the mail.
 * A call made with no sink installed is REFUSED before anything else happens (so no model call can go unrecorded).
 * The tenant comes from the context (runWithUsage). A call with no tenant (a script, an evaluation) cannot go to the table (row-level security); it goes to LLM_USAGE_LOG if set.
 */
export interface UsageEntry {
  at: Date;
  tenantId: string | null;
  /** The person who asked (Aqeel: the daily cap counts it); null for the automation. */
  userId?: string | null;
  /** The RFQ the call was made for, when there is one (runWithUsage({ rfqId })). */
  rfqId?: string | null;
  task: string;
  model: string;
  status: 'ok' | 'failed' | 'replayed';
  inputTokens: number | null;
  outputTokens: number | null;
  /** Prompt-cache tokens the API reported (round 3.3, P12): written to and read from the cache. Null when not reported (a replay, a failed call). */
  cacheCreationTokens?: number | null;
  cacheReadTokens?: number | null;
  cost: number | null;
  currency: string;
  /** Round 4.1 (decision 70): for a call with images, the kinds and counts blacked out by the local reading step ({} when nothing was); null for a call with no image. Never the text. */
  blackedOut?: Partial<Record<string, number>> | null;
}
export type UsageSink = (e: UsageEntry) => void | Promise<void>;
export class UsageSinkMissing extends Error {
  constructor() { super('A model call was refused: no usage sink is installed, so it could not be recorded (call installUsageSink(db) at start-up).'); }
}

let sink: UsageSink | null = null;
export const setUsageSink = (s: UsageSink | null): void => { sink = s; };
export const hasUsageSink = (): boolean => sink !== null;
/** Throws UsageSinkMissing when no sink is installed. Called before every call, whatever the mode. */
export function requireUsageSink(): void { if (!sink) throw new UsageSinkMissing(); }

interface Ctx { tenantId?: string | null; userId?: string | null; rfqId?: string | null; /** round 4.1: set by the gateway around one call */ blackedOut?: Partial<Record<string, number>> | null }
const als = new AsyncLocalStorage<Ctx>();
/** Runs fn with the company every model call inside it is recorded against. */
export const runWithUsage = <T>(ctx: Ctx, fn: () => T): T => als.run({ ...als.getStore(), ...ctx }, fn);
export const currentTenant = (): string | null => als.getStore()?.tenantId ?? null;

/** Records one call. Refused when no sink is installed; a sink that fails fails the call. */
export async function recordUsage(e: { task: string; model: string; status: UsageEntry['status']; input?: number | null; output?: number | null; cacheWrite?: number | null; cacheRead?: number | null; tenantId?: string | null }, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!sink) throw new UsageSinkMissing();
  const known = e.input != null && e.output != null;
  // a replay costs nothing; a failed call has no known cost; an unpriced model has cost null
  const priced = e.status === 'replayed' ? { cost: 0, currency: 'USD' } : known && e.status === 'ok' ? costOf(e.model, { input: e.input!, output: e.output!, cacheWrite: e.cacheWrite ?? 0, cacheRead: e.cacheRead ?? 0 }, env) : { cost: null, currency: null };
  await sink({
    at: new Date(), tenantId: e.tenantId === undefined ? currentTenant() : e.tenantId, userId: als.getStore()?.userId ?? null, rfqId: als.getStore()?.rfqId ?? null, task: e.task, model: e.model, status: e.status,
    inputTokens: e.input ?? null, outputTokens: e.output ?? null, cacheCreationTokens: e.cacheWrite ?? null, cacheReadTokens: e.cacheRead ?? null, cost: priced.cost, currency: priced.currency ?? 'USD',
    blackedOut: als.getStore()?.blackedOut ?? null,
  });
}

/** The blacked-out counts as stored: class names (placeholder classes, upper-case words) to whole counts; anything else is dropped, so no text can ride in this column. */
export function blackedOutJson(b: UsageEntry['blackedOut']): string | null {
  if (!b) return null;
  const clean: Record<string, number> = {};
  for (const [k, n] of Object.entries(b)) if (/^[A-Z][A-Z_]{0,40}$/.test(k) && Number.isInteger(n) && n! >= 0 && n! < 10_000) clean[k] = n!;
  return JSON.stringify(clean);
}

/** One line per call, no text: for runs with no company. */
const fileSink: UsageSink = (e) => {
  if (process.env.LLM_USAGE_LOG) fs.appendFileSync(process.env.LLM_USAGE_LOG, `${JSON.stringify({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cacheWrite: e.cacheCreationTokens ?? null, cacheRead: e.cacheReadTokens ?? null, cost: e.cost, currency: e.currency, ...(e.blackedOut ? { blackedOut: e.blackedOut } : {}) })}\n`);
};

/** The sink for the API and the worker: a call for a company is written to llm_usage; one with no company goes to LLM_USAGE_LOG. */
export function installUsageSink(db: Db): void {
  setUsageSink(async (e) => {
    if (!e.tenantId) return fileSink(e);
    await withTenant(db, e.tenantId, (tx) => tx.query(
      `INSERT INTO llm_usage (tenant_id, task, model, status, input_tokens, output_tokens, cost, currency, at, user_id, rfq_id, cache_creation_input_tokens, cache_read_input_tokens, blacked_out) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [e.task.slice(0, 120), e.model, e.status, e.inputTokens, e.outputTokens, e.cost, e.currency, e.at, e.userId ?? null, e.rfqId ?? null, e.cacheCreationTokens ?? null, e.cacheReadTokens ?? null, blackedOutJson(e.blackedOut)]));
  });
}
