import type { Tx } from '@spot/db';

/**
 * What the answers need from the outcome package, passed in so this package (and its tests) do not depend on it. The worker and the API pass the real functions of
 * @spot/outcome/service; the shapes below are the ones those functions have.
 */
export interface OutcomePorts {
  recordOutcome(tx: Tx, actor: string, rfqId: string, input: { outcome: 'won'; how: 'mail' | 'hand' | 'whatsapp'; quoteId?: string | null } | { outcome: 'cancelled'; how: 'hand'; reasonCode?: 'customer_cancelled' | null; quoteId?: string | null }): Promise<unknown>;
  pauseRfq(tx: Tx, actor: string, rfqId: string, o: { reason?: string | null; source?: 'person' | 'customer_cancellation' }): Promise<unknown>;
  resumeRfq(tx: Tx, actor: string, rfqId: string): Promise<unknown>;
}
