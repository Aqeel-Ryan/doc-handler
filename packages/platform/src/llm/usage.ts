import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';

/**
 * Usage logging, enforced INSIDE the LLM port. Every client that talks to a model is built by anthropicClient (vertex.ts), and its fetch is wrapped here: a request to a model is REFUSED
 * unless a usage sink is installed, and every answer is recorded (model, task, tokens, tenant, cost) before the caller sees it. So no model call can happen without a usage record.
 * The tenant and the task come from the context (runWithUsage / tracked). Cost comes from DEFAULT_PRICES (Anthropic's page, 19-21 Nov 2026) or the LLM_PRICES override; a model with no price has cost null, never invented.
 * apps/api/test/llm-usage.unit.test.ts fails if any code outside this folder reaches the SDK.
 */
export interface UsageEntry { at: Date; tenantId: string | null; task: string; model: string; inputTokens: number; outputTokens: number; cost: number | null; currency: string | null; status: number; /** The module the call is charged to (set by the caller, else worked out from the task name). */ module?: string; /** The call went through the Batch API (priced at the batch discount). */ batch?: boolean }
export type UsageSink = (e: UsageEntry) => void | Promise<void>;
export class UsageSinkMissing extends Error { constructor() { super('A model call was refused: no usage sink is installed, so it could not be recorded (install one with setUsageSink).'); } }

let sink: UsageSink | null = null;
export const setUsageSink = (s: UsageSink | null) => { sink = s; };
/**
 * The module a model call is charged to. Document reading, mail sorting, status mail and the assistant are Core (every company has them); the rest belongs to the department the work is for.
 * A call may name its module itself (runWithUsage({ module })); otherwise the task name decides, and an unknown name is Core, never guessed to be a department.
 */
export const TASK_MODULE: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(hs[-_ ]suggestion|declaration[-_ ]draft|translate[-_ ]goods|generate goods_arabic|customs)/i, 'customs'],
  [/^(supplier[-_ ]invoice|structure supplier_invoice|invoice[-_ ]line)/i, 'accounts'],
  [/^(partner[-_ ]quote|customer[-_ ]reply|quote)/i, 'sales'],
  [/^(truck|transport)/i, 'transport'],
];
export const moduleOfTask = (task: string): string => TASK_MODULE.find(([re]) => re.test(task))?.[1] ?? 'core';

export const hasUsageSink = () => sink !== null;

interface Ctx { tenantId?: string | null; task?: string; module?: string }
const als = new AsyncLocalStorage<Ctx>();
/** Runs `fn` with the tenant (and optionally a task) every model call inside it is recorded against. */
export const runWithUsage = <T>(ctx: Ctx, fn: () => T): T => als.run({ ...als.getStore(), ...ctx }, fn);
/** Names the task of the model call(s) inside `fn` (classify, structure, vision, ...). */
export const tracked = <T>(task: string, fn: () => Promise<T>): Promise<T> => als.run({ ...als.getStore(), task }, fn);

/**
 * Prices, USD per million tokens, from Anthropic's pricing page as read on 19 to 21 Nov 2026 (VERIFIED against that page on those dates, by the owner; re-check when Anthropic announces a change).
 * Haiku 5.5 is tiered by the size of the PROMPT of one request: up to 100,000 tokens one price, above it the long price.
 * The Batch API is 50% off both directions (LLM_BATCH_DISCOUNT, default 0.5). LLM_PRICES (JSON) replaces the entry of any model it names, so a
 * price change or a different currency needs no code change: {"claude-haiku-5-5":{"in":0.1,"out":0.5,"longIn":0.5,"longOut":2.5,"longAbove":100000,"currency":"USD"}}.
 */
export interface Price { in: number; out: number; currency?: string; longIn?: number; longOut?: number; longAbove?: number }
export const DEFAULT_PRICES: Readonly<Record<string, Price>> = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50, longIn: 0.50, longOut: 2.50, longAbove: 100_000, currency: 'USD' },
  'claude-sonnet-5-5': { in: 2, out: 10, currency: 'USD' },
};
export const BATCH_DISCOUNT_DEFAULT = 0.5;

export function priceFor(model: string, env: NodeJS.ProcessEnv = process.env): Price | null {
  let over: Record<string, Price> = {};
  try { over = JSON.parse(env.LLM_PRICES || '{}') as Record<string, Price>; } catch { return null; } // a broken override is not silently replaced by the defaults
  const p = over[model] ?? DEFAULT_PRICES[model];
  return p && Number.isFinite(p.in) && Number.isFinite(p.out) ? p : null;
}

export function costOf(model: string, input: number, output: number, env: NodeJS.ProcessEnv = process.env, opts: { batch?: boolean } = {}): { cost: number | null; currency: string | null } {
  const p = priceFor(model, env);
  if (!p) return { cost: null, currency: null };
  const long = p.longAbove !== undefined && input > p.longAbove && Number.isFinite(p.longIn) && Number.isFinite(p.longOut);
  const [pin, pout] = long ? [p.longIn!, p.longOut!] : [p.in, p.out];
  const d = opts.batch ? Number(env.LLM_BATCH_DISCOUNT ?? BATCH_DISCOUNT_DEFAULT) : 0;
  const k = Number.isFinite(d) && d >= 0 && d < 1 ? 1 - d : 1;
  return { cost: Math.round(((input * pin + output * pout) / 1_000_000) * k * 1e6) / 1e6, currency: p.currency ?? null };
}

/** Records a call the fetch wrapper cannot see (the Batch API returns its usage in the results file). Refused, like a call, when no sink is installed. */
export async function recordUsage(e: Omit<UsageEntry, 'at' | 'cost' | 'currency'> & { at?: Date }, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!sink) throw new UsageSinkMissing();
  const { cost, currency } = costOf(e.model, e.inputTokens, e.outputTokens, env, { batch: e.batch });
  await sink({ ...e, at: e.at ?? new Date(), cost, currency });
}

/** The default sink for a run with no database (evals, scripts): a line in MARSA_USAGE_LOG, else nothing is kept but the call is still allowed. */
export const fileSink: UsageSink = (e) => { if (process.env.MARSA_USAGE_LOG) fs.appendFileSync(process.env.MARSA_USAGE_LOG, `${JSON.stringify({ label: e.task, model: e.model, in: e.inputTokens, out: e.outputTokens, tenant: e.tenantId, cost: e.cost, batch: e.batch ?? false, status: 'ok' })}\n`); };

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
    await sink({ at: new Date(), tenantId: ctx.tenantId ?? null, task: ctx.task ?? 'unnamed', module: ctx.module ?? moduleOfTask(ctx.task ?? ''), model, inputTokens: inT, outputTokens: outT, cost, currency, status: res.status });
    return res;
  };
}
