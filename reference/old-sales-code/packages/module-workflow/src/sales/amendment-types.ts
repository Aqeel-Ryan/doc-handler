import type { JobRow } from '../jobs.ts';
import type { Ambiguity, Assumption } from './ambiguity.ts';

/** A change the customer asked for in a mail, held until a person applies or dismisses it (stored in job.details.pending_amendment). */
export interface PendingAmendment {
  mail_hash: string; from: string; at: string; reason: string;
  changes: Record<string, { from: unknown; to: unknown }>; ambiguities: Ambiguity[]; assumptions: Assumption[]; replaces_earlier?: boolean;
}

export const pendingAmendment = (job: Pick<JobRow, 'details'>): PendingAmendment | null =>
  (((job.details as Record<string, unknown> | null)?.pending_amendment as PendingAmendment | undefined) ?? null);
