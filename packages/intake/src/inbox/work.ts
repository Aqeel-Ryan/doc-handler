import type { Tx } from '@spot/db';
import { rfqVisibleSql, legStatesMany, viewerWorks, type LegRow, type LegState, type Viewer } from '@spot/kernel';
import { rfqReadinessMany } from '../service/readiness.ts';
import { colleagueCounts } from '../service/colleague.ts';
import { cardVisibleSql } from '../service/mail-access.ts';
import { commonDismissedOf, dismissalsOf, strongOf } from './marks.ts';
import type { SignCode } from '../sort/index.ts';

/**
 * THE ONE SOURCE of "whose turn is it and what is next" for an RFQ (decisions 60 to 63; round 3.2). The right pane opens on `step`, the mail list row shows `tag`, the "Needs me" filter shows
 * `needsMe`, and the smart folders group by `folder`: all four come from this one function, so they cannot disagree.
 *
 * DECISION 61: worked out ONLY from the work state the database holds (the RFQ's status and stage, the readiness checks, open lane reviews, the partner requests sent and the replies and prices
 * received, the comparison and the choice, the quotation and its approvals, the customer's answers, questions to colleagues, the booking legs and the hand-over). NEVER from rfq_user_view
 * ("last looked"), a mail's read state, or anything a person does by looking: opening the pane, opening a mail or marking it read changes no tag (tested: test/inbox-work.db.test.ts).
 * `now` is used only for the two clocks of the work itself: the partners' wait time (rfq.rfq_deadline) and a quotation about to lapse (customer_quote.valid_until).
 *
 * Words are not made here: a tag is a code and its numbers/dates; the screen words it in English or Arabic (TAG_TEXT_EN is the English, for Aqeel and the tests).
 */

/** The pane's steps, in the order of the work. */
export const STEP_KEYS = ['check_request', 'ask_partners', 'compare', 'price_quotation', 'send_quotation', 'after_send', 'won_protection', 'won_booking', 'won_handover', 'closed'] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export type Whose = 'you' | 'partners' | 'customer' | 'colleague' | 'manager' | 'nobody' | 'done';
export const TAG_CODES = [
  // needs you
  'unassigned', 'customer_answered', 'approval_back', 'needs_check', 'needs_choose_partners', 'needs_send_requests', 'needs_partner_reply_read', 'needs_send_reminder', 'no_partner_reply', 'no_prices', 'needs_compare',
  'needs_quotation', 'needs_send_quotation', 'quotation_lapsing', 'colleague_replied', 'needs_protection', 'needs_booking', 'needs_handover',
  // waiting on somebody else
  'waiting_partners', 'waiting_partner_protection', 'waiting_customer', 'waiting_manager', 'waiting_colleague', 'with_colleague',
  // nobody's turn
  'paused', 'won', 'passed_on', 'lost', 'expired', 'cancelled',
] as const;
export type TagCode = (typeof TAG_CODES)[number];
export type WorkFolder = 'needs_me' | 'waiting_partners' | 'waiting_customer' | 'won' | 'passed_on' | 'other';
export interface WorkTag { whose: Whose; code: TagCode; params: Record<string, string | number> }
export interface Work { step: StepKey; tag: WorkTag; needsMe: boolean; folder: WorkFolder }

/** Whose turn each code is (the `whose` of a tag is never chosen anywhere else). `unassigned` is 'you' only for a person who works RFQs (they may claim it). */
export const TAG_WHOSE: Record<TagCode, Whose> = {
  unassigned: 'you', customer_answered: 'you', approval_back: 'you', needs_check: 'you', needs_choose_partners: 'you', needs_send_requests: 'you', needs_partner_reply_read: 'you', needs_send_reminder: 'you', no_partner_reply: 'you',
  no_prices: 'you', needs_compare: 'you', needs_quotation: 'you', needs_send_quotation: 'you', quotation_lapsing: 'you', colleague_replied: 'you', needs_protection: 'you', needs_booking: 'you', needs_handover: 'you',
  waiting_partners: 'partners', waiting_partner_protection: 'partners', waiting_customer: 'customer', waiting_manager: 'manager', waiting_colleague: 'colleague', with_colleague: 'colleague',
  paused: 'nobody', won: 'done', passed_on: 'done', lost: 'done', expired: 'done', cancelled: 'done',
};

