import Anthropic from '@anthropic-ai/sdk';
import type { JsonReader, JsonTask } from '@spot/kernel';
import { llmModeOf, type LlmModeName } from '@spot/kernel';
import { cassetteDir, cassetteFile, CassetteMissing, readCassette, writeCassette } from './cassette.ts';
import { HAIKU, isTask, modelFor } from './routing.ts';
import { samplingParams } from './sampling.ts';
import { recordUsage, requireUsageSink } from './usage.ts';

/**
 * Reads free text into JSON against a schema, with Claude. A refusal or text that is not JSON gives null; an API error counts in `failures` and also gives null
 * (a failed call is not the model's opinion: the caller must not treat it as one). Nothing here throws for a bad answer.
 * It does throw for the things that are mistakes in the setup: no usage sink installed (UsageSinkMissing), a missing cassette in replay mode (CassetteMissing), no key for a live call.
 *
 * Modes (LLM_MODE): replay answers only from a cassette; record calls the model and writes each good answer; fill replays what exists and records what is missing;
 * fallback replays what exists and calls the model for the rest, writing nothing (what a customer sent never reaches the repository); live calls the model and writes nothing.
 * Residency: live modes send the mail text to Anthropic's API.
 */
export interface MessagesCreate {
  beta: { messages: { create(params: Record<string, unknown>): Promise<{ content: Array<{ type: string; text?: string }>; stop_reason?: string | null; usage?: { input_tokens?: number; output_tokens?: number } }> } };
}
export interface ClaudeJsonReaderOptions {
  /** One model for every task; without it the model comes from routing (modelFor) by the task's name, and Haiku for a name that is not a known task. */
  model?: string;
  /** The Anthropic client (a fake in tests). Without one a real client is made, from ANTHROPIC_API_KEY, the first time a live call is needed. */
  client?: MessagesCreate;
  mode?: LlmModeName;
  dir?: string;
  env?: NodeJS.ProcessEnv;
}

/** The real Anthropic client, for scripts that wrap it (the recording run counts every call and stops at its cap). */
export const anthropicClient = (apiKey: string): MessagesCreate => new Anthropic({ apiKey }) as unknown as MessagesCreate;

/** Images and documents first, in order, then the text block. A text-only task keeps its plain string content. */
export function contentOf(task: JsonTask): string | Array<Record<string, unknown>> {
  const files = [...(task.images ?? []), ...(task.documents ?? [])];
  if (!files.length) return task.text;
  const b64 = (d: Uint8Array): string => Buffer.from(d).toString('base64');
  return [
    ...(task.images ?? []).map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: b64(i.data) } })),
    ...(task.documents ?? []).map((d) => ({ type: 'document', source: { type: 'base64', media_type: d.mediaType, data: b64(d.data) } })),
    { type: 'text', text: task.text },
  ];
}

const parseJson = (text: string): unknown => JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));

export class ClaudeJsonReader implements JsonReader {
  readonly id: string;
  failures = 0;
  /** What this reader has used so far, from the API's own report. Replays add nothing. */
  usage = { calls: 0, input_tokens: 0, output_tokens: 0 };
  private lastLogged = '';
  private client: MessagesCreate | null;
  private readonly mode: LlmModeName;
  private readonly dir: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(private readonly opts: ClaudeJsonReaderOptions = {}) {
    this.env = opts.env ?? process.env;
    this.mode = opts.mode ?? llmModeOf(this.env);
    this.dir = opts.dir ?? cassetteDir(this.env);
    this.client = opts.client ?? null;
    this.id = `anthropic:${this.mode}${opts.model ? `:${opts.model}` : ''}`;
  }

  private modelOf(task: JsonTask): string { return this.opts.model ?? (isTask(task.name) ? modelFor(task.name, this.env) : HAIKU); }

  private getClient(): MessagesCreate {
    if (this.client) return this.client;
    const apiKey = this.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error(`LLM_MODE=${this.mode} needs ANTHROPIC_API_KEY for a call that has no cassette.`);
    this.client = new Anthropic({ apiKey }) as unknown as MessagesCreate;
    return this.client;
  }

  async readJson(task: JsonTask): Promise<unknown | null> {
    requireUsageSink(); // refused before anything else, in every mode
    const model = this.modelOf(task);
    const file = cassetteFile(this.dir, model, task);
    if (this.mode === 'replay' || this.mode === 'fill' || this.mode === 'fallback') {
      const c = readCassette(file);
      if (c) {
        await recordUsage({ task: task.name, model, status: 'replayed', input: c.input_tokens ?? null, output: c.output_tokens ?? null }, this.env);
        return c.answer ?? null;
      }
      if (this.mode === 'replay') throw new CassetteMissing(file, task.name, model);
    }
    const live = await this.ask(task, model);
    if (live.ok && live.answer !== null && (this.mode === 'record' || this.mode === 'fill')) {
      writeCassette(file, { task: task.name, model, input_tokens: live.input, output_tokens: live.output, answer: live.answer });
    }
    return live.answer;
  }

  private async ask(task: JsonTask, model: string): Promise<{ ok: boolean; answer: unknown | null; input: number; output: number }> {
    const client = this.getClient();
    let res: Awaited<ReturnType<MessagesCreate['beta']['messages']['create']>>;
    try {
      res = await client.beta.messages.create({
        model,
        ...samplingParams(model, this.env),
        max_tokens: task.maxTokens ?? 1500,
        system: task.instructions,
        messages: [{ role: 'user', content: contentOf(task) }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: task.schema } },
      });
    } catch (e) {
      // Not silent: a schema the API rejects, a wrong model name or a bad key would otherwise look like "the model had nothing to say".
      this.failures++;
      const msg = `${(e as { status?: number }).status ?? ''} ${String((e as Error).message ?? e).slice(0, 300)}`.trim();
      if (msg !== this.lastLogged) { this.lastLogged = msg; console.error(`[llm] ${task.name} failed (${this.id}): ${msg}. The rules read this one.`); }
      await recordUsage({ task: task.name, model, status: 'failed' }, this.env);
      return { ok: false, answer: null, input: 0, output: 0 };
    }
    const input = res.usage?.input_tokens ?? 0;
    const output = res.usage?.output_tokens ?? 0;
    this.usage.calls++; this.usage.input_tokens += input; this.usage.output_tokens += output;
    await recordUsage({ task: task.name, model, status: 'ok', input, output }, this.env);
    if (res.stop_reason === 'refusal') return { ok: true, answer: null, input, output };
    try {
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      return { ok: true, answer: parseJson(text) ?? null, input, output };
    } catch {
      return { ok: true, answer: null, input, output };
    }
  }
}
