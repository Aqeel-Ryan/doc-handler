import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { installUsageSink, runWithUsage, setUsageSink, tracked, usageFetch } from '@marsa/platform';
import { newTenant, setupDb } from './helpers.ts';

/** A model call made for a company is recorded in llm_usage, against that company only. */
let db: Db, A: string, B: string;
const fake = (async () => new Response(JSON.stringify({ model: 'claude-haiku-5-5', usage: { input_tokens: 500, output_tokens: 40 } }), { status: 200 })) as unknown as typeof fetch;
beforeAll(async () => { db = await setupDb(); A = await newTenant(db, 'UsageA'); B = await newTenant(db, 'UsageB'); installUsageSink(db); });
afterAll(async () => { setUsageSink(null); await db.end(); });

describe('llm_usage', () => {
  it('a call is recorded with its task, model and tokens, against its company; another company cannot see it', async () => {
    await runWithUsage({ tenantId: A }, () => tracked('structure supplier_invoice', () => usageFetch(fake, { LLM_PRICES: '{"claude-haiku-5-5":{"in":1,"out":5,"currency":"USD"}}' } as never)('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' })));
    expect(await withTenant(db, A, async (t) => (await t.query(`SELECT task, model, input_tokens, output_tokens, cost::float8 AS cost, trim(currency) AS currency FROM llm_usage`)).rows)).toEqual([{ task: 'structure supplier_invoice', model: 'claude-haiku-5-5', input_tokens: 500, output_tokens: 40, cost: 0.0007, currency: 'USD' }]);
    expect(await withTenant(db, B, async (t) => Number((await t.query(`SELECT count(*) AS n FROM llm_usage`)).rows[0].n))).toBe(0);
  });
  it('a call with no company does not fail and writes nothing to the database', async () => {
    await usageFetch(fake, {} as never)('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' });
    expect(await withTenant(db, A, async (t) => Number((await t.query(`SELECT count(*) AS n FROM llm_usage`)).rows[0].n))).toBe(1);
  });
});
