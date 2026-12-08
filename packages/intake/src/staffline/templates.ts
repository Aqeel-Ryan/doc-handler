/**
 * THE STAFF LINE'S TEMPLATES (decision 67; docs/records/WHATSAPP-TEMPLATES.md section 3; K4, K5). The 17 names and their words EXACTLY as the record holds them (English only, decision 52; UTILITY).
 * packages/intake/test/staffline-templates.unit.test.ts fails when a name, a word, a variable or a button differs from the record. The staff line sends ONLY these (K5), and a customer template can never
 * go on it; the customer line sends only CUSTOMER_TEMPLATES (packages/intake/src/whatsapp/rules.ts), and never one of these.
 * Variables are ONLY an RFQ reference, a number of hours, a date or a count: never a name, an amount, an address or the text of the alert (staffParam checks each one).
 */
export type StaffParam = 'reference' | 'hours' | 'date' | 'datetime' | 'count';
export interface StaffTemplate { kind: string | null; body: string; params: readonly StaffParam[]; button: string | null }

export const STAFF_TEMPLATES = {
  spot_rfq_new: { kind: 'rfq_new', body: 'RFQ {{1}} is now yours in MARSA Spot. Open MARSA Spot to start on it.', params: ['reference'], button: null },
  spot_rfq_unclaimed: { kind: 'rfq_unclaimed', body: 'RFQ {{1}} has waited {{2}} working hours and nobody has claimed it. Open MARSA Spot to claim it.', params: ['reference', 'hours'], button: null },
  spot_mail_on_rfq: { kind: 'mail_on_rfq', body: 'A new mail arrived on RFQ {{1}}. Open MARSA Spot to read it.', params: ['reference'], button: null },
  spot_partner_replied: { kind: 'partner_replied', body: 'A partner has replied on RFQ {{1}}. Open MARSA Spot to read it.', params: ['reference'], button: null },
  spot_customer_answered: { kind: 'customer_answered', body: 'The customer has answered on RFQ {{1}}. Open MARSA Spot to read it.', params: ['reference'], button: null },
  spot_review_open: { kind: 'review_open', body: 'A reading on RFQ {{1}} needs your check. Open MARSA Spot to review it.', params: ['reference'], button: null },
  spot_draft_ready: { kind: 'draft_ready', body: 'A draft on RFQ {{1}} is ready for you. Open MARSA Spot to read it and send it from there.', params: ['reference'], button: null },
  spot_chase_exhausted: { kind: 'chase_exhausted', body: 'A partner has not replied on RFQ {{1}} after the last reminder. Open MARSA Spot to see who to call.', params: ['reference'], button: null },
  spot_mail_unhandled: { kind: 'mail_unhandled', body: 'A mail received on {{1}} could not be read. Open MARSA Spot to look at it.', params: ['datetime'], button: null },
  spot_approval_needed: { kind: 'approval_needed', body: 'RFQ {{1}} needs your approval before it can be sent. Open MARSA Spot to decide.', params: ['reference'], button: 'Show the request' },
  spot_approval_reminder: { kind: 'approval_reminder', body: 'The approval request on RFQ {{1}} has waited {{2}} working hours. Open MARSA Spot to decide.', params: ['reference', 'hours'], button: 'Show the request' },
  spot_approval_decided: { kind: 'approval_decided', body: 'Your manager has decided on the approval request for RFQ {{1}}. Open MARSA Spot to see the decision.', params: ['reference'], button: null },
  spot_approval_withdrawn: { kind: 'approval_withdrawn', body: 'The approval request on RFQ {{1}} no longer stands. Open MARSA Spot to see why.', params: ['reference'], button: null },
  spot_sanctions_review: { kind: 'sanctions', body: 'RFQ {{1}} is on hold for a sanctions screening review. Open MARSA Spot to decide.', params: ['reference'], button: null },
  spot_colleague_answered: { kind: 'colleague_answered', body: 'A colleague has answered your question on RFQ {{1}}. Open MARSA Spot to enter the answer.', params: ['reference'], button: null },
  spot_lcl_digest_ready: { kind: 'lcl_digest_ready', body: 'Your weekly LCL list for the week of {{1}} is ready. Open MARSA Spot to read it and send it from there.', params: ['date'], button: null },
  spot_more_updates: { kind: null, body: 'You have {{1}} more updates in MARSA Spot.', params: ['count'], button: null },
} as const satisfies Record<string, StaffTemplate>;
export type StaffTemplateName = keyof typeof STAFF_TEMPLATES;
export const isStaffTemplate = (name: string | null | undefined): name is StaffTemplateName => !!name && Object.hasOwn(STAFF_TEMPLATES, name);
export const MORE_UPDATES: StaffTemplateName = 'spot_more_updates';

