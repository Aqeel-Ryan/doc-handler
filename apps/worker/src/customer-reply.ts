// The customer's answer to a quotation, read from a mail linked to the RFQ (Round 5). The worker READS and records; it never sends.
import type { JsonReader } from '@spot/kernel';
import type { LinkedMailHook } from '@spot/intake/service';
import { handleCustomerMail, type OutcomePorts } from '@spot/answers/service';
import { cancelRfq, pauseRfq, recordOutcome, resumeRfq } from '@spot/outcome/service';

/** The real outcome functions, in the shape the answers package asks for. */
export const outcomePorts: OutcomePorts = {
  recordOutcome: (tx, actor, rfqId, input) => (input.outcome === 'won' ? recordOutcome(tx, actor, rfqId, { outcome: 'won', how: input.how, quoteId: input.quoteId }) : cancelRfq(tx, actor, rfqId, { reasonCode: 'customer_cancelled' })),
  pauseRfq: (tx, actor, rfqId, o) => pauseRfq(tx, actor, rfqId, o),
  resumeRfq: (tx, actor, rfqId) => resumeRfq(tx, actor, rfqId),
};

/**
 * A mail on an RFQ from its customer (a verified sender): read as an answer; a plain yes records the win, anything else waits for a person. A partner's mail, a stranger's and an
 * unverified sender's get nothing from here (an unverified customer address is only noted). `ports` is injectable so tests need no outcome package.
 */
export function customerReplyHook(o: { reader: JsonReader | null; now?: Date; ports?: OutcomePorts }): LinkedMailHook {
  return (tx, mail, rfq) => handleCustomerMail(tx, mail, rfq, { reader: o.reader, ports: o.ports ?? outcomePorts, now: o.now });
}

/** Runs the hooks in order and keeps the first answer that is not null (a mail is one partner's or one customer's, never both). */
export function combineLinkedMail(...hooks: LinkedMailHook[]): LinkedMailHook {
  return async (tx, mail, rfq) => {
    for (const h of hooks) { const r = await h(tx, mail, rfq); if (r) return r; }
    return null;
  };
}
