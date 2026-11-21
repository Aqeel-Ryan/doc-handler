import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';

/**
 * Usage logging, enforced INSIDE the LLM port. Every client that talks to a model is built by anthropicClient (vertex.ts), and its fetch is wrapped here: a request to a model is REFUSED
 * unless a usage sink is installed, and every answer is recorded (model, task, tokens, tenant, cost) before the caller sees it. So no model call can happen without a usage record.
 * The tenant and the task come from the context (runWithUsage / tracked). Cost is computed only from prices the owner supplies in LLM_PRICES (JSON, per million tokens:
 * {"claude-haiku-5-5":{"in":1,"out":5,"currency":"USD"}}); without a price the cost is null, never invented.
 * apps/api/test/llm-usage.unit.test.ts fails if any code outside this folder reaches the SDK.
 */
export interface UsageEntry { at: Date; tenantId: string | null; task: string; model: string; inputTokens: number; outputTokens: number; cost: number | null; currency: string | null; status: number }
export type UsageSink = (e: UsageEntry) => void | Promise<void>;
export class UsageSinkMissing extends Error { constructor() { super('A model call was refused: no usage sink is installed, so it could not be recorded (install one with setUsageSink).'); } }

let sink: UsageSink | null = null;
export const setUsageSink = (s: UsageSink | null) => { sink = s; };
export const hasUsageSink = () => sink !== null;

interface Ctx { tenantId?: string | null; task?: string }
const als = new AsyncLocalStorage<Ctx>();
/** Runs `fn` with the tenant (and optionally a task) every model call inside it is recorded against. */
export const runWithUsage = <T>(ctx: Ctx, fn: () => T): T => als.run({ ...als.getStore(), ...ctx }, fn);
/** Names the task of the model call(s) inside `fn` (classify, structure, vision, ...). */
export const tracked = <T>(task: string, fn: () => Promise<T>): Promise<T> => als.run({ ...als.getStore(), task }, fn);

export function costOf(model: string, input: number, output: number, env: NodeJS.ProcessEnv = process.env): { cost: number | null; currency: string | null } {
  try {
    const p = (JSON.parse(env.LLM_PRICES ?? '{}') as Record<string, { in: number; out: number; currency?: string }>)[model];
    if (!p || !Number.isFinite(p.in) || !Number.isFinite(p.out)) return { cost: null, currency: null };
    return { cost: Math.round(((input * p.in + output * p.out) / 1_000_000) * 1e6) / 1e6, currency: p.currency ?? null };
  } catch { return { cost: null, currency: null }; }
}

/** The default sink for a run with no database (evals, scripts): a line in MARSA_USAGE_LOG, else nothing is kept but the call is still allowed. */
export const fileSink: UsageSink = (e) => { if (process.env.MARSA_USAGE_LOG) fs.appendFileSync(process.env.MARSA_USAGE_LOG, `${JSON.stringify({ label: e.task, model: e.model, in: e.inputTokens, out: e.outputTokens, tenant: e.tenantId, cost: e.cost, status: 'ok' })}\n`); };

const isModelCall = (url: string) => /\/v1\/messages(\?|$)|:rawPredict|:streamRawPredict|\/messages(\?|$)/.test(url);

/** Wraps a fetch: refuses a model call with no sink, records every answer. */
export function usageFetch(base: typeof fetch = fetch, env: NodeJS.ProcessEnv = process.env): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
    if (!isModelCall(url)) return base(input, init);
    if (!sink) throw new UsageSinkMissing();
    const ctx = als.getStore() ?? {};
    let reqModel = 'unknown';
    try { if (typeof init?.body === 'string') reqModel = String(JSON.parse(init.body).model ?? reqModel); } catch { /* not JSON */ }
    const res = await base(input, init);
    let model = reqModel, inT = 0, outT = 0;
    try { const j = (await res.clone().json()) as { model?: string; usage?: { input_tokens?: number; output_tokens?: number } }; model = j.model ?? reqModel; inT = j.usage?.input_tokens ?? 0; outT = j.usage?.output_tokens ?? 0; } catch { /* an error body */ }
    const { cost, currency } = costOf(model, inT, outT, env);
    await sink({ at: new Date(), tenantId: ctx.tenantId ?? null, task: ctx.task ?? 'unnamed', model, inputTokens: inT, outputTokens: outT, cost, currency, status: res.status });
    return res;
  };
}
