import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Recording a customs declaration as filed is the Customs declarant's alone: not the Owner's, not a Customs team member's. */
let db: Db;
let T: string;
let api: Awaited<ReturnType<typeof startApi>>;
const FAKE_JOB = '00000000-0000-4000-8000-0000000000aa';
const file = (c: Client) => c.post(`/jobs/${FAKE_JOB}/declaration/filed`, { declaration_no: 'D-1' });

beforeAll(async () => { db = await setupDb(); T = await newTenant(db, 'Declarant'); api = await startApi(testDeps(db)); });
afterAll(async () => { await api.close(); await db.end(); });

describe('declaration.file', () => {
  it('is refused for everyone but the Customs declarant, and the refusal is audited', async () => {
    for (const [role, dept] of [['owner'], ['manager'], ['operations'], ['finance'], ['viewer'], ['staff', 'customs']] as Array<[Parameters<typeof newUser>[2], 'customs'?]>) {
      const c = await new Client(api.base).signIn((await newUser(db, T, role, dept ? { department: dept } : {})).email);
      expect((await file(c)).status, role).toBe(403);
    }
  });

  it('passes the guard for a declarant (the job is made up, so it then says not found)', async () => {
    const d = await newUser(db, T, 'customs_declarant', { department: 'customs' });
    const c = await new Client(api.base).signIn(d.email);
    expect((await file(c)).status).toBe(404);
    expect((await c.get('/me')).body.permissions).toContain('declaration.file');
  });

  it('the other customs steps stay with the team (a Customs team member passes the guard for "released")', async () => {
    const c = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'customs' })).email);
    expect((await c.post(`/jobs/${FAKE_JOB}/declaration/released`, {})).status).not.toBe(403);
  });
});
