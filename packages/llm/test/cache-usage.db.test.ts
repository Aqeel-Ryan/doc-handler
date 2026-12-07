import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { installUsageSink, recordUsage, runWithUsage, setUsageSink } from '../src/index.ts';

// Round 3.3, P12: the two prompt-cache counts reach llm_usage (migration 0067). Counts only: no prompt or answer text.
let tenant: string;
beforeAll(async () => { tenant = await makeCompany(); });
afterEach(() => setUsageSink(null));
afterAll(closeDbs);

describe('llm_usage cache columns', () => {
  it('a call writes the cache tokens it was charged for; a replay writes none', async () => {
    installUsageSink(appDb());
    await runWithUsage({ tenantId: tenant }, async () => {
      await recordUsage({ task: 'partner-quote', model: 'claude-sonnet-5-5', status: 'ok', input: 900, output: 300, cacheWrite: 0, cacheRead: 3100 }, {});
      await recordUsage({ task: 'partner-quote', model: 'claude-sonnet-5-5', status: 'replayed', input: 900, output: 300 }, {});
    });
    const rows = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT status, cache_creation_input_tokens, cache_read_input_tokens, cost FROM llm_usage ORDER BY id`)).rows);
    expect(rows.map((r) => [r.status, r.cache_creation_input_tokens, r.cache_read_input_tokens])).toEqual([['ok', 0, 3100], ['replayed', null, null]]);
    expect(Number(rows[0].cost)).toBeCloseTo((900 * 2 + 3100 * 2 * 0.1 + 300 * 10) / 1e6, 6);
  });
});