/**
 * The sanctions alert NEVER goes to the staff line (the owner, 8 Dec 2026: "The sanctions alert on the staff line stays off": it would leave through Meta). Its template stays in the record (it was written
 * before the ruling) but no kind maps to it here, and the dispatcher never queues a sanctions alert (tested). Undo is the owner's, not a setting.
 */
export const NEVER_ON_STAFF_LINE: ReadonlySet<string> = new Set(['sanctions', 'account_locked']);

/** The alert kind -> its template, for every kind a person who can link may receive (ALERTS-QUIET), minus the ones that never go. */
/** The staff templates the staff line can send, so the ones submitted to Meta and listed on the Admin's screen: every one except a kind that never goes on the staff line (NEVER_ON_STAFF_LINE: the sanctions template). */
export const STAFF_LINE_TEMPLATES: Readonly<Partial<typeof STAFF_TEMPLATES>> = Object.fromEntries(
  (Object.entries(STAFF_TEMPLATES) as Array<[StaffTemplateName, StaffTemplate]>).filter(([, v]) => !v.kind || !NEVER_ON_STAFF_LINE.has(v.kind)));
export const KIND_TEMPLATE: Readonly<Record<string, StaffTemplateName>> = Object.fromEntries(
  (Object.entries(STAFF_TEMPLATES) as Array<[StaffTemplateName, StaffTemplate]>).filter(([, v]) => v.kind && !NEVER_ON_STAFF_LINE.has(v.kind)).map(([k, v]) => [v.kind!, k]));
export const STAFF_KINDS: readonly string[] = Object.keys(KIND_TEMPLATE);

/** What a person may switch on, by role (ALERTS-QUIET's receivers): a coordinator's kinds, and a Manager's (the approval requests addressed to them). */
export const COORDINATOR_KINDS = ['rfq_new', 'rfq_unclaimed', 'mail_on_rfq', 'partner_replied', 'customer_answered', 'review_open', 'draft_ready', 'chase_exhausted', 'mail_unhandled', 'approval_decided', 'approval_withdrawn', 'colleague_answered', 'lcl_digest_ready'] as const;
export const MANAGER_KINDS = ['approval_needed', 'approval_reminder'] as const;
export const kindsFor = (who: { role: string; alsoCoordinator?: boolean }): readonly string[] =>
  who.role === 'manager' ? MANAGER_KINDS : who.role === 'coordinator' || (who.role === 'owner' && who.alsoCoordinator === true) ? COORDINATOR_KINDS : [];

const SHAPES: Record<StaffParam, RegExp> = {
  reference: /^RFQ-\d{4}-\d{3,8}$/,
  hours: /^\d{1,4}$/,
  count: /^\d{1,5}$/,
  date: /^\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/,
  datetime: /^\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}$/,
};
export class StaffParamRefused extends Error { constructor(name: string, i: number) { super(`a ${name} parameter ${i + 1} is not a reference, hours, a date or a count`); this.name = 'StaffParamRefused'; } }
/** The parameters of a staff template, checked: each one is the shape its place allows, or the send is refused (no name, no amount, no words ever reach a template). */
export function staffParams(name: StaffTemplateName, values: readonly string[]): string[] {
  const want = STAFF_TEMPLATES[name].params;
  if (values.length !== want.length) throw new StaffParamRefused(name, values.length);
  return values.map((v, i) => { if (!SHAPES[want[i]!].test(v)) throw new StaffParamRefused(name, i); return v; });
}
/** The template's words with its parameters, as the session message carries them inside the window (the SAME fixed words; never the alert row's text). */
export const fillStaff = (name: StaffTemplateName, values: readonly string[]): string => STAFF_TEMPLATES[name].body.replace(/\{\{(\d)\}\}/g, (_m, n: string) => values[Number(n) - 1] ?? '');
