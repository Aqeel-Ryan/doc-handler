import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hasCredentials } from './vertex.ts';
import { ClaudeJsonReader, type JsonReaderPort, type JsonTask } from './claude-json.ts';

/**
 * Record/replay for the JSON reader (the mail sorter). Same idea as CassetteLlmProvider:
 *   live      call the model, record nothing
 *   record    call the model and write each answer to the directory (an answer the model refused or failed is NOT recorded)
 *   fill      replay what is recorded, call the model only for what is not and record that
 *   cassette  replay only; a mail with no recording gets null (the rules stand alone), never a model call
 * The key covers the model, the task name, the instructions, the schema and the exact text, so changing any of them makes the recording miss
 * and the sorter falls back to the rules until it is recorded again.
 */
export type JsonReaderMode = 'live' | 'record' | 'cassette' | 'fill';

export class CassetteJsonReader implements JsonReaderPort {
  readonly id: string;
  failures = 0;
  misses = 0;
  private logged = { calls: 0, input_tokens: 0, output_tokens: 0 };
  usage = { calls: 0, input_tokens: 0, output_tokens: 0 };

  constructor(private readonly inner: JsonReaderPort | null, private readonly dir: string, private readonly mode: JsonReaderMode, private readonly model: string) {
    this.id = `${mode === 'cassette' ? 'cassette' : (inner?.id ?? 'anthropic')}:${model}`;
    if (mode === 'record') fs.mkdirSync(dir, { recursive: true });
  }

  static key(model: string, t: JsonTask): string {
    return createHash('sha256').update(JSON.stringify([model, t.name, t.instructions, t.schema, t.text])).digest('hex').slice(0, 32);
  }
  private file(t: JsonTask) { return path.join(this.dir, `${t.name}-${CassetteJsonReader.key(this.model, t)}.json`); }

  async readJson(t: JsonTask): Promise<unknown | null> {
    if (this.mode === 'fill' && fs.existsSync(this.file(t))) return (JSON.parse(fs.readFileSync(this.file(t), 'utf8')) as { answer: unknown }).answer;
    if (this.mode === 'cassette') {
      const f = this.file(t);
      if (!fs.existsSync(f)) { this.misses++; return null; }
      return (JSON.parse(fs.readFileSync(f, 'utf8')) as { answer: unknown }).answer;
    }
    if (!this.inner) { this.failures++; return null; }
    const before = this.inner.failures ?? 0;
    const answer = await this.inner.readJson(t);
    this.failures = this.inner.failures ?? 0;
    if (this.inner.usage) this.usage = { ...this.inner.usage };
    if (process.env.MARSA_USAGE_LOG && (this.mode === 'record' || this.mode === 'fill') && this.inner.usage) {
      const prev = this.logged; this.logged = { ...this.inner.usage };
      fs.appendFileSync(process.env.MARSA_USAGE_LOG, `${JSON.stringify({ label: t.name, model: this.model, in: this.logged.input_tokens - prev.input_tokens, out: this.logged.output_tokens - prev.output_tokens, status: answer === null ? 'no_answer' : 'ok' })}\n`);
    }
    if ((this.mode === 'record' || this.mode === 'fill') && answer !== null && (this.inner.failures ?? 0) === before) {
      fs.writeFileSync(this.file(t), `${JSON.stringify({ task: t.name, model: this.model, recorded_at: new Date().toISOString(), answer }, null, 2)}\n`);
    }
    return answer;
  }
}

export const SORTER_CASSETTE_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../fixtures/sorter-cassettes');

/**
 * The reader the mail sorter uses (shadow mode, and the model's answer when the company switches it on).
 *   LLM_MODE=live + a key:    the model, nothing recorded
 *   LLM_MODE=record + a key:  the model, answers recorded to fixtures/sorter-cassettes
 *   LLM_MODE=cassette:        recorded answers only (no key needed; a mail never recorded gets no model answer)
 * Model: LLM_SORT_MODEL, else LLM_CLASSIFY_MODEL, else Haiku.
 */
export function sorterReaderFromEnv(env: NodeJS.ProcessEnv = process.env, dir = SORTER_CASSETTE_DIR): CassetteJsonReader | JsonReaderPort | null {
  const mode = (env.LLM_MODE ?? 'cassette') as string;
  const model = env.LLM_SORT_MODEL ?? env.LLM_CLASSIFY_MODEL ?? 'claude-haiku-5-5';
  if (mode === 'cassette') return new CassetteJsonReader(null, dir, 'cassette', model);
  if (!hasCredentials(env)) return null;
  const live = new ClaudeJsonReader({ model });
  return mode === 'record' ? new CassetteJsonReader(live, dir, 'record', model) : live;
}

export const ALEX_CASSETTE_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../fixtures/alex-cassettes');

/** The reader Alex uses to pick one of its fixed tools. Same modes as the sorter's; model: LLM_ALEX_MODEL, else LLM_CLASSIFY_MODEL, else Haiku. Without a recording or a key it gives null and the rules choose. */
export function alexReaderFromEnv(env: NodeJS.ProcessEnv = process.env, dir = ALEX_CASSETTE_DIR): CassetteJsonReader | JsonReaderPort | null {
  const mode = (env.LLM_MODE ?? 'cassette') as string;
  const model = env.LLM_ALEX_MODEL ?? env.LLM_CLASSIFY_MODEL ?? 'claude-haiku-5-5';
  if (mode === 'cassette') return new CassetteJsonReader(null, dir, 'cassette', model);
  if (!hasCredentials(env)) return null;
  const live = new ClaudeJsonReader({ model });
  return mode === 'record' || mode === 'fill' ? new CassetteJsonReader(live, dir, mode, model) : live;
}

export const STATUS_CASSETTE_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../../fixtures/status-mail-cassettes');

/** The reader for carrier status mails (the model step after the rules). Same modes as the sorter's; model: LLM_STATUS_MODEL, else LLM_CLASSIFY_MODEL, else Haiku. */
export function statusReaderFromEnv(env: NodeJS.ProcessEnv = process.env, dir = STATUS_CASSETTE_DIR): CassetteJsonReader | JsonReaderPort | null {
  const mode = (env.LLM_MODE ?? 'cassette') as string;
  const model = env.LLM_STATUS_MODEL ?? env.LLM_CLASSIFY_MODEL ?? 'claude-haiku-5-5';
  if (mode === 'cassette') return new CassetteJsonReader(null, dir, 'cassette', model);
  if (!hasCredentials(env)) return null;
  const live = new ClaudeJsonReader({ model });
  return mode === 'record' ? new CassetteJsonReader(live, dir, 'record', model) : live;
}
