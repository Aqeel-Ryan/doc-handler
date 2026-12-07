import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonTask, LlmModeName } from '@spot/kernel';
import { cassetteFile, CassetteMissing, createGateway, EMPTY_DICTIONARY, fixedDictionary, jsonReaderFromEnv, runWithUsage, ShieldedReader, setUsageSink, UsageSinkMissing, writeCassette, type MessagesCreate, type UsageEntry } from '../src/index.ts';
import { recordCassette } from '../src/record.ts';

// The raw reader is reached only through the gateway (decision 28). With the empty dictionary this text has nothing to shield, so these tests see the raw reader's behaviour.
const EMPTY = fixedDictionary(EMPTY_DICTIONARY);

const MAIL = 'Dear team, please quote 2x40HC from Jebel Ali to Mombasa. Regards, Synthetic Sender';
const task: JsonTask = { name: 'enquiry', instructions: 'Read the enquiry.', schema: { type: 'object' }, text: MAIL };
const HAIKU = 'claude-haiku-5-5';

type Reply = { text?: string; stop?: string; error?: Error; usage?: { input_tokens: number; output_tokens: number } };
function fake(reply: Reply = { text: '{"mode":"FCL"}' }) {
  const calls: Array<Record<string, unknown>> = [];
  const client: MessagesCreate = { beta: { messages: { create: async (p) => {
    calls.push(p);
    if (reply.error) throw reply.error;
    return { content: [{ type: 'text', text: reply.text ?? '' }], stop_reason: reply.stop ?? 'end_turn', usage: reply.usage ?? { input_tokens: 1000, output_tokens: 100 } };
  } } } };
  return { client, calls };
}

let dir: string;
let got: UsageEntry[];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cassettes-')); got = []; setUsageSink((e) => { got.push(e); }); });
afterEach(() => { setUsageSink(null); fs.rmSync(dir, { recursive: true, force: true }); });
const reader = (mode: LlmModeName, f = fake()) => ({ r: createGateway({ mode, dir, client: f.client, env: {} as never, dictionary: EMPTY }), f });

