// The worker: scheduled and queued work. It writes drafts, cards, alerts and timeline entries only; it can never send mail
// (apps/api/test/no-auto-send.unit.test.ts proves the worker cannot reach the send door).
import { Queue, Worker } from 'bullmq';
import { assertRuntimeRole, createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { installUsageSink, jsonReaderFromEnv } from '@spot/llm';
import { alertUnclaimedAll, pollAll, sweepAll } from './intake.ts';

loadEnv();
const connection = { url: process.env.REDIS_URL ?? 'redis://127.0.0.1:6389', maxRetriesPerRequest: null as null };
const db = createPool();
await assertRuntimeRole(db);
installUsageSink(db);               // no model call is made without a usage record
const reader = jsonReaderFromEnv(); // null unless a model is switched on: then the rules read everything

const every = (name: string, seconds: number) => ({ name, seconds });
const PASSES = [every('poll', Number(process.env.WORKER_POLL_SECONDS ?? 30)), every('unclaimed', Number(process.env.WORKER_UNCLAIMED_SECONDS ?? 300)), every('sweep', Number(process.env.WORKER_SWEEP_SECONDS ?? 300))];
const queue = new Queue('spot', { connection: { ...connection } });
for (const p of PASSES) await queue.upsertJobScheduler(p.name, { every: p.seconds * 1000 }, { name: p.name });

let polling = false;   // one read pass at a time
const worker = new Worker('spot', async (job) => {
  if (job.name === 'poll') {
    if (polling) return;
    polling = true;
    try { const n = await pollAll(db, { reader }); if (n && process.env.WORKER_LOG === '1') console.log(`[worker] ${n} mail(s) handled`); } finally { polling = false; }
  } else if (job.name === 'unclaimed') await alertUnclaimedAll(db);
  else if (job.name === 'sweep') await sweepAll(db);
}, { connection: { ...connection } });
worker.on('failed', (j, e) => console.error(`[worker] ${j?.name} failed: ${e.message}`));
console.log('worker started');

const stop = async () => { await worker.close(); await queue.close(); await db.end(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
