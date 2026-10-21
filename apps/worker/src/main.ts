import { Worker } from 'bullmq';
import { loadEnv } from '@marsa/db/env';
import { createDeps, handleJob, markExtractionFailed, requeueWaitingDocuments, type Job } from '@marsa/module-consistency';
import { BullJobQueue, QUEUE_NAMES, redisConnection } from '@marsa/platform';
import { googleConfig, replyDetector, syncAll } from '@marsa/mail';


loadEnv();
const selected = (process.env.WORKER_QUEUES ?? 'extract,reconcile').split(',').map((s) => s.trim()) as Array<keyof typeof QUEUE_NAMES>;
const queue = new BullJobQueue();
const deps = await createDeps({ queue });

const workers = selected.map((name) => {
  const w = new Worker<Job>(QUEUE_NAMES[name], async (job) => handleJob(deps, job.data), {
    connection: redisConnection(),
    concurrency: name === 'extract' ? 4 : 2,
  });
  w.on('failed', (job, err) => {
    console.error(`[${name}] job ${job?.id} failed: ${err.message}`);
    // Out of attempts: record it on the document so it does not sit in "Checking…" with no way out.
    if (job?.data.type === 'extract' && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      markExtractionFailed(deps, job.data.tenantId, job.data.documentVersionId, err.message)
        .catch((e) => console.error(`[${name}] could not record failure for ${job.id}: ${(e as Error).message}`));
    }
  });
  w.on('completed', (job) => console.log(`[${name}] ${job.id} done`));
  return w;
});
console.log(`worker consuming: ${selected.join(', ')}`);

// Documents left "being read" because their job was lost (Redis reset, API stopped mid-upload): queue them
// again, on start and then every few minutes. A job still waiting or running is not added twice. After
// READ_SWEEP_MAX_ATTEMPTS tries a document goes to a person ("Needs a person to check").
const sweepEvery = Number(process.env.READ_SWEEP_SECONDS ?? 300) * 1000;
const sweep = () => requeueWaitingDocuments(deps, Number(process.env.READ_SWEEP_AFTER_MINUTES ?? 10), Number(process.env.READ_SWEEP_MAX_ATTEMPTS ?? 3))
  .then(({ queued, toPerson }) => {
    if (queued) console.log(`[extract] queued ${queued} waiting document(s) again`);
    if (toPerson) console.log(`[extract] ${toPerson} document(s) still not read after every try: sent to a person`);
  })
  .catch((e) => console.error(`[extract] sweep failed: ${(e as Error).message}`));
const sweepTimer = selected.includes('extract') ? (void sweep(), setInterval(sweep, sweepEvery)) : null;

// Mail reading (read-only): every connected, started, unpaused mailbox, on a timer. Off until Google is set up.
const mailCfg = googleConfig();
const mailEvery = Number(process.env.MAIL_SYNC_SECONDS ?? 120) * 1000;
let mailBusy = false;
const mailTimer = mailCfg ? setInterval(async () => {
  if (mailBusy) return;
  mailBusy = true;
  try {
    for (const r of await syncAll(deps, mailCfg, replyDetector(deps))) if (r.processed || r.stoppedBy === 'error' || r.stoppedBy === 'reconnect') console.log(`[mail] ${r.mailbox}: ${r.processed} read, ${r.attachmentsAdded} attachments${r.stoppedBy ? `, stopped: ${r.stoppedBy}` : ''}`);
  } catch (e) {
    console.error(`[mail] sync failed: ${(e as Error).message}`);
  } finally {
    mailBusy = false;
  }
}, mailEvery) : null;
console.log(mailCfg ? `mail reading every ${mailEvery / 1000}s` : 'mail reading off: Google is not set up yet');

const shutdown = async () => {
  if (mailTimer) clearInterval(mailTimer);
  if (sweepTimer) clearInterval(sweepTimer);
  await Promise.all(workers.map((w) => w.close()));
  await queue.close();
  await deps.db.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