describe('a live read', () => {
  it('sends the schema as structured output with the routed model and gives the parsed answer', async () => {
    const { r, f } = reader('live');
    expect(await r.readJson(task)).toEqual({ mode: 'FCL' });
    // round 3.3 (P12): the cache breakpoint sits on the system block only; the mail text in the user turn carries none
    expect(f.calls[0]).toMatchObject({ model: HAIKU, system: [{ type: 'text', text: task.instructions, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: MAIL }], output_config: { effort: 'low', format: { type: 'json_schema', schema: task.schema } } });
    expect(JSON.stringify((f.calls[0] as { messages: unknown }).messages)).not.toMatch(/cache_control/);
    expect(f.calls[0]).not.toHaveProperty('temperature');
    expect(r.failures).toBe(0);
    expect(r.usage).toEqual({ calls: 1, input_tokens: 1000, output_tokens: 100 });
  });
  it('a partner quote goes to Sonnet; an unknown task name to Haiku', async () => {
    const { r, f } = reader('live');
    await r.readJson({ ...task, name: 'partner-quote' });
    await r.readJson({ ...task, name: 'something-else' });
    expect(f.calls.map((c) => c.model)).toEqual(['claude-sonnet-5-5', HAIKU]);
  });
  it('strips a code fence; a refusal and non-JSON give null and are not failures', async () => {
    expect(await reader('live', fake({ text: '```json\n{"a":1}\n```' })).r.readJson(task)).toEqual({ a: 1 });
    const refused = reader('live', fake({ stop: 'refusal', text: '' }));
    expect(await refused.r.readJson(task)).toBeNull();
    const bad = reader('live', fake({ text: 'I cannot say.' }));
    expect(await bad.r.readJson(task)).toBeNull();
    expect(refused.r.failures + bad.r.failures).toBe(0);
  });
  it('an API error gives null, counts as a failure and is logged as failed with no cost', async () => {
    const quiet = console.error; console.error = () => undefined;
    try {
      const { r } = reader('live', fake({ error: Object.assign(new Error('overloaded'), { status: 529 }) }));
      expect(await r.readJson(task)).toBeNull();
      expect(r.failures).toBe(1);
      expect(got).toEqual([expect.objectContaining({ status: 'failed', task: 'enquiry', model: HAIKU, cost: null, inputTokens: null })]);
    } finally { console.error = quiet; }
  });
  it('logs task, model, tokens and cost, and never the text of the mail', async () => {
    await runWithUsage({ tenantId: 'tenant-1' }, () => reader('live').r.readJson(task));
    expect(got).toEqual([expect.objectContaining({ tenantId: 'tenant-1', task: 'enquiry', model: HAIKU, status: 'ok', inputTokens: 1000, outputTokens: 100, cost: 0.00015, currency: 'USD' })]);
    expect(JSON.stringify(got)).not.toContain('Jebel Ali');
  });
  it('live mode writes no cassette', async () => {
    await reader('live').r.readJson(task);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

describe('no usage sink', () => {
  it('a call is refused in every mode, before anything is called', async () => {
    setUsageSink(null);
    for (const mode of ['replay', 'record', 'fill', 'fallback', 'live'] as const) {
      const { r, f } = reader(mode);
      await expect(r.readJson(task), mode).rejects.toBeInstanceOf(UsageSinkMissing);
      expect(f.calls).toHaveLength(0);
    }
  });
});

describe('replay', () => {
  it('answers only from a cassette, never calls the client, and logs it as replayed at cost 0', async () => {
    writeCassette(cassetteFile(dir, HAIKU, task), { task: task.name, model: HAIKU, input_tokens: 900, output_tokens: 50, answer: { mode: 'LCL' } });
    const { r, f } = reader('replay');
    expect(await r.readJson(task)).toEqual({ mode: 'LCL' });
    expect(f.calls).toHaveLength(0);
    expect(got).toEqual([expect.objectContaining({ status: 'replayed', cost: 0, task: 'enquiry', model: HAIKU, inputTokens: 900 })]);
  });
  it('throws a clear error naming the missing cassette, and never calls the client', async () => {
    const { r, f } = reader('replay');
    const err = (await r.readJson(task).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(CassetteMissing);
    expect(err.message).toContain(cassetteFile(dir, HAIKU, task));
    expect(f.calls).toHaveLength(0);
    expect(got).toEqual([]);
  });
  it('the key covers task name, model, instructions, text and schema: changing any one misses', async () => {
    writeCassette(cassetteFile(dir, HAIKU, task), { task: task.name, model: HAIKU, answer: { ok: 1 } });
    const { r } = reader('replay');
    for (const t of [{ ...task, text: `${MAIL}.` }, { ...task, instructions: 'x' }, { ...task, schema: { type: 'array' } }, { ...task, name: 'plain-request' }]) await expect(r.readJson(t)).rejects.toBeInstanceOf(CassetteMissing);
    const other = createGateway({ dictionary: EMPTY, mode: 'replay', dir, model: 'claude-sonnet-5-5', env: {} as never });
    await expect(other.readJson(task)).rejects.toBeInstanceOf(CassetteMissing);
  });
  it('is the default mode', async () => {
    const r = createGateway({ dictionary: EMPTY, dir, env: {} as never });
    await expect(r.readJson(task)).rejects.toBeInstanceOf(CassetteMissing);
  });
});

describe('record, fill, fallback', () => {
  it('record calls the model every time and writes a good answer', async () => {
    const { r, f } = reader('record');
    await r.readJson(task); await r.readJson(task);
    expect(f.calls).toHaveLength(2);
    expect(fs.readdirSync(dir)).toEqual([path.basename(cassetteFile(dir, HAIKU, task))]);
  });
  it('record writes nothing for a refusal, non-JSON or an API error', async () => {
    const quiet = console.error; console.error = () => undefined;
    try {
      for (const f of [fake({ stop: 'refusal' }), fake({ text: 'no' }), fake({ error: new Error('x') })]) await reader('record', f).r.readJson(task);
    } finally { console.error = quiet; }
    expect(fs.readdirSync(dir)).toEqual([]);
  });
  it('fill replays what exists, records what is missing', async () => {
    const { r, f } = reader('fill');
    await r.readJson(task);
    await r.readJson(task);
    expect(f.calls).toHaveLength(1);
    expect(got.map((e) => e.status)).toEqual(['ok', 'replayed']);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });
  it('fallback replays what exists, calls the model for the rest and writes nothing', async () => {
    writeCassette(cassetteFile(dir, HAIKU, task), { task: task.name, model: HAIKU, answer: { recorded: true } });
    const { r, f } = reader('fallback');
    expect(await r.readJson(task)).toEqual({ recorded: true });
    expect(f.calls).toHaveLength(0);
    expect(await r.readJson({ ...task, text: 'a new mail' })).toEqual({ mode: 'FCL' });
    expect(f.calls).toHaveLength(1);
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });
});

describe('recordCassette', () => {
  it('refuses to call the live model without SPOT_RECORD=1 and a key', async () => {
    await expect(recordCassette(task, { env: {} as never, dir, dictionary: EMPTY })).rejects.toThrow(/SPOT_RECORD=1/);
    await expect(recordCassette(task, { env: { SPOT_RECORD: '1' } as never, dir, dictionary: EMPTY })).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });
  it('writes the cassette (with a given client) that replay then reads; a bad answer writes nothing', async () => {
    const r = await recordCassette(task, { env: {} as never, dir, client: fake().client, dictionary: EMPTY });
    expect(r.answer).toEqual({ mode: 'FCL' });
    expect(fs.existsSync(r.file)).toBe(true);
    expect(await createGateway({ dictionary: EMPTY, mode: 'replay', dir, env: {} as never }).readJson(task)).toEqual({ mode: 'FCL' });
    await expect(recordCassette({ ...task, text: 'other' }, { env: {} as never, dir, client: fake({ text: 'no json' }).client, dictionary: EMPTY })).rejects.toThrow(/Nothing recorded/);
  });
});

describe('jsonReaderFromEnv', () => {
  const E = (o: Record<string, string>) => o as NodeJS.ProcessEnv;
  it('in the tests, replay mode (the default) gives a replay reader with no key: a missing recording fails loudly', () => {
    expect(jsonReaderFromEnv(undefined, E({ NODE_ENV: 'test' }))).toBeInstanceOf(ShieldedReader);
    expect(jsonReaderFromEnv(undefined, E({ NODE_ENV: 'test', LLM_MODE: 'replay' }))?.id).toBe('anthropic:replay');
  });
  it('outside the tests, replay means no model at all: the rules read, and a mail with no recording never throws in the middle of intake', () => {
    expect(jsonReaderFromEnv(undefined, E({}))).toBeNull();
    expect(jsonReaderFromEnv(undefined, E({ NODE_ENV: 'production', LLM_MODE: 'replay' }))).toBeNull();
  });
  it('live, record, fill and fallback give a reader only with a key, else null', () => {
    for (const LLM_MODE of ['live', 'record', 'fill', 'fallback']) {
      expect(jsonReaderFromEnv(undefined, E({ LLM_MODE }))).toBeNull();
      expect(jsonReaderFromEnv(undefined, E({ LLM_MODE, ANTHROPIC_API_KEY: 'k' }))?.id).toBe(`anthropic:${LLM_MODE}`);
    }
  });
  it('an unknown mode is an error, not a guess', () => { expect(() => jsonReaderFromEnv(undefined, E({ LLM_MODE: 'lve' }))).toThrow(/LLM_MODE/); });
});
