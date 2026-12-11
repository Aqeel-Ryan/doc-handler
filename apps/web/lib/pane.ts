import { uiText } from './tr';

/**
 * The step pane (decision 60): every piece of RFQ work happens in the inbox's right-hand pane, one step at a time. The server says which step is next (`work.step`, from rfqWork: work state only,
 * never read state, decision 61); the pane opens on it and the person may look back at an earlier step. No React here, so all of it can be tested.
 */
export const STEPS = ['check_request', 'ask_partners', 'compare', 'price_quotation', 'send_quotation', 'after_send', 'won_protection', 'won_booking', 'won_handover', 'closed'] as const;
export type StepKey = (typeof STEPS)[number];
const WON_STEPS: readonly StepKey[] = ['won_protection', 'won_booking', 'won_handover'];
const BASE_STEPS: readonly StepKey[] = ['check_request', 'ask_partners', 'compare', 'price_quotation', 'send_quotation', 'after_send'];

export type Whose = 'you' | 'partners' | 'customer' | 'colleague' | 'manager' | 'nobody' | 'done';
export type WorkFolder = 'needs_me' | 'waiting_partners' | 'waiting_customer' | 'won' | 'passed_on' | 'other';
/** What the server says about one RFQ (packages/intake/src/inbox/work.ts, rfqWork): the next step, the tag and where it is filed. */
export interface Work { step: StepKey; tag: { whose: Whose; code: string; params: Record<string, string | number> }; needsMe: boolean; folder: WorkFolder }

export const isStep = (s: unknown): s is StepKey => typeof s === 'string' && (STEPS as readonly string[]).includes(s);

/** The step names on the rail, in the person's words. */
export const STEP_WORDS: Record<StepKey, string> = {
  check_request: uiText('Check the request'), ask_partners: uiText('Ask the partners'), compare: uiText('Compare prices'), price_quotation: uiText('Set the price'),
  send_quotation: uiText('Send the quotation'), after_send: uiText('Customer’s answer'), won_protection: uiText('Protection document'), won_booking: uiText('Booking confirmation'),
  won_handover: uiText('Hand-over'), closed: uiText('Closed'),
};

/** The tag's words (decision 61), by code; `{replied}`, `{asked}` and `{date}` come from the tag's params. An unknown code shows no words rather than a wrong one. */
export const TAG_WORDS: Record<string, string> = {
  needs_check: uiText('Needs you: check the request'), needs_choose_partners: uiText('Needs you: choose the partners'), needs_send_requests: uiText('Needs you: send the partner requests'),
  waiting_partners: uiText('Waiting on partners, {replied} of {asked} replied'), needs_partner_reply_read: uiText('Needs you: a partner reply needs you'),
  no_partner_reply: uiText('Needs you: no partner replied in time'), needs_compare: uiText('Needs you: compare prices'), needs_quotation: uiText('Needs you: set the price'),
  needs_send_quotation: uiText('Needs you: send the quotation'), waiting_manager: uiText('Waiting on your manager'), approval_back: uiText('Needs you: your manager answered'),
  waiting_customer: uiText('Waiting on customer'), quotation_lapsing: uiText('Needs you: the quotation lapses on {date}'), customer_answered: uiText('Needs you: the customer answered'),
  waiting_colleague: uiText('Waiting on a colleague'), colleague_replied: uiText('Needs you: a colleague replied'), unassigned: uiText('Needs you: nobody has this RFQ yet'),
  needs_protection: uiText('Needs you: the protection document'), needs_booking: uiText('Needs you: the booking confirmation'), needs_handover: uiText('Needs you: the hand-over'),
  needs_send_reminder: uiText('Needs you: send the reminder'), no_prices: uiText('Needs you: no partner gave a price'),
  waiting_partner_protection: uiText('Waiting on the partner: protection document'), with_colleague: uiText('A colleague has this RFQ'),
  won: uiText('Won'), passed_on: uiText('Passed on'), lost: uiText('Lost'), expired: uiText('Expired'), cancelled: uiText('Cancelled'), paused: uiText('Paused'),
};
export const tagWords = (code: string): string | null => TAG_WORDS[code] ?? null;

/**
 * The steps the rail shows: the six working steps always; the three won steps once the RFQ is won (its step is one of them, or it is closed after a win); "Closed" only when it is closed.
 */
export function railSteps(current: StepKey, won = false): StepKey[] {
  const out: StepKey[] = [...BASE_STEPS];
  if (won || WON_STEPS.includes(current)) out.push(...WON_STEPS);
  if (current === 'closed') out.push('closed');
  return out;
}

