import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany } from '../../../tools/dev/testkit.ts';
import { installUsageSink, recordUsage, runWithUsage, setUsageSink } from '../src/index.ts';

// Round 4.1 (decision 70): the kinds and counts blacked out by the local reading step reach llm_usage.blacked_out (migration 0069). Counts only, never the text.
let tenant: string;
beforeAll(async () => { tenant = await makeCompany(); });
afterEach(() => setUsageSink(null));
afterAll(closeDbs);

describe('llm_usage.blacked_out', () => {
  it('an image call stores the kinds and counts (and {} when nothing was found); a text call stores null; anything that is not a class name and a count is dropped', async () => {
    installUsageSink(appDb());
    await runWithUsage({ tenantId: tenant }, async () => {
      await runWithUsage({ blackedOut: { CUSTOMER_PERSON: 1, OUTSIDE_EMAIL: 2 } }, () => recordUsage({ task: 'vision-read', model: 'claude-sonnet-5-5', status: 'replayed' }, {}));
      await runWithUsage({ blackedOut: {} }, () => recordUsage({ task: 'vision-read-second', model: 'claude-sonnet-5-5', status: 'replayed' }, {}));
      await runWithUsage({ blackedOut: { 'Mona Farid': 1, COLLEAGUE: 1 } }, () => recordUsage({ task: 'vision-read', model: 'claude-sonnet-5-5', status: 'replayed' }, {}));
      await recordUsage({ task: 'enquiry', model: 'claude-haiku-5-5', status: 'replayed' }, {});
    });
    const rows = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT task, blacked_out FROM llm_usage ORDER BY id`)).rows);
    expect(rows.map((r) => r.blacked_out)).toEqual([{ CUSTOMER_PERSON: 1, OUTSIDE_EMAIL: 2 }, {}, { COLLEAGUE: 1 }, null]);
    expect(JSON.stringify(rows)).not.toContain('Mona');
  });
});
