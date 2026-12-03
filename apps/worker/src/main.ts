// The worker: scheduled and queued work. It writes drafts, alerts and timeline entries only; it can never send mail
// (apps/api/test/no-auto-send.unit.test.ts proves the worker cannot reach the mail package).
// Round 1: the queue, a heartbeat, and the company walk the later rounds hang their passes on.
import { Queue, Worker } from 'bullmq';
import { assertRuntimeRole, createPool, withoutTenant } from '@spot/db';
import { loadEnv } from '@spot/db/env';

loadEnv();
const connection = { url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6389', maxRetriesPerRequest: null as null };
const db = createPool();
await assertRuntimeRole(db);

const queue = new Queue('spot', { connection: { ...connection } });
await queue.upsertJobScheduler('heartbeat', { every: Number(process.env.WORKER_TICK_SECONDS ?? 60) * 1000 }, { name: 'heartbeat' });

/** Every company, for passes that run for each. (The directory is readable before a company is known.) */
export const companies = () => withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));

const worker = new Worker('spot', async (job) => {
  if (job.name === 'heartbeat') { const n = (await companies()).length; if (process.env.WORKER_LOG === '1') console.log(`[worker] heartbeat: ${n} companies`); }
}, { connection: { ...connection } });
worker.on('failed', (j, e) => console.error(`[worker] job ${j?.name} failed: ${e.message}`));
console.log('worker started');

const stop = async () => { await worker.close(); await queue.close(); await db.end(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