export type RailMark = 'done' | 'current' | 'later';
/** Each step on the rail: done (before the next step), current (the next step: the server's), later (not reachable yet), and whether it is the one shown. */
export function railState(current: StepKey, viewed: StepKey, won = false): Array<{ key: StepKey; mark: RailMark; viewed: boolean; canOpen: boolean }> {
  const steps = railSteps(current, won);
  const at = steps.indexOf(current);
  return steps.map((key, i) => {
    const mark: RailMark = i < at ? 'done' : i === at ? 'current' : 'later';
    return { key, mark, viewed: key === viewed, canOpen: mark !== 'later' };
  });
}

/** The step to show for a wish (a deep link's `step`, a click on the rail): any step up to the current one; a later one (or an unknown one) shows the current step. */
export function openable(current: StepKey, wish: StepKey | null | undefined, won = false): StepKey {
  if (!wish) return current;
  const steps = railSteps(current, won);
  const i = steps.indexOf(wish);
  return i >= 0 && i <= steps.indexOf(current) ? wish : current;
}

/**
 * When the work moves (an action in the pane, or the server's next answer): a person who was on the current step follows it to the new one; a person looking back at an earlier step stays there,
 * unless that step is now later than the current one (the work went back, a revision say), then they see the current step.
 */
export function followStep(viewed: StepKey, before: StepKey, after: StepKey, won = false): StepKey {
  if (viewed === before) return after;
  return openable(after, viewed, won);
}

/** The pane's width. It widens over the reading area for comparing prices and for reading a draft or a document; the mail list stays visible. It shrinks by its button or Esc. */
export interface Widening { wide: boolean; why: 'compare' | 'reading' | null; /** Shrunk by the person while on compare: compare does not widen again by itself until another step was shown. */ keptNarrow: boolean }
export const NARROW: Widening = { wide: false, why: null, keptNarrow: false };
export type WidenEvent = { type: 'show'; step: StepKey } | { type: 'read' } | { type: 'widen' } | { type: 'shrink' } | { type: 'escape' };
export function widen(s: Widening, e: WidenEvent): Widening {
  switch (e.type) {
    case 'show':
      if (e.step === 'compare') return s.keptNarrow ? { ...s, wide: false, why: null } : { wide: true, why: 'compare', keptNarrow: false };
      return { wide: false, why: null, keptNarrow: false };
    case 'read': return s.wide ? s : { ...s, wide: true, why: 'reading' };
    case 'widen': return { ...s, wide: true, why: s.why ?? 'reading' };
    case 'shrink': return { wide: false, why: null, keptNarrow: s.why === 'compare' || s.keptNarrow };
    case 'escape': return s.wide ? widen(s, { type: 'shrink' }) : s;
  }
}

/** Where a link to an RFQ's work goes now: the inbox, with that RFQ's pane open (on `step`, or on its next step). The same screen: no review pages. */
export function paneHref(rfqId: string, step?: StepKey | null): string {
  const q = new URLSearchParams({ rfq: rfqId });
  if (step) q.set('step', step);
  return `/inbox?${q.toString()}`;
}

/**
 * An older link to RFQ work (from Aqeel's records, a stored message), turned into the pane's: /rfqs/:id, /rfqs/:id/check, /rfqs/:id/price, /rfqs/:id#drafts-h, #src-h. Anything else is left as it is.
 * For a person without an inbox (a manager) the read-only RFQ page stays the place: pass `inbox` false.
 */
export function paneLink(href: string, inbox = true): string {
  const m = /^\/rfqs\/([0-9a-f-]{36})(\/check|\/price)?(#[\w-]+)?$/i.exec(href);
  if (!m) return href;
  // a bare /rfqs/:id is the read-only details page (the server already gives a coordinator the pane's own address and a manager this one): only the old work places are turned into the pane
  if (!inbox || (!m[2] && !m[3])) return `/rfqs/${m[1]}`;
  const step: StepKey | null = m[2] === '/check' ? 'check_request' : m[2] === '/price' ? 'compare' : m[3] === '#src-h' || m[3] === '#drafts-h' ? 'ask_partners' : null;
  return paneHref(m[1]!, step);
}

/** Before the server sends `work` (an older API): the step from the panel's older "next step" key and the RFQ's state. */
export function stepFromState(o: { status: string; stage: string; next?: string | null }): StepKey {
  if (o.status === 'won') return 'won_booking';
  if (o.status !== 'open' && o.status !== 'paused') return 'closed';
  if (o.next === 'check_request' || o.stage === 'new') return 'check_request';
  if (o.stage === 'sourcing') return 'ask_partners';
  if (o.stage === 'compare') return 'compare';
  if (o.stage === 'quote') return 'price_quotation';
  if (o.stage === 'awaiting') return 'after_send';
  return 'check_request';
}
