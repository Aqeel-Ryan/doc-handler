import { Queue } from 'bullmq';
import type { Job, JobQueue } from '../deps.ts';

/**
 * Redis is transport only (SPEC §4). One BullMQ queue per job type so a worker image selects its
 * work with WORKER_QUEUES. Every job is idempotent: re-delivery re-runs extraction against the
 * content-hash cache and reconcile produces a delta.
 */
export const QUEUE_NAMES = { extract: 'marsa-extract', reconcile: 'marsa-reconcile' } as const;

export function redisConnection() {
  const u = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, maxRetriesPerRequest: null };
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
      await this.clearFinished(this.queues.extract, jobId);
      await this.queues.extract.add('extract', job, { ...opts, jobId });
    } else {
      // Debounce: a burst of uploads on one shipment collapses into one reconcile.
      const jobId = `reconcile-${job.shipmentId}`;
      await this.clearFinished(this.queues.reconcile, jobId);
      await this.queues.reconcile.add('reconcile', job, { ...opts, jobId, delay: 1500 });
    }
  }

  /**
   * add() with a job id that still exists is ignored, and finished jobs are kept (removeOnComplete,
   * removeOnFail). Without this a re-extract or a later reconcile with the same id never runs.
   * A waiting, delayed or active job is left in place: that is the debounce.
   */
  private async clearFinished(queue: Queue, jobId: string) {
    const prior = await queue.getJob(jobId);
    if (prior && ((await prior.isCompleted()) || (await prior.isFailed()))) await prior.remove();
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