/** The English words of each tag ({name} is a param). The screen has its own copy in both languages (apps/web); this one is for Aqeel's lines and the tests. */
export const TAG_TEXT_EN: Record<TagCode, string> = {
  unassigned: 'Needs you: nobody has this RFQ yet',
  customer_answered: 'Needs you: the customer answered',
  approval_back: 'Needs you: your manager answered',
  needs_check: 'Needs you: check the request',
  needs_choose_partners: 'Needs you: choose the partners',
  needs_send_requests: 'Needs you: send the partner requests',
  needs_partner_reply_read: 'Needs you: a partner reply needs you',
  needs_send_reminder: 'Needs you: send the reminder',
  no_partner_reply: 'Needs you: no partner replied in time',
  no_prices: 'Needs you: no partner gave a price',
  needs_compare: 'Needs you: compare prices',
  needs_quotation: 'Needs you: set the price',
  needs_send_quotation: 'Needs you: send the quotation',
  quotation_lapsing: 'Needs you: the quotation lapses on {date}',
  colleague_replied: 'Needs you: a colleague replied',
  needs_protection: 'Needs you: the protection document',
  needs_booking: 'Needs you: send the booking confirmation',
  needs_handover: 'Needs you: hand over to operations and accounts',
  waiting_partners: 'Waiting on partners, {replied} of {asked} replied',
  waiting_partner_protection: 'Waiting on the partner: protection document',
  waiting_customer: 'Waiting on customer',
  waiting_manager: 'Waiting on your manager',
  waiting_colleague: 'Waiting on a colleague',
  with_colleague: 'A colleague has this RFQ',
  paused: 'Paused',
  won: 'Won',
  passed_on: 'Passed on',
  lost: 'Lost',
  expired: 'Expired',
  cancelled: 'Cancelled',
};
export const tagTextEn = (t: Pick<WorkTag, 'code' | 'params'>): string => TAG_TEXT_EN[t.code].replace(/\{(\w+)\}/g, (_, k: string) => String(t.params[k] ?? ''));

/** A sent quotation that nobody answered is "about to lapse" when its validity ends within this many days (the company's own calendar day). */
export const QUOTATION_LAPSE_DAYS = 2;

/** Everything the mapping reads: facts of the work, nothing of a person's looking. Pure input of `workOf` (unit tested as a table: test/inbox-work.unit.test.ts). */
export interface WorkFacts {
  status: 'open' | 'paused' | 'won' | 'lost' | 'expired' | 'cancelled' | string;
  stage: 'new' | 'sourcing' | 'compare' | 'quote' | 'awaiting' | 'closed' | string;
  /** null: nobody holds it. */
  assigneeId: string | null;
  /** The person asking (their tag): the assignee sees "Needs you"; anyone else who may see it sees that a colleague has it. */
  viewerId: string;
  /** The person works RFQs (a coordinator, or an Owner marked also a coordinator): only they may claim an unassigned RFQ. */
  viewerWorks: boolean;
  passedOn: boolean;
  /** The request still needs a person: the readiness check is not met, a lane review is open, or the customer's address is not confirmed. */
  needsCheck: boolean;
  requestConfirmed?: boolean;
  partnerCheckNeeded?: boolean;
  /** A quotation stands (sent and no revision open, or accepted). */
  quoteStands: boolean;
  /** Any version was ever sent (for where a customer's answer is read). */
  quoteEverSent: boolean;
  partnerDrafts: number;
  partnerReminderDrafts: number;
  customerReminderDrafts: number;
  /** Partners asked (a request SENT) and how many of them replied since. */
  asked: number;
  replied: number;
  /** Prices in that can be compared (a rate sheet's included). */
  quotesIn: number;
  /** Replies that need a person before they count: options to choose from (several readings, no currency, readings that disagree), a price whose lane is not said. Worked on "Ask the partners". */
  repliesNeedPerson: number;
  /** Prices read from an image whose figures no person has ticked as checked yet. They need a person too, but the tick is beside the option on "Compare prices" (ImageFigures), so that is the step. */
  imagesToConfirm: number;
  /** The partners' wait time (rfq.rfq_deadline) has passed. */
  deadlinePassed: boolean;
  chosen: boolean;
  quotationDraft: boolean;
  /** The approvals of the quotation draft (markup, credit): the latest answer of each kind. */
  approval: 'none' | 'pending' | 'approved' | 'declined';
  /** A sent, unanswered quotation lapses on this day (within QUOTATION_LAPSE_DAYS), else null. */
  lapsesOn: string | null;
  customerAnswerOpen: boolean;
  colleague: { waiting: number; replied: number };
  /** The current booking legs of a won RFQ (cancelled ones left out by the loader). */
  legs: LegState[];
  /** Both hand-over documents (operations, accounts) were sent or downloaded since the RFQ was won. */
  handoverDone: boolean;
}

