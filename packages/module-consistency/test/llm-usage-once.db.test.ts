import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { llmModels } from '../src/factory.ts';
import { regionsFor, visionEscalate } from '../src/extract/vision-escalate.ts';
import type { FieldCandidate } from '../src/extract/postprocess.ts';
import { anthropicClient, CassetteLlmProvider, ClaudeLlmProvider, installUsageSink, runWithUsage, setUsageSink, type VisionRender } from '@marsa/platform';
import type { LayoutDoc } from '@marsa/kernel';
import { newTenant, setupDb } from './testkit.ts';

/**
 * One model call is ONE row in llm_usage, and one line in MARSA_USAGE_LOG, on every path. This feeds the per-module cost on the operator screen and what a company is charged, so a call counted
 * twice would overcharge. The model is faked at the network (the SDK, usageFetch and the sink are the real ones), so every HTTP request the fake sees is a call that was paid for; the rows must equal it.
 * The paths: the provider on its own, the recording path (a cassette in record or fill mode wrapping it: it used to write a second line to the log), a replay (no call, no row), a repaired answer
 * (two calls, two rows: a row per call, not per answer), a classification, and the routed escalation to the stronger model that reads the page image.
 */
let db: Db, T: string, dir: string, log: string;
let calls = 0;
let answers: string[] = [];
const text = (t: string) => JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: t }], usage: { input_tokens: 1200, output_tokens: 80 } });
const fake = (async () => { calls++; return new Response(text(answers.shift() ?? '{"ok":true}'), { status: 200, headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch;
const saved = { key: process.env.ANTHROPIC_API_KEY, log: process.env.MARSA_USAGE_LOG };

const rows = () => withTenant(db, T, async (t) => (await t.query(`SELECT id, task, model, input_tokens AS inp, output_tokens AS out, module FROM llm_usage ORDER BY id`)).rows);
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { label: string; in: number; out: number; tenant: string }) : []);
const claude = () => new ClaudeLlmProvider({ extractModel: 'claude-haiku-5-5', classifyModel: 'claude-haiku-5-5', client: anthropicClient({ ANTHROPIC_API_KEY: 'test-key' } as never, fake) });
const generateReq = (user: string) => ({ purpose: 'vision_escalation', promptVersion: 'p1', model: 'claude-sonnet-5-5', effort: 'low' as const, system: 's', user, schema: { type: 'object' }, validate: (x: unknown) => ((x as { ok?: boolean })?.ok ? { success: true as const, data: x as { ok: boolean } } : { success: false as const, error: 'no ok' }) });
const inTenant = <R>(fn: () => Promise<R>) => runWithUsage({ tenantId: T }, fn);
/** Rows and log lines gained, and calls made, by one thing. */
async function counted(fn: () => Promise<unknown>) {
  const [r0, l0, c0] = [(await rows()).length, lines().length, calls];
  await inTenant(fn);
  return { calls: calls - c0, rows: (await rows()).length - r0, lines: lines().length - l0 };
}

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'UsageOnce');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-once-')); log = path.join(dir, 'usage.jsonl');
  process.env.ANTHROPIC_API_KEY = 'test-key'; process.env.MARSA_USAGE_LOG = log;
  installUsageSink(db);
});
afterAll(async () => {
  setUsageSink(null);
  for (const [k, v] of [['ANTHROPIC_API_KEY', saved.key], ['MARSA_USAGE_LOG', saved.log]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(dir, { recursive: true, force: true }); await db.end();
});

describe('a model call is one llm_usage row and one log line', () => {
  it('the provider on its own: one call, one row, one line, with its task, model, tokens and module', async () => {
    const n = await counted(() => claude().generate(generateReq('direct')));
    expect(n).toEqual({ calls: 1, rows: 1, lines: 1 });
    expect((await rows()).at(-1)).toMatchObject({ task: 'unnamed', model: 'claude-sonnet-5-5', inp: 1200, out: 80 });
  });
  it('the recording path (a cassette in record mode wrapping the provider): one call, one row, one line; the task is the one the port names', async () => {
    const rec = new CassetteLlmProvider(claude(), dir, 'record', llmModels());
    const n = await counted(() => rec.generate(generateReq('recorded')));
    expect(n).toEqual({ calls: 1, rows: 1, lines: 1 });
    const last = (await rows()).at(-1)!;
    expect(last).toMatchObject({ task: 'generate vision_escalation', inp: 1200, out: 80 });
    expect(lines().at(-1)).toMatchObject({ label: 'generate vision_escalation', in: 1200, out: 80, tenant: T });
  });
  it('the fill path records one call too, and a replay of what it recorded is no call, no row, no line', async () => {
    const fill = new CassetteLlmProvider(claude(), dir, 'fill', llmModels());
    expect(await counted(() => fill.generate(generateReq('filled')))).toEqual({ calls: 1, rows: 1, lines: 1 });
    expect(await counted(() => fill.generate(generateReq('filled')))).toEqual({ calls: 0, rows: 0, lines: 0 });
    const cassette = new CassetteLlmProvider(null, dir, 'cassette', llmModels());
    expect(await counted(() => cassette.generate(generateReq('recorded')))).toEqual({ calls: 0, rows: 0, lines: 0 });
  });
  it('an answer repaired by a second call is two calls and two rows: a row per call, never a row per answer and never three', async () => {
    answers = ['not json', '{"ok":true}'];
    const rec = new CassetteLlmProvider(claude(), dir, 'record', llmModels());
    expect(await counted(() => rec.generate(generateReq('needs a repair')))).toEqual({ calls: 2, rows: 2, lines: 2 });
  });
  it('a classification through the recording path: one call, one row, one line', async () => {
    answers = ['{"candidates":[{"doc_type":"supplier_invoice","confidence":"certain"}],"cues":["INVOICE"]}'];
    const rec = new CassetteLlmProvider(claude(), dir, 'record', llmModels());
    const layout = { pages: [{ page: 1, width: 1, height: 1, blocks: [{ id: 'b1', page: 1, text: 'FREIGHT INVOICE', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } }] }], pageCount: 1, source: 'pdf-text', provider: 'test' } as unknown as LayoutDoc;
    const n = await counted(() => rec.classify(layout, ['supplier_invoice', 'forwarder_invoice']));
    expect(n).toEqual({ calls: 1, rows: 1, lines: 1 });
    expect((await rows()).at(-1)).toMatchObject({ task: 'classify' });
  });
  it('the routed escalation: the stronger model reading the page image is one call, one row, one line, under its own task', async () => {
    answers = ['{"fields":[{"path":"refs.bl_no","value":"SWB-SYN-3001"}]}'];
    const rec = new CassetteLlmProvider(claude(), dir, 'record', llmModels());
    const cand = { path: 'refs.bl_no', type: 'reference', raw: 'SWB-SYN-300l', norm: null, confidence: 0.5, reasons: ['low confidence'], page: 1, bbox: { x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.12 }, blockIds: ['b1'], critical: true } as unknown as FieldCandidate;
    const paths = new Map([['refs.bl_no', ['low_confidence']]]);
    expect(regionsFor([cand], new Set(paths.keys()))).toHaveLength(1);
    const render: VisionRender = { pages: new Map([[1, { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' as const }]]), crops: new Map([['refs.bl_no', { bytes: new Uint8Array([4, 5, 6]), mimeType: 'image/png' as const }]]) };
    const before = (await rows()).length;
    const n = await counted(() => visionEscalate(rec, 'claude-sonnet-5-5', render, 'supplier_invoice', [cand], paths, new Map()));
    expect(n).toEqual({ calls: 1, rows: 1, lines: 1 });
    expect((await rows()).slice(before)).toEqual([expect.objectContaining({ task: 'generate vision_escalation', model: 'claude-sonnet-5-5' })]);
  });
  it('over the whole run, the rows are exactly the calls the network saw, and the log has one line per row', async () => {
    const all = await rows();
    expect(all).toHaveLength(calls);
    expect(lines()).toHaveLength(all.length);
    expect(new Set(all.map((r) => r.id)).size).toBe(all.length);
  });
});
