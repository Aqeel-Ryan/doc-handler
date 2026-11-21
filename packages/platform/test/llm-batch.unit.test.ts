import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CassetteJsonReader, ClaudeJsonReader, runBatch, setUsageSink, UsageSinkMissing, type JsonTask, type UsageEntry } from '@marsa/platform';

/** A fake of the part of the SDK a batch uses. `answers` maps custom_id -> the message text (or an error). */
function fakeClient(answers: Record<string, string | 'error'>, usage = { input_tokens: 1000, output_tokens: 100 }) {
  const calls = { create: 0, retrieve: 0 };
  let ids: string[] = [];
  const client = { beta: { messages: { batches: {
    create: async (b: { requests: Array<{ custom_id: string }> }) => { calls.create++; ids = b.requests.map((r) => r.custom_id); return { id: 'batch_1', processing_status: 'in_progress' }; },
    retrieve: async () => { calls.retrieve++; return { id: 'batch_1', processing_status: calls.retrieve >= 2 ? 'ended' : 'in_progress' }; },
    results: async () => (async function* () {
      for (const id of ids) yield answers[id] === 'error' || answers[id] === undefined
        ? { custom_id: id, result: { type: 'errored', error: { type: 'overloaded_error' } } }
        : { custom_id: id, result: { type: 'succeeded', message: { model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: answers[id] }], usage } } };
    })(),
  } } } };
  return { client: client as never, calls };
}
const task = (n: number): JsonTask => ({ name: 'sort_mail', instructions: 'x', schema: { type: 'object' }, text: `mail ${n}` });
afterEach(() => setUsageSink(null));

describe('the Batch API inside the LLM port', () => {
  it('is refused without a usage sink, and calls nothing', async () => {
    const f = fakeClient({});
    await expect(runBatch([{ id: 'a', task: 't', model: 'm', system: 's', user: 'u' }], { client: f.client })).rejects.toBeInstanceOf(UsageSinkMissing);
    expect(f.calls.create).toBe(0);
  });
  it('polls until it ends, then records every result at the batch price against its own tenant', async () => {
    const got: UsageEntry[] = []; setUsageSink((e) => { got.push(e); });
    const f = fakeClient({ a: '{"x":1}', b: '{"x":2}' });
    const res = await runBatch([
      { id: 'a', task: 'rescore', tenantId: 'T1', model: 'claude-haiku-5-5', system: 's', user: 'u' },
      { id: 'b', task: 'rescore', tenantId: 'T2', model: 'claude-haiku-5-5', system: 's', user: 'u' },
    ], { client: f.client, sleep: async () => undefined, env: {} as never });
    expect(f.calls.retrieve).toBe(2);
    expect(res.get('a')).toMatchObject({ status: 'succeeded', text: '{"x":1}' });
    expect(got.map((e) => [e.tenantId, e.batch, e.cost])).toEqual([['T1', true, 0.000075], ['T2', true, 0.000075]]); // (1000 x 0.10 + 100 x 0.50) per million = 0.00015, at half price
  });
  it('an errored item is reported, not recorded as a success; duplicate ids are refused', async () => {
    const got: UsageEntry[] = []; setUsageSink((e) => { got.push(e); });
    const f = fakeClient({ a: '{}', b: 'error' });
    const res = await runBatch([{ id: 'a', task: 't', model: 'claude-haiku-5-5', system: 's', user: 'u' }, { id: 'b', task: 't', model: 'claude-haiku-5-5', system: 's', user: 'u' }], { client: f.client, sleep: async () => undefined });
    expect(res.get('b')).toMatchObject({ status: 'errored' });
    expect(got).toHaveLength(1);
    await expect(runBatch([{ id: 'a', task: 't', model: 'm', system: 's', user: 'u' }, { id: 'a', task: 't', model: 'm', system: 's', user: 'u' }], { client: f.client })).rejects.toThrow(/unique/);
  });
  it('the cassette reader batches only what is not recorded, records it, and does not ask again', async () => {
    setUsageSink(() => undefined);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-'));
    const f = fakeClient({ t0: '{"intent":"a"}', t1: '{"intent":"b"}' });
    const inner = new ClaudeJsonReader({ model: 'claude-haiku-5-5', client: f.client, batchPollMs: 1 });
    const r = new CassetteJsonReader(inner, dir, 'fill', 'claude-haiku-5-5');
    expect(await r.readMany([task(1), task(2)])).toEqual([{ intent: 'a' }, { intent: 'b' }]);
    expect(f.calls.create).toBe(1);
    expect(fs.readdirSync(dir)).toHaveLength(2);
    const again = new CassetteJsonReader(null, dir, 'cassette', 'claude-haiku-5-5');
    expect(await again.readMany([task(1), task(2), task(3)])).toEqual([{ intent: 'a' }, { intent: 'b' }, null]); // a mail never recorded: no answer
    fs.rmSync(dir, { recursive: true });
  });
});