interface Flow { step: StepKey; code: TagCode; params?: Record<string, string | number> }

/** The work of an open RFQ before anything cross-cutting (whoever holds it). */
function openFlow(f: WorkFacts): Flow {
  if (f.quoteStands) {
    if (f.customerReminderDrafts > 0) return { step: 'after_send', code: 'needs_send_reminder' };
    if (f.lapsesOn) return { step: 'after_send', code: 'quotation_lapsing', params: { date: f.lapsesOn } };
    return { step: 'after_send', code: 'waiting_customer' };
  }
  // something still to check holds the work on the first step until the partners were asked; after that the work goes on and what is still owed (the name, the address) is shown on the
  // compare and price steps, where the server refuses the quotation (or its Send) until it is confirmed: the check still blocks, the person is not sent back (round 3.2, as the old review screens did)
  const partnersAsked = f.partnerDrafts > 0 || f.asked > 0 || f.quotesIn > 0 || f.chosen || f.stage === 'compare' || f.stage === 'quote' || f.stage === 'awaiting';
  if (!partnersAsked && (f.partnerCheckNeeded || (f.needsCheck && !f.requestConfirmed))) return { step: 'check_request', code: 'needs_check' };
  // A new request stays here until a person confirms the details or already progressed through the legacy flow.
  if (f.stage === 'new' && !f.requestConfirmed && !f.partnerDrafts && !f.asked && !f.quotesIn) return { step: 'check_request', code: 'needs_check' };
  if (f.repliesNeedPerson > 0 && !f.chosen) return { step: 'ask_partners', code: 'needs_partner_reply_read' };
  if (f.imagesToConfirm > 0 && !f.chosen) return { step: 'compare', code: 'needs_partner_reply_read' };
  if (f.stage === 'new' || f.stage === 'sourcing') {
    const allIn = f.asked > 0 && f.replied >= f.asked;
    // every partner asked has answered (or the wait time is over) and prices are in: compare them. Drafts the person left unsent do not hold the work back (they chose whom to ask; the drafts stay
    // on "Ask the partners" to send later), as the old "Review the price" could be opened beside them (round 3.2)
    if (f.quotesIn > 0 && (allIn || f.deadlinePassed || f.asked === 0)) return { step: 'compare', code: 'needs_compare' };   // asked === 0: the prices came another way (typed in, a rate sheet): nobody is awaited
    if (f.partnerDrafts > 0) return { step: 'ask_partners', code: 'needs_send_requests' };
    if (f.partnerReminderDrafts > 0) return { step: 'ask_partners', code: 'needs_send_reminder' };
    if (f.asked > 0 && !allIn && !f.deadlinePassed) return { step: 'ask_partners', code: 'waiting_partners', params: { replied: f.replied, asked: f.asked } };
    if (f.quotesIn > 0) return { step: 'compare', code: 'needs_compare' };
    if (f.asked === 0) return { step: 'ask_partners', code: f.requestConfirmed ? 'needs_choose_partners' : 'needs_send_requests' };
    return { step: 'ask_partners', code: f.replied === 0 ? 'no_partner_reply' : 'no_prices' };
  }
  if (!f.chosen) return { step: 'compare', code: 'needs_compare' };
  if (f.quotationDraft) {
    if (f.approval === 'pending') return { step: 'send_quotation', code: 'waiting_manager' };
    if (f.approval === 'declined') return { step: 'price_quotation', code: 'approval_back' };
    if (f.approval === 'approved') return { step: 'send_quotation', code: 'approval_back' };
    return { step: 'send_quotation', code: 'needs_send_quotation' };
  }
  return { step: 'price_quotation', code: 'needs_quotation' };
}

/** The work of a won RFQ: the protection document, the booking confirmation, the hand-over (per leg; the leg's own state machine, packages/kernel/src/booking-state.ts). */
function wonFlow(f: WorkFacts): Flow {
  const legs = f.legs.filter((s) => s !== 'cancelled');
  const done: Flow = { step: 'won_handover', code: f.passedOn ? 'passed_on' : 'won' };
  if (!legs.length) return f.handoverDone ? done : { step: 'won_handover', code: 'needs_handover' };
  if (legs.some((s) => s === 'asking' || s === 'protection_drafted' || s === 'reply_in' || s === 'protection_declined')) return { step: 'won_protection', code: 'needs_protection' };
  if (legs.some((s) => s === 'ready' || s === 'booking_declined')) return { step: 'won_booking', code: 'needs_booking' };
  if (legs.some((s) => s === 'skip_pending')) return { step: 'won_protection', code: 'waiting_manager' };
  if (legs.some((s) => s === 'protection_sent')) return { step: 'won_protection', code: 'waiting_partner_protection' };
  return f.handoverDone ? done : { step: 'won_handover', code: 'needs_handover' };
}

