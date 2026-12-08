import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { JsonTask } from '@spot/kernel';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { createGateway, EMPTY_DICTIONARY, fixedDictionary, installUsageSink, runWithUsage, setUsageSink, UsageSinkMissing, writeCassette, type MessagesCreate } from '../src/index.ts';

const EMPTY = fixedDictionary(EMPTY_DICTIONARY);   // through the gateway (decision 28); nothing in these texts is shielded

const MAIL = 'Please quote 1x20GP Hamad to Nhava Sheva. Synthetic Sender, Synthetic Freight LLC.';
const task: JsonTask = { name: 'mail-classify', instructions: 'Classify.', schema: { type: 'object' }, text: MAIL };
const HAIKU = 'claude-haiku-5-5';
const client = (): MessagesCreate & { n: number } => {
  const c = { n: 0, beta: { messages: { create: async () => { c.n++; return { content: [{ type: 'text', text: '{"kind":"enquiry"}' }], stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 200 } }; } } } };
  return c;
};

let tenant: string;
let dir: string;
const rows = () => withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT * FROM llm_usage ORDER BY id`)).rows);

beforeAll(async () => { tenant = await makeCompany(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-db-')); });
afterEach(() => setUsageSink(null));
afterAll(async () => { fs.rmSync(dir, { recursive: true, force: true }); await closeDbs(); });

describe('llm_usage', () => {
  it('a live call writes task, model, tokens, cost and no mail text', async () => {
    installUsageSink(appDb());
    const r = createGateway({ dictionary: EMPTY, mode: 'live', dir, client: client(), env: {} as never });
    expect(await runWithUsage({ tenantId: tenant }, () => r.readJson(task))).toEqual({ kind: 'enquiry' });
    const [row] = await rows();
    expect(row).toMatchObject({ tenant_id: tenant, task: 'mail-classify', model: HAIKU, status: 'ok', input_tokens: 2000, output_tokens: 200, currency: 'USD' });
    expect(Number(row.cost)).toBeCloseTo(0.0003, 6); // 2000 x 0.10 + 200 x 0.50, per million
    expect(JSON.stringify(row)).not.toContain('Hamad');
    expect(JSON.stringify(row)).not.toContain('Synthetic');
  });
  it('a call with no sink is refused, and the model is not called', async () => {
    const c = client();
    const r = createGateway({ dictionary: EMPTY, mode: 'live', dir, client: c, env: {} as never });
    await expect(runWithUsage({ tenantId: tenant }, () => r.readJson(task))).rejects.toBeInstanceOf(UsageSinkMissing);
    expect(c.n).toBe(0);
    expect(await rows()).toHaveLength(1);
  });
  it('a replayed cassette is logged as replayed with cost 0', async () => {
    installUsageSink(appDb());
    const c = client();
    const r = createGateway({ dictionary: EMPTY, mode: 'replay', dir, client: c, env: {} as never });
    // the cassette of the SHIELDED request (round 4.0: "Synthetic Freight LLC" is a company by its legal form and is shielded, so the unshielded task's file is not the one replayed)
    writeCassette((await r.cassetteFileOf(task))!, { task: task.name, model: HAIKU, input_tokens: 2000, output_tokens: 200, answer: { kind: 'enquiry' } });
    expect(await runWithUsage({ tenantId: tenant }, () => r.readJson(task))).toEqual({ kind: 'enquiry' });
    expect(c.n).toBe(0);
    const all = await rows();
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ status: 'replayed', task: 'mail-classify', model: HAIKU });
    expect(Number(all[1].cost)).toBe(0);
  });
  it('a failed call is logged as failed', async () => {
    installUsageSink(appDb());
    const bad: MessagesCreate = { beta: { messages: { create: async () => { throw new Error('boom'); } } } };
    const quiet = console.error; console.error = () => undefined;
    try {
      const r = createGateway({ dictionary: EMPTY, mode: 'live', dir, client: bad, env: {} as never });
      expect(await runWithUsage({ tenantId: tenant }, () => r.readJson({ ...task, text: 'another' }))).toBeNull();
      expect(r.failures).toBe(1);
    } finally { console.error = quiet; }
    expect((await rows()).at(-1)).toMatchObject({ status: 'failed', cost: null, input_tokens: null });
  });
});
