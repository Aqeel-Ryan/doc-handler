import { samplingParams } from './sampling.ts';
import Anthropic from '@anthropic-ai/sdk';
import { anthropicClient } from './vertex.ts';
import { hasUsageSink, recordUsage, UsageSinkMissing } from './usage.ts';

/**
 * The Message Batches API (half price, asynchronous: results within 24 hours) for work nobody is waiting on: re-scoring, scheduled reports, eval runs, backfills.
 * Never for a person waiting at a screen or a document in the live pipeline. It lives inside the LLM port, so the rule "no model call without a usage record" holds: a batch is
 * refused when no sink is installed, and every result's own token counts are recorded with batch = true (priced at LLM_BATCH_DISCOUNT, default half).
 * Tenants: every item carries its own tenant, so a batch may mix companies and each result is recorded against the right one.
 */
export interface BatchItem { id: string; task: string; tenantId?: string | null; model: string; system: string; user: string; schema?: Record<string, unknown>; maxTokens?: number }
export interface BatchOutcome { id: string; status: 'succeeded' | 'errored' | 'canceled' | 'expired'; text: string | null; model: string | null; inputTokens: number; outputTokens: number; error?: string }
export interface BatchOptions { client?: Anthropic; pollMs?: number; timeoutMs?: number; env?: NodeJS.ProcessEnv; sleep?: (ms: number) => Promise<void> }

export class BatchTimeout extends Error { constructor(readonly batchId: string) { super(`Batch ${batchId} did not finish in time; it keeps running and can be collected later with its id.`); } }

export async function runBatch(items: BatchItem[], opts: BatchOptions = {}): Promise<Map<string, BatchOutcome>> {
  const out = new Map<string, BatchOutcome>();
  if (!items.length) return out;
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('Batch item ids must be unique.');
  if (!hasUsageSink()) throw new UsageSinkMissing();
  const client = opts.client ?? anthropicClient(opts.env ?? process.env);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const byId = new Map(items.map((i) => [i.id, i]));
  const batch = await client.beta.messages.batches.create({
    requests: items.map((i) => ({
      custom_id: i.id,
      params: {
        model: i.model, ...samplingParams(i.model), max_tokens: i.maxTokens ?? 1500, system: i.system, messages: [{ role: 'user' as const, content: i.user }],
        ...(i.schema ? { output_config: { effort: 'low' as const, format: { type: 'json_schema' as const, schema: i.schema } } } : {}),
      },
    })),
  });
  const deadline = Date.now() + (opts.timeoutMs ?? 24 * 3_600_000);
  let state = batch;
  while (state.processing_status !== 'ended') {
    if (Date.now() > deadline) throw new BatchTimeout(batch.id);
    await sleep(opts.pollMs ?? 30_000);
    state = await client.beta.messages.batches.retrieve(batch.id);
  }
  for await (const r of await client.beta.messages.batches.results(batch.id)) {
    const item = byId.get(r.custom_id);
    if (!item) continue;
    if (r.result.type === 'succeeded') {
      const m = r.result.message;
      const text = m.content.filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text').map((b) => b.text).join('');
      const o: BatchOutcome = { id: item.id, status: 'succeeded', text: m.stop_reason === 'refusal' ? null : text, model: m.model ?? item.model, inputTokens: m.usage?.input_tokens ?? 0, outputTokens: m.usage?.output_tokens ?? 0 };
      out.set(item.id, o);
      await recordUsage({ tenantId: item.tenantId ?? null, task: item.task, model: o.model!, inputTokens: o.inputTokens, outputTokens: o.outputTokens, status: 200, batch: true }, opts.env);
    } else {
      out.set(item.id, { id: item.id, status: r.result.type, text: null, model: null, inputTokens: 0, outputTokens: 0, ...(r.result.type === 'errored' ? { error: JSON.stringify(r.result.error).slice(0, 300) } : {}) });
    }
  }
  for (const i of items) if (!out.has(i.id)) out.set(i.id, { id: i.id, status: 'expired', text: null, model: null, inputTokens: 0, outputTokens: 0 });
  return out;
}