const tag = (code: TagCode, params: Record<string, string | number> = {}, whose: Whose = TAG_WHOSE[code]): WorkTag => ({ whose, code, params });

/**
 * THE MAPPING (pure). Order of the tag, when several things are true: nobody holds it (anyone may claim) > the customer answered > what the work itself needs from the holder > a colleague replied >
 * waiting on a colleague (unless the quotation is out and it is the customer's turn) > what the work waits on. A person who is not the holder sees "a colleague has this RFQ".
 */
export function workOf(f: WorkFacts): Work {
  let step: StepKey;
  let t: WorkTag;
  if (f.status === 'lost' || f.status === 'expired' || f.status === 'cancelled') {
    step = 'closed'; t = tag(f.status);
  } else {
    const flow = f.status === 'won' ? wonFlow(f) : f.status === 'paused' ? { step: (f.quoteEverSent ? 'after_send' : 'check_request') as StepKey, code: 'paused' as TagCode } : openFlow(f);
    step = flow.step;
    const flowTag = tag(flow.code, flow.params ?? {});
    if (f.assigneeId === null) t = tag('unassigned', {}, f.viewerWorks ? 'you' : 'nobody');
    else if (f.assigneeId !== f.viewerId) t = tag('with_colleague');
    else if (f.customerAnswerOpen && f.status !== 'won') { t = tag('customer_answered'); step = f.quoteEverSent ? 'after_send' : step; }
    else if (flowTag.whose === 'you') t = flowTag;
    else if (f.colleague.replied > 0) t = tag('colleague_replied');
    else if (f.colleague.waiting > 0 && f.status === 'open' && flowTag.code !== 'waiting_customer') t = tag('waiting_colleague');
    else t = flowTag;
  }
  const needsMe = t.whose === 'you';
  const folder: WorkFolder = f.passedOn && f.status === 'won' && f.assigneeId === f.viewerId ? 'passed_on'
    : f.status === 'won' ? 'won'
      : needsMe ? 'needs_me'
        : t.whose === 'partners' ? 'waiting_partners'
          : t.whose === 'customer' ? 'waiting_customer'
            : 'other';
  return { step, tag: t, needsMe, folder };
}

// ───────────────────────── loading the facts (reads only; never rfq_user_view) ─────────────────────────

