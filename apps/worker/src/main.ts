import { Worker } from 'bullmq';
import { loadEnv } from '@marsa/db/env';
import { BullJobQueue, createDeps, handleJob, QUEUE_NAMES, redisConnection, type Job } from '@marsa/module-consistency';


loadEnv();
const selected = (process.env.WORKER_QUEUES ?? 'extract,reconcile').split(',').map((s) => s.trim()) as Array<keyof typeof QUEUE_NAMES>;
const queue = new BullJobQueue();
const deps = await createDeps({ queue });

const workers = selected.map((name) => {
  // attemptsMade counts earlier failed tries; BullMQ retries while attemptsMade + 1 < attempts
  const w = new Worker<Job>(QUEUE_NAMES[name], async (job) => handleJob(deps, job.data, { finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) }), {
    connection: redisConnection(),
    concurrency: name === 'extract' ? 4 : 2,
  });
  w.on('failed', (job, err) => console.error(`[${name}] job ${job?.id} failed: ${err.message}`));
  w.on('completed', (job) => console.log(`[${name}] ${job.id} done`));
  return w;
});
console.log(`worker consuming: ${selected.join(', ')}`);

const shutdown = async () => {
  await Promise.all(workers.map((w) => w.close()));
  await queue.close();
  await deps.db.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
