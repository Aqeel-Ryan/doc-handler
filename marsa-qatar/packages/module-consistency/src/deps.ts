import type { Db } from '@marsa/db';
import type { LlmProvider, MalwareScanner, ObjectStore, OcrProvider, ReferenceData, Rule, VisionReader } from '@marsa/kernel';

export type Job =
  | { type: 'extract'; tenantId: string; documentVersionId: string }
  | { type: 'reconcile'; tenantId: string; shipmentId: string };

export interface JobQueue {
  enqueue(job: Job): Promise<void>;
}

export interface Deps {
  db: Db;
  store: ObjectStore;
  scanner: MalwareScanner;
  ocr: OcrProvider;
  llm: LlmProvider;
  /** Dual read for OCR-sourced documents. Absent: scanned values are never auto-applied. */
  vision?: VisionReader | null;
  ref: ReferenceData;
  rules: Rule[];
  queue: JobQueue;
  now: () => Date;
  maxPagesWithoutConfirmation: number;
}

/** Runs jobs in-process, sequentially, to completion. Used by tests and the corpus runner. */
export class InlineQueue implements JobQueue {
  private readonly pending: Job[] = [];
  private running = false;
  handler: ((job: Job) => Promise<void>) | null = null;

  async enqueue(job: Job): Promise<void> {
    // collapse duplicate reconciles already waiting
    if (job.type === 'reconcile' && this.pending.some((j) => j.type === 'reconcile' && j.shipmentId === job.shipmentId)) return;
    this.pending.push(job);
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.length) await this.handler!(this.pending.shift()!);
    } finally {
      this.running = false;
    }
  }
}