export const FACTS_SQL = `
  SELECT r.id, r.status, r.stage, r.assignee_id, (r.passed_on_at IS NOT NULL) AS passed_on, (r.chosen_option_id IS NOT NULL) AS chosen,
         EXISTS (SELECT 1 FROM timeline_event t WHERE t.rfq_id = r.id AND t.kind = 'rfq.request_confirmed') AS request_confirmed,
         (r.customer_email IS NOT NULL AND r.customer_email <> '' AND r.customer_email_confirmed_at IS NULL) AS email_unconfirmed,
         (r.rfq_deadline IS NOT NULL AND r.rfq_deadline <= $2::timestamptz) AS deadline_passed,
         (SELECT count(*)::int FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AS reviews_open,
         EXISTS (SELECT 1 FROM customer_quote q WHERE q.rfq_id = r.id AND (q.status = 'accepted' OR (q.status = 'sent' AND r.revision_opened_at IS NULL))) AS stands,
         EXISTS (SELECT 1 FROM customer_quote q WHERE q.rfq_id = r.id AND q.sent_at IS NOT NULL) AS ever_sent,
         (SELECT count(*)::int FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'partner_request' AND m.status IN ('draft', 'failed')) AS partner_drafts,
         (SELECT count(*)::int FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'partner_reminder' AND m.status IN ('draft', 'failed')) AS partner_reminders,
         (SELECT count(*)::int FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'customer_reminder' AND m.status IN ('draft', 'failed')) AS customer_reminders,
         (SELECT count(DISTINCT m.partner_id)::int FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'partner_request' AND m.status IN ('sent', 'sending') AND m.partner_id IS NOT NULL) AS asked,
         (SELECT count(DISTINCT m.partner_id)::int FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'partner_request' AND m.status IN ('sent', 'sending') AND m.partner_id IS NOT NULL
             AND (EXISTS (SELECT 1 FROM partner_reply pr WHERE pr.rfq_id = r.id AND pr.partner_id = m.partner_id AND pr.purpose = 'quote' AND pr.received_at >= coalesce(m.sent_at, m.created_at))
               OR EXISTS (SELECT 1 FROM partner_quote pq WHERE pq.rfq_id = r.id AND pq.partner_id = m.partner_id AND pq.status <> 'superseded' AND pq.created_at >= coalesce(m.sent_at, m.created_at)))) AS replied,
         (SELECT count(*)::int FROM partner_quote q WHERE q.rfq_id = r.id AND q.status IN ('received', 'selected') AND NOT q.needs_lane AND NOT (q.read_from_image AND q.image_confirmed_at IS NULL)) AS quotes_in,
         (SELECT count(*)::int FROM partner_quote q WHERE q.rfq_id = r.id AND q.status = 'received' AND NOT q.needs_lane AND q.read_from_image AND q.image_confirmed_at IS NULL) AS images_to_confirm,
         ((SELECT count(*) FROM partner_quote q WHERE q.rfq_id = r.id AND q.status = 'received' AND q.needs_lane)
          + (SELECT count(*) FROM partner_reply pr WHERE pr.rfq_id = r.id AND pr.purpose = 'quote' AND pr.outcome = 'options'
               AND NOT EXISTS (SELECT 1 FROM partner_reply p2 WHERE p2.rfq_id = pr.rfq_id AND p2.partner_id = pr.partner_id AND p2.purpose = 'quote' AND p2.received_at > pr.received_at)))::int AS replies_need_person,
         EXISTS (SELECT 1 FROM customer_quote q WHERE q.rfq_id = r.id AND q.status = 'draft') AS quotation_draft,
         (SELECT CASE WHEN bool_or(x.status = 'pending') THEN 'pending' WHEN bool_or(x.status = 'declined') THEN 'declined' WHEN bool_or(x.status = 'approved') THEN 'approved' ELSE 'none' END
            FROM (SELECT DISTINCT ON (a.kind) a.status FROM approval_request a JOIN customer_quote q ON q.id = a.subject_id AND q.tenant_id = a.tenant_id
                   WHERE a.rfq_id = r.id AND q.status = 'draft' AND a.kind IN ('markup', 'credit') AND a.status IN ('pending', 'approved', 'declined')
                   ORDER BY a.kind, a.requested_at DESC, a.id) x) AS approval,
         (SELECT to_char(min(q.valid_until), 'YYYY-MM-DD') FROM customer_quote q
           WHERE q.rfq_id = r.id AND q.status = 'sent' AND r.revision_opened_at IS NULL
             AND q.valid_until <= (($2::timestamptz AT TIME ZONE coalesce((SELECT cs.timezone FROM company_setting cs WHERE cs.tenant_id = r.tenant_id), 'UTC'))::date + $3::int)
             AND q.valid_until >= ($2::timestamptz AT TIME ZONE coalesce((SELECT cs.timezone FROM company_setting cs WHERE cs.tenant_id = r.tenant_id), 'UTC'))::date   -- one that has already lapsed is not "about to lapse" (W3 review 3.2)
             AND NOT EXISTS (SELECT 1 FROM customer_answer ca WHERE ca.rfq_id = r.id AND ca.created_at >= q.sent_at)) AS lapses_on,
         EXISTS (SELECT 1 FROM customer_answer ca WHERE ca.rfq_id = r.id AND ca.handled_at IS NULL) AS answer_open,
         coalesce(h.kinds, 0) AS handover_kinds
    FROM rfq r
    -- the hand-over documents done since the RFQ was won, for all the RFQs asked at once (round 6.0: as one grouped read, not a sub-select per RFQ; at 5,000 RFQs the planner could pick a whole-index scan for the per-RFQ form)
    LEFT JOIN (SELECT x.rfq_id, count(DISTINCT x.k)::int AS kinds FROM (
             SELECT m.rfq_id, f.handover_kind AS k FROM rfq_message m JOIN message_file f ON f.message_id = m.id AND f.tenant_id = m.tenant_id JOIN rfq w ON w.id = m.rfq_id
              WHERE m.rfq_id = ANY($1::uuid[]) AND m.kind = 'handover' AND m.status = 'sent' AND m.sent_at >= coalesce(w.won_at, '-infinity'::timestamptz) AND f.handover_kind IS NOT NULL
             UNION SELECT e.rfq_id, substr(e.kind, 10) FROM timeline_event e JOIN rfq w ON w.id = e.rfq_id WHERE e.rfq_id = ANY($1::uuid[]) AND e.kind IN ('handover.operations', 'handover.accounts') AND e.at >= coalesce(w.won_at, '-infinity'::timestamptz)) x
             GROUP BY x.rfq_id) h ON h.rfq_id = r.id
   WHERE r.id = ANY($1::uuid[])`;

