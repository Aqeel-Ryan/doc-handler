/** GET /me/lcl-digest (decision 50): the person's own switch, address and last digests. */
import type { PendingChoice } from './choices';
export interface LclDigestData {
  choice: PendingChoice;
  on: boolean; answered: boolean; address: string | null; addressStale?: boolean; mailboxId: string | null;
  digests: Array<{ id: string; weekStart: string; to: string; subject: string; body: string; rfqCount: number; createdAt: string; stale?: boolean }>;
}
