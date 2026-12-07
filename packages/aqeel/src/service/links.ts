// Where Aqeel's links go (round 3.2, decision 60): all RFQ work is in the inbox's right-hand pane, one step at a time, so a link to an RFQ opens /inbox?rfq=<id>&step=<step> for a person who
// works RFQs (a coordinator, an Owner marked also a coordinator). A manager has no inbox: their link is the RFQ's read-only page /rfqs/<id>, where they decide what is addressed to them.
// The board (/rfqs) is gone: the inbox for those who work RFQs, the approvals page for a manager. No step is guessed: without one the pane opens on the RFQ's own next step.
import { worksRfqs } from '@spot/access';

type Who = { role: string; alsoCoordinator?: boolean };
/** The pane's steps (apps/web/lib/pane.ts STEPS). */
export type PaneStep = 'check_request' | 'ask_partners' | 'compare' | 'price_quotation' | 'send_quotation' | 'after_send' | 'won_protection' | 'won_booking' | 'won_handover' | 'closed';

/** The step where a draft of this kind is read, edited and sent. A kind not listed opens the pane on its next step. */
export const DRAFT_STEP: Readonly<Record<string, PaneStep>> = {
  customer_questions: 'check_request', partner_request: 'ask_partners', partner_reminder: 'ask_partners', partner_followup: 'ask_partners',
  quotation: 'send_quotation', partner_protection: 'won_protection', partner_booking: 'won_booking',
};

export function rfqHref(user: Who, rfqId: string, step?: PaneStep | null): string {
  if (!worksRfqs(user)) return `/rfqs/${rfqId}`;
  const q = new URLSearchParams({ rfq: rfqId });
  if (step) q.set('step', step);
  return `/inbox?${q.toString()}`;
}

/** The link to a draft: the step where it is read and sent. */
export const draftHref = (user: Who, rfqId: string, kind: string): string => rfqHref(user, rfqId, DRAFT_STEP[kind] ?? null);

/** A screen address as the person's own place today: the old board and the Possible RFQ list now live in the inbox. */
export function screenHref(user: Who, href: string): string {
  if (href === '/rfqs') return worksRfqs(user) ? '/inbox' : user.role === 'manager' ? '/' : href;   // a manager's home is their approvals page (homeFor)
  if (href === '/triage') return worksRfqs(user) ? '/inbox?filter=possible' : href;
  return href;
}
