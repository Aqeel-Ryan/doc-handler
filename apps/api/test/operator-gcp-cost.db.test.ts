import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator } from '@marsa/access';
import type { Db } from '@marsa/db';
import { Client, setupDb, startApi, testDeps } from './helpers.ts';

/** The cloud cost page's API: operator only, and honest when the billing export is not set up. */
let db: Db, api: Awaited<ReturnType<typeof startApi>>, OP: Client;
const run = randomUUID().slice(0, 6), OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
beforeAll(async () => {
  delete process.env.GCP_BILLING_TABLE;
  db = await setupDb(); api = await startApi(testDeps(db));
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
  OP = new Client(api.base); await OP.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD });
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

describe('GET /operator/gcp-cost', () => {
  it('says it is not set up, with the reason, rather than showing zero', async () => {
    const r = await OP.get('/operator/gcp-cost?days=7');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ days: 7, enabled: false, reason: expect.stringMatching(/GCP_BILLING_TABLE/) });
  });
  it('is for the operator only', async () => {
    expect((await new Client(api.base).get('/operator/gcp-cost')).status).toBe(401);
  });
});