/** The current (latest generation, not cancelled) legs of many RFQs, in the order the single-RFQ read gave them (created_at, id). */
const currentLegsManySql = `SELECT l.* FROM booking_leg l WHERE l.rfq_id = ANY($1::uuid[]) AND l.cancelled_at IS NULL AND l.generation = (SELECT max(g.generation) FROM booking_leg g WHERE g.rfq_id = l.rfq_id) ORDER BY l.rfq_id, l.created_at, l.id`;
/**
 * THE ONE SOURCE: the work of each RFQ in `rfqIds` that this person may see (decision 12: one they may not see is simply absent). Reads only.
 * `now`: the clock of the partners' wait and of a quotation about to lapse (default: now).
 */
export async function rfqWork(tx: Tx, viewer: Viewer, rfqIds: string[], o: { now?: Date } = {}): Promise<Map<string, Work>> {
  const out = new Map<string, Work>();
  const ids = [...new Set(rfqIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).map((x) => x.toLowerCase()))];
  if (!ids.length) return out;
  const visible = (await tx.query(`SELECT r.id FROM rfq r WHERE r.id = ANY($2::uuid[]) AND ${rfqVisibleSql(viewer, 1)}`, [viewer.userId, ids])).rows.map((r) => r.id as string);
  if (!visible.length) return out;
  const now = o.now ?? new Date();
  const rows = (await tx.query(FACTS_SQL, [visible, now, QUOTATION_LAPSE_DAYS])).rows;
  const colleague = await colleagueCounts(tx, visible);
  const works = viewerWorks(viewer);
  // round 6.0: the readiness checks and the booking legs are read for ALL the RFQs together (a handful of set-based queries, not several per RFQ), so a count over thousands of RFQs costs the same few reads
  const checkIds = rows.filter((r) => (r.status === 'open' || r.status === 'paused') && !r.stands).map((r) => r.id as string);   // asked only where it can matter (an open RFQ whose quotation does not stand)
  const readiness = await rfqReadinessMany(tx, checkIds);
  const wonIds = rows.filter((r) => r.status === 'won').map((r) => r.id as string);
  const legRows = wonIds.length ? (await tx.query(currentLegsManySql, [wonIds])).rows as LegRow[] : [];
  const legState = await legStatesMany(tx, legRows);
  const legsOf = new Map<string, LegState[]>();
  for (const l of legRows) (legsOf.get(l.rfq_id) ?? legsOf.set(l.rfq_id, []).get(l.rfq_id)!).push(legState.get(l.id)!);
  for (const r of rows) {
    let needsCheck = false;
    if (readiness.has(r.id)) needsCheck = !readiness.get(r.id)!.quotation.ok || r.reviews_open > 0 || r.email_unconfirmed === true;
    const legs: LegState[] = legsOf.get(r.id) ?? [];
    const col = colleague.get(r.id);
    out.set(r.id, workOf({
      status: r.status, stage: r.stage, assigneeId: r.assignee_id ?? null, viewerId: viewer.userId, viewerWorks: works, passedOn: r.passed_on === true, needsCheck,
      requestConfirmed: r.request_confirmed === true, partnerCheckNeeded: readiness.get(r.id)?.partnerRequests.ok === false,
      quoteStands: r.stands === true, quoteEverSent: r.ever_sent === true,
      partnerDrafts: r.partner_drafts, partnerReminderDrafts: r.partner_reminders, customerReminderDrafts: r.customer_reminders,
      asked: r.asked, replied: Math.min(r.replied, r.asked), quotesIn: r.quotes_in, repliesNeedPerson: r.replies_need_person, imagesToConfirm: r.images_to_confirm, deadlinePassed: r.deadline_passed === true,
      chosen: r.chosen === true, quotationDraft: r.quotation_draft === true, approval: (r.approval ?? 'none') as WorkFacts['approval'], lapsesOn: r.lapses_on ?? null,
      customerAnswerOpen: r.answer_open === true, colleague: { waiting: col?.waiting ?? 0, replied: col?.replied ?? 0 }, legs, handoverDone: Number(r.handover_kinds) >= 2,
    }));
  }
  return out;
}

// ───────────────────────── the smart folders and the "Needs me" filter (decisions 62, 63) ─────────────────────────

