import { Queue } from 'bullmq';
import type { Job, JobQueue } from '@marsa/kernel';

/**
 * Redis is transport only (SPEC §4). One BullMQ queue per job type so a worker image selects its
 * work with WORKER_QUEUES. Every job is idempotent: re-delivery re-runs extraction against the
 * content-hash cache and reconcile produces a delta.
 */
export const QUEUE_NAMES = { extract: 'marsa-extract', reconcile: 'marsa-reconcile' } as const;

export function redisConnection() {
  const u = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  // redis://host:port/5 selects Redis database 5 (the end-to-end tests use one of their own so a dev worker never takes their jobs).
  const db = Number(u.pathname.replace('/', ''));
  return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, maxRetriesPerRequest: null, ...(Number.isInteger(db) && db > 0 ? { db } : {}) };
}

export class BullJobQueue implements JobQueue {
  private readonly queues = {
    extract: new Queue(QUEUE_NAMES.extract, { connection: redisConnection() }),
    reconcile: new Queue(QUEUE_NAMES.reconcile, { connection: redisConnection() }),
  };

  async enqueue(job: Job): Promise<void> {
    const opts = { attempts: 5, backoff: { type: 'exponential' as const, delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000 };
    if (job.type === 'extract') {
      const jobId = `extract-${job.documentVersionId}`;
      // BullMQ ignores an add whose jobId is still retained, finished or not. Drop a finished one so a
      // deliberate re-run (retry, type change) happens; a waiting or active one still dedupes.
      const prev = await this.queues.extract.getJob(jobId);
      if (prev && ((await prev.isCompleted()) || (await prev.isFailed()))) await prev.remove();
      await this.queues.extract.add('extract', job, { ...opts, jobId });
    } else {
      // Debounce: a burst of uploads on one shipment collapses into one reconcile.
      await this.queues.reconcile.add('reconcile', job, { ...opts, jobId: `reconcile-${job.shipmentId}`, delay: 1500 });
    }
  }

  async close() {
    await Promise.all(Object.values(this.queues).map((q) => q.close()));
  }
}

/** Dev reset only: drops every job, including active and failed ones. */
export async function obliterateQueues(): Promise<string[]> {
  for (const name of Object.values(QUEUE_NAMES)) {
    const q = new Queue(name, { connection: redisConnection() });
    await q.obliterate({ force: true });
    await q.close();
  }
  return Object.values(QUEUE_NAMES);
}
