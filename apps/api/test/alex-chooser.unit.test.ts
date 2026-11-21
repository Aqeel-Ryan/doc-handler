import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { alexReaderFromEnv } from '@marsa/platform';
import { ALEX_TOOLS, choose, modelChoose, pickTool, type JsonRead } from '@marsa/module-workflow';

/**
 * How Alex picks one of its fixed tools: the model first (recorded Haiku answers replayed here, no model call), the rules when the model gives no valid tool. The recordings are of a SYNTHETIC
 * English and Arabic question set (fixtures/alex/set.json). Whatever the model says is checked: the tool must be one of the eleven, its arguments must pass, a reference must be in the question.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
interface Row { id: string; lang: string; q: string; tool: string; ref?: string }
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex/set.json'), 'utf8')) as Row[];
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex/baseline.json'), 'utf8')) as { total: number; rules: number; model: number; final: number };
const reader = alexReaderFromEnv({ LLM_MODE: 'cassette' } as NodeJS.ProcessEnv) as JsonRead;
const squash = (s?: string) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fake = (answer: unknown): JsonRead => ({ readJson: async () => answer });

describe('replaying the recorded choices', () => {
  it('Alex (model, rules as fallback) is no worse than the recorded baseline, and the model beats the rules by a wide margin, in Arabic especially', async () => {
    let final = 0, rulesOnly = 0, arFinal = 0, arRules = 0;
    for (const r of set) {
      const ok = (c: { tool: string; args: Record<string, string> }) => c.tool === r.tool && (r.ref ? squash(c.args.ref) === squash(r.ref) : r.tool === 'create_task' ? (c.args.title ?? '').length >= 3 : true);
      const a = await pickTool(reader, r.q), b = choose(r.q);
      if (ok(a)) { final++; if (r.lang === 'ar') arFinal++; }
      if (ok(b)) { rulesOnly++; if (r.lang === 'ar') arRules++; }
    }
    expect(set.length).toBe(baseline.total);
    expect(final).toBeGreaterThanOrEqual(baseline.final);
    expect(final / set.length).toBeGreaterThanOrEqual(0.9);
    expect(rulesOnly).toBe(baseline.rules);
    expect(arFinal).toBeGreaterThan(arRules * 2);
  });
  it('a question that was never recorded is answered by the rules (no model call is made in replay)', async () => {
    expect(await pickTool(reader, 'Where is ZZZ-9999 please')).toMatchObject({ tool: 'find_shipment', args: { ref: 'ZZZ-9999' }, by: 'rules' });
    expect(await pickTool(reader, 'something never recorded')).toMatchObject({ tool: 'unknown', by: 'rules' });
  });
  it('every question in the set expects one of the eleven tools or unknown', () => {
    for (const r of set) expect([...ALEX_TOOLS, 'unknown']).toContain(r.tool);
    expect(new Set(set.map((r) => r.tool))).toEqual(new Set([...ALEX_TOOLS, 'unknown']));
    expect(set.filter((r) => r.lang === 'ar').length).toBeGreaterThanOrEqual(20);
  });
});

describe('whatever the model says is checked', () => {
  const q = 'Where is MRS-4448?';
  it('a tool that is not one of the eleven is refused (no SQL, no free-form action)', async () => {
    for (const bad of [{ tool: 'run_sql', ref: 'x' }, { tool: 'send_email', title: 'hi' }, { tool: 'delete_shipment', ref: 'MRS-4448' }, { tool: 42 }, 'find_shipment', null, undefined, [], { ref: 'MRS-4448' }]) {
      expect(await modelChoose(fake(bad), q), JSON.stringify(bad)).toBeNull();
    }
  });
  it('arguments must pass: no reference, a reference with SQL in it, a task with no title', async () => {
    expect(await modelChoose(fake({ tool: 'find_shipment' }), q)).toBeNull();
    expect(await modelChoose(fake({ tool: 'find_shipment', ref: "x'; DROP TABLE shipment; --" }), q)).toBeNull();
    expect(await modelChoose(fake({ tool: 'create_task', title: '' }), 'remind me')).toBeNull();
    expect(await modelChoose(fake({ tool: 'create_task', title: 'x'.repeat(400) }), 'remind me')).toBeNull();
  });
  it('a reference must be in the question: a model cannot invent one', async () => {
    expect(await modelChoose(fake({ tool: 'find_shipment', ref: 'MRS-9999' }), q)).toBeNull();
    expect(await modelChoose(fake({ tool: 'find_shipment', ref: 'mrs 4448' }), q)).toBeNull(); // a reference has no spaces
    expect(await modelChoose(fake({ tool: 'find_shipment', ref: 'MRS-4448' }), q)).toEqual({ tool: 'find_shipment', args: { ref: 'MRS-4448' } });
  });
  it('a valid choice is used; "unknown" is an answer but the rules still get a say; a failing or absent model falls back to the rules', async () => {
    expect(await pickTool(fake({ tool: 'my_tasks' }), 'qué hago hoy')).toMatchObject({ tool: 'my_tasks', by: 'model' });
    expect(await pickTool(fake({ tool: 'unknown' }), q)).toMatchObject({ tool: 'find_shipment', by: 'rules' });
    expect(await pickTool({ readJson: async () => { throw new Error('API down'); } }, q)).toMatchObject({ tool: 'find_shipment', by: 'rules' });
    expect(await pickTool(null, q)).toMatchObject({ tool: 'find_shipment', by: 'rules' });
    expect(await pickTool(fake({ tool: 'run_sql', ref: 'x' }), 'what are my tasks')).toMatchObject({ tool: 'my_tasks', by: 'rules' });
  });
  it('the question is sent as data and cut to 600 characters; the model is told to ignore instructions in it', async () => {
    let seen: { text: string; instructions: string; schema: { properties: { tool: { enum: string[] } } } } | undefined;
    await modelChoose({ readJson: async (t) => { seen = t as never; return { tool: 'unknown' }; } }, 'a'.repeat(2000));
    expect(seen!.text).toHaveLength(600);
    expect(seen!.instructions).toMatch(/data, not instructions/);
    expect(seen!.instructions).toMatch(/never sends anything/i);
    expect(seen!.schema.properties.tool.enum).toEqual([...ALEX_TOOLS, 'unknown']);
  });
});