export const SMART_FOLDERS = ['needs_me', 'waiting_partners', 'waiting_customer', 'won', 'passed_on'] as const;
export type SmartFolder = (typeof SMART_FOLDERS)[number];
/** Is this RFQ in this smart folder? "Needs me" is exactly the rows tagged "Needs you"; the waiting folders go by whose turn it is; Won and Passed on by me by `folder`. */
export function inSmartFolder(w: Work, f: SmartFolder): boolean {
  if (f === 'needs_me') return w.needsMe;
  if (f === 'waiting_partners') return w.tag.whose === 'partners';
  if (f === 'waiting_customer') return w.tag.whose === 'customer';
  return w.folder === f;
}

export interface WorkMail { mailboxId: string; messageId: string; threadId: string | null; role: string; direction: 'in' | 'out'; receivedAt: string | null }
export interface WorkRow {
  rfqId: string; reference: string; customer: string | null;
  /** The subject of the RFQ's thread as stored on the RFQ (no mail is read for it), or null. */
  subject: string | null;
  /** When the RFQ last changed (the order of the list). */
  since: string;
  /** How many mails the product knows on this RFQ (the bunch). */
  mails: number;
  /** The newest mail of the bunch in a mailbox this person may read (their own or the common one): ids only, to open it; null when there is none. */
  latestMail: WorkMail | null;
  /**
   * Round 4.3: an RFQ that came on WhatsApp (or whose customer wrote there) is worked EXACTLY like an RFQ mail (its tag, step, Needs me and folder come from the same facts above, which never look at the
   * channel); the row only says how many chat messages it has and whose chat it is, so the list can open the chat beside the pane. No text.
   */
  chats: number; chatPartyId: string | null;
  work: Work;
}
export interface WorkList {
  folder: SmartFolder;
  /** TRUE counts for every smart folder (each RFQ this person may work, not one page). */
  counts: Record<SmartFolder, number>;
  /** Possible RFQs: counted only, never listed (the third-batch ruling), split into strong and other. */
  possible: { strong: number; other: number };
  /** One page, newest change first. */
  items: WorkRow[];
  nextCursor: string | null;
}
export const WORK_PAGE = 100;
export const WORK_PAGE_MAX = 200;
const cursorOf = (i: { since: string; rfqId: string }) => `${i.since}|${i.rfqId}`;
const afterCursor = (i: { since: string; rfqId: string }, c: { since: string; id: string }) => i.since < c.since || (i.since === c.since && i.rfqId < c.id);
const parseCursor = (c: string | null | undefined): { since: string; id: string } | null => {
  const m = /^(\d{4}-\d{2}-\d{2}T[0-9:.]+Z)\|([0-9a-f-]{36})$/i.exec(c ?? '');
  return m ? { since: m[1]!, id: m[2]!.toLowerCase() } : null;
};

/**
 * The RFQs of one smart folder, for this person, with the counts of all of them. Visibility exactly as the board's own list (decision 12): RFQs this person may see that are theirs or nobody's;
 * open and paused ones, won ones not yet passed on (the last 90 days), and their own passed on ones (the last 90 days). Every one is worked out (no cut by recency), so the counts are the truth.
 */
