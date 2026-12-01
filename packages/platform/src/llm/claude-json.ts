import { collectUsageIds, noteAiCall } from '@marsa/kernel';
import { samplingParams } from './sampling.ts';
import { internalLlmMode } from '@marsa/kernel';
import { tracked } from './usage.ts';
import { runBatch } from './batch.ts';
import Anthropic from '@anthropic-ai/sdk';
import { primaryModel } from './routing.ts';
import { anthropicClient, hasCredentials } from './vertex.ts';

/**
 * Reads free text into JSON against a schema, with Claude. Used by the Sales automation (customer enquiries, partner quote
 * replies, customer answers). It never throws for a bad answer: a refusal, an error or text that is not JSON gives null and the
 * caller falls back to its rule-based reader.
 *
 * Residency: this sends the email text to Anthropic's API. Synthetic/test data only until an in-region deployment is
 * chosen (docs/reference/DECISIONS.md D-08); the reader is off unless LLM_MODE=live and a key is set (see jsonReaderFromEnv).
 */
export interface JsonTask { name: string; instructions: string; schema: Record<string, unknown>; text: string; maxTokens?: number }
export interface JsonReaderPort {
  readonly id: string;
  readJson(task: JsonTask): Promise<unknown | null>;
  /** The same reads through the Batch API (half price, up to a day): for work nobody is waiting on. One answer or null per task, in order. */
  readMany?(tasks: JsonTask[]): Promise<Array<unknown | null>>;
  /** How many calls FAILED (an API error, not a refusal or an answer). A failed call is not the model's opinion: callers must not treat it as one. */
  failures?: number;
  usage?: { calls: number; input_tokens: number; output_tokens: number };
}

export class ClaudeJsonReader implements JsonReaderPort {
  readonly id: string;
  failures = 0;
  /** What this reader has used so far, from the API's own usage report: lets a run say what it cost. */
  usage = { calls: 0, input_tokens: 0, output_tokens: 0 };
  private lastLogged = '';
  private readonly client: Anthropic;

  constructor(private readonly opts: { model: string; client?: Anthropic; batchPollMs?: number }) {
    this.id = `anthropic:${opts.model}`;
    this.client = opts.client ?? anthropicClient();
  }

  /** Batch API: half price, answers within a day. Bad or refused answers are null, like readJson. */
  async readMany(tasks: JsonTask[]): Promise<Array<unknown | null>> {
    const res = await runBatch(tasks.map((t, i) => ({ id: `t${i}`, task: t.name, model: this.opts.model, system: t.instructions, user: t.text, schema: t.schema, maxTokens: t.maxTokens })), { client: this.client, pollMs: this.opts.batchPollMs });
    return tasks.map((_, i) => {
      const o = res.get(`t${i}`);
      this.usage.calls += o?.status === 'succeeded' ? 1 : 0; this.usage.input_tokens += o?.inputTokens ?? 0; this.usage.output_tokens += o?.outputTokens ?? 0;
      if (!o || o.status !== 'succeeded') { this.failures++; return null; }
      try { return o.text === null ? null : JSON.parse(o.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { this.failures++; return null; }
    });
  }

  async readJson(task: JsonTask): Promise<unknown | null> {
    const { result, usageIds } = await collectUsageIds(() => this.ask(task));
    noteAiCall({ label: task.name, model: this.opts.model, promptVersion: null, recordingId: null, usageIds });
    return result;
  }

  private async ask(task: JsonTask): Promise<unknown | null> {
    try {
      const res = await tracked(task.name, () => this.client.beta.messages.create({
        model: this.opts.model,
        ...samplingParams(this.opts.model),
        max_tokens: task.maxTokens ?? 1500,
        system: task.instructions,
        messages: [{ role: 'user', content: task.text }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: task.schema } },
      }));
      this.usage.calls++;
      this.usage.input_tokens += res.usage?.input_tokens ?? 0;
      this.usage.output_tokens += res.usage?.output_tokens ?? 0;
      if (res.stop_reason === 'refusal') return null;
      const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
      return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch (e) {
      // Not silent: a schema the API rejects, a wrong model name or a missing key would otherwise look like "the model had nothing to say".
      this.failures++;
      const msg = `${(e as { status?: number }).status ?? ''} ${String((e as Error).message ?? e).slice(0, 300)}`.trim();
      if (msg !== this.lastLogged) { this.lastLogged = msg; console.error(`[llm] ${task.name} failed (${this.id}): ${msg}. Falling back to the rules.`); }
      return null;
    }
  }
}

/** A live reader only when LLM_MODE=live (or record) and a key exists. Otherwise null: the rules read everything. */
export function jsonReaderFromEnv(env: NodeJS.ProcessEnv = process.env): JsonReaderPort | null {
  const mode = internalLlmMode(env);
  if (mode === 'cassette' || !hasCredentials(env)) return null;
  return new ClaudeJsonReader({ model: env.LLM_SALES_MODEL ?? primaryModel('classify', env) });
}

/**
 * The reader for PARTNER QUOTES. A quote is money, so it gets the stronger model by default (LLM_QUOTE_MODEL, default claude-sonnet-5-5), with the
 * rules checking what it returns (quote-model.ts). Off in the same cases as jsonReaderFromEnv.
 */
export function quoteReaderFromEnv(env: NodeJS.ProcessEnv = process.env): JsonReaderPort | null {
  const mode = internalLlmMode(env);
  if (mode === 'cassette' || !hasCredentials(env)) return null;
  return new ClaudeJsonReader({ model: primaryModel('partner-quote', env) });
}
