/**
 * ONE OBVIOUS NEXT STEP per item (decision 37 item 8). A deterministic function of facts the database holds; the model never chooses it. In step 3b the button links into the existing
 * RFQ page (`target`); the two merged review screens come in step 3d, and then only `target` changes.
 */
export type NextKey = 'check_request' | 'review_price' | 'send_draft' | 'read_reply' | 'open';

/** The sections of the RFQ page (apps/web/app/(app)/rfqs/[id]): `anchor` is the id of the section's heading. */
export const NEXT_TARGETS: Record<NextKey, { section: string; anchor: string; /** A screen of its own after the RFQ's address (decision 23: "Check the request", "Review the price"). */ path?: string }> = {
  check_request: { section: 'check', anchor: '', path: '/check' },
  review_price: { section: 'price', anchor: '', path: '/price' },
  send_draft: { section: 'drafts', anchor: 'drafts-h' },
  read_reply: { section: 'sourcing', anchor: 'src-h' },
  open: { section: 'top', anchor: '' },
};
export interface NextStep { key: NextKey; rfqId: string; target: { section: string; anchor: string; path?: string } }

export interface NextFacts {
  rfqId: string;
  /** Anything the request still needs from a person: a place, the customer, the name or address to confirm, an image read to confirm, an open review. */
  needsCheck: boolean;
  /** A customer mail or partner reply arrived that this person has not looked at yet. */
  replyToRead: boolean;
  /** Partner prices are in and no quotation has been drafted from them. */
  priceToReview: boolean;
  /** A draft (to a partner or the customer) waits to be read and sent. */
  draftToSend: boolean;
}

/**
 * The order is the order of the work: somebody's reply first (a person is waiting), then what blocks the RFQ (the request to check), then the price, then a draft to send. Nothing else: "open".
 * Unit tested as a table (test/inbox-next.unit.test.ts).
 */
export function nextStep(f: NextFacts): NextStep {
  const key: NextKey = f.replyToRead ? 'read_reply' : f.needsCheck ? 'check_request' : f.priceToReview ? 'review_price' : f.draftToSend ? 'send_draft' : 'open';
  return { key, rfqId: f.rfqId, target: NEXT_TARGETS[key] };
}