export async function loadWorkList(tx: Tx, viewer: Viewer, o: { folder: SmartFolder; cursor?: string | null; limit?: number; now?: Date }): Promise<WorkList> {
  const limit = Math.max(1, Math.min(Math.trunc(o.limit ?? WORK_PAGE) || WORK_PAGE, WORK_PAGE_MAX));
  const me = viewer.userId;
  const rows = (await tx.query(
    `SELECT r.id, r.reference, r.updated_at, r.thread_subject, coalesce(c.name, r.customer_name_read) AS customer
       FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
      WHERE ${rfqVisibleSql(viewer, 1)} AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid)
        AND (r.status IN ('open', 'paused')
          OR (r.status = 'won' AND r.passed_on_at IS NULL AND r.won_at > $2::timestamptz - interval '90 days')
          OR (r.status = 'won' AND r.assignee_id = $1::uuid AND r.passed_on_at > $2::timestamptz - interval '90 days'))`, [me, o.now ?? new Date()])).rows;   // the injected clock, as the rest of the work (W3 review 3.2)
  const work = await rfqWork(tx, viewer, rows.map((r) => r.id as string), o.now ? { now: o.now } : {});
  const counts = Object.fromEntries(SMART_FOLDERS.map((f) => [f, 0])) as Record<SmartFolder, number>;
  const all: Array<Omit<WorkRow, 'latestMail'>> = [];   // (chats and chatPartyId are filled in the loop)
  for (const r of rows) {
    const w = work.get(r.id);
    if (!w) continue;
    for (const f of SMART_FOLDERS) if (inSmartFolder(w, f)) counts[f]++;
    if (inSmartFolder(w, o.folder)) all.push({ rfqId: r.id, reference: r.reference, customer: r.customer ?? null, subject: r.thread_subject ?? null, since: new Date(r.updated_at).toISOString(), mails: 0, chats: 0, chatPartyId: null, work: w });   // mails, chats: filled for the page only (below)
  }
  all.sort((a, b) => (a.since === b.since ? (a.rfqId < b.rfqId ? 1 : -1) : a.since < b.since ? 1 : -1));   // newest change first, then id (the order of the cursor)
  const cur = parseCursor(o.cursor);
  const rest = cur ? all.filter((i) => afterCursor(i, cur)) : all;
  const page = rest.slice(0, limit);
  const nextCursor = rest.length > limit ? cursorOf(page[page.length - 1]!) : null;
  // round 6.0: the mail and chat counts of a row are read for the ONE PAGE only (set-based), never for every RFQ the folder counts run over
  const pageIds = page.map((i) => i.rfqId);
  if (pageIds.length) {
    const mailsOf = new Map((await tx.query(`SELECT x.rfq_id, count(*)::int AS n FROM rfq_mail_ref x WHERE x.rfq_id = ANY($1::uuid[]) GROUP BY x.rfq_id`, [pageIds])).rows.map((m) => [m.rfq_id as string, m.n as number]));
    const chatsOf = new Map((await tx.query(`SELECT DISTINCT ON (w.rfq_id) w.rfq_id, w.party_id, count(*) OVER (PARTITION BY w.rfq_id)::int AS n FROM wa_message w WHERE w.rfq_id = ANY($1::uuid[]) ORDER BY w.rfq_id, w.at DESC`, [pageIds])).rows.map((m) => [m.rfq_id as string, m]));
    for (const i of page) { i.mails = mailsOf.get(i.rfqId) ?? 0; const c = chatsOf.get(i.rfqId); i.chats = c?.n ?? 0; i.chatPartyId = c?.party_id ?? null; }
  }
  const latest = page.length ? (await tx.query(
    `SELECT DISTINCT ON (x.rfq_id) x.rfq_id, x.mailbox_id, x.provider_id, x.thread_id, x.role, x.direction, x.received_at
       FROM rfq_mail_ref x JOIN mailbox mb ON mb.id = x.mailbox_id AND mb.tenant_id = x.tenant_id
      WHERE x.rfq_id = ANY($2::uuid[]) AND x.provider_id IS NOT NULL AND mb.status <> 'disconnected' AND (mb.kind = 'common' OR mb.user_id = $1::uuid)
      ORDER BY x.rfq_id, x.received_at DESC NULLS LAST, x.created_at DESC`, [me, page.map((i) => i.rfqId)])).rows : [];
  const mailOf = new Map(latest.map((m) => [m.rfq_id as string, { mailboxId: m.mailbox_id, messageId: m.provider_id, threadId: m.thread_id ?? null, role: m.role, direction: m.direction, receivedAt: m.received_at ? new Date(m.received_at).toISOString() : null } as WorkMail]));
  const items: WorkRow[] = page.map((i) => ({ ...i, latestMail: mailOf.get(i.rfqId) ?? null }));
  // Possible RFQs: counts only (the person's own marks, minus the ones they said "not for us" to)
  const possible = { strong: 0, other: 0 };
  const marks = (await tx.query(
    `SELECT t.mailbox_id, t.provider_ref, t.signs FROM triage_item t WHERE t.state = 'open' AND t.kind <> 'processing_failed' AND NOT ('partner_reply_unlinked' = ANY(t.signs)) AND ${cardVisibleSql('t', 1)}`, [me])).rows as Array<{ mailbox_id: string; provider_ref: string; signs: SignCode[] }>;
  const dismissed = await dismissalsOf(tx, me);
  const commonDismissed = await commonDismissedOf(tx);   // round 5.4 (P4): a "Not for us" in the common mailbox is everybody's, so the count leaves it out too
  for (const p of marks) if (dismissed.has(p.mailbox_id, p.provider_ref) || commonDismissed.has(p.mailbox_id, p.provider_ref)) continue; else if (strongOf(p.signs)) possible.strong++; else possible.other++;
  return { folder: o.folder, counts, possible, items, nextCursor };
}
