// THE fixed tool list (docs/plans/AQEEL.md E2): 24 tools, a closed enum. No SQL tool, no HTTP tool, no web tool, and no input that is an address or a free recipient.
// FROZEN for the recording: the planner's instructions and schema are built from this file, and a cassette key includes them.
import { z } from 'zod';
import { isWaAlertKey, PLANNER_CHOICES as CHOICES } from '@spot/kernel';

export type ToolKind = 'read' | 'prepare' | 'act';
const ref = z.string().trim().min(8).max(40);
const word = (n: number) => z.string().trim().min(1).max(n);
const int = (lo: number, hi: number) => z.string().regex(/^\d{1,4}$/).transform(Number).pipe(z.number().int().min(lo).max(hi));
const MODE = z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const ASKS = ['rate', 'currency_unit', 'validity', 'transit', 'departure', 'carrier', 'routing', 'coverage'] as const;
export const SCREENS = ['rfqs', 'new_rfq', 'rfq', 'triage', 'customers', 'partners', 'rate_sheets', 'margin_rules', 'exchange_rates', 'destination_tariff', 'archive', 'mailboxes', 'alerts', 'team', 'settings', 'account', 'audit'] as const;
// margin_rules: the Markup rules page is gone (decision 77); the name stays so the frozen tool description is unchanged, and it now opens Customers, where each customer's margins are.
export const SCREEN_PATH: Record<(typeof SCREENS)[number], string> = {
  rfqs: '/rfqs', new_rfq: '/rfqs/new', rfq: '/rfqs/:id', triage: '/triage', customers: '/customers', partners: '/partners', rate_sheets: '/rate-sheets', margin_rules: '/customers',
  exchange_rates: '/exchange-rates', destination_tariff: '/destination-tariff', archive: '/archive', mailboxes: '/mailboxes', alerts: '/alerts', team: '/team', settings: '/settings', account: '/account', audit: '/audit',
};

export interface ToolDef { kind: ToolKind; args: z.ZodType<Record<string, unknown>>; doc: string; /** Keys of the result that are money: removed on WhatsApp unless the Owner allows prices (E4). */ money: string[]; /** Reads text that came from outside mail: the turn is tainted. */ readsOutside?: boolean }
const def = (kind: ToolKind, shape: z.ZodRawShape, doc: string, o: { money?: string[]; readsOutside?: boolean } = {}): ToolDef =>
  ({ kind, args: z.object(shape).strict() as unknown as z.ZodType<Record<string, unknown>>, doc, money: o.money ?? [], readsOutside: o.readsOutside });

/** A few words per saved answer, in the planner's tool line, so that a person's own words find the right choice key (a key like passed_on_moment says little). */
const CHOICE_GLOSS: Record<string, string> = {
  passed_on_moment: 'when an RFQ moves to "Passed on by me"', shipper_details_in_booking: 'how much of the shipper the partner sees in the booking confirmation',
  plain_yes_from_customer: 'what happens when a customer answers a quotation with a plain yes', partner_deadline_passed: 'what happens when the partners\' deadline passes',
  cc_common: 'the common mailbox in Cc', quotation_routing: 'show or hide the routing on the quotation', quotation_layout: 'quotation lines or one total',
  draft_language_unknown: 'the language of drafts when the customer\'s language is not known', footer_on_replies: 'your footer on replies and forwards', lcl_digest: 'the weekly LCL list of your own RFQs (on = prepare it each week)',
  whatsapp_follow_up: 'a follow-up prepared on WhatsApp after a quotation the customer has not answered (on = prepare it)',
  // round 5.0 (decision 51): the WhatsApp updates, one on/off answer per alert kind. Named together in one clause of the tool line (below) so the line stays short.
  wa_alert_rfq_new: 'an RFQ is given to you', wa_alert_rfq_unclaimed: 'an RFQ nobody claimed', wa_alert_mail_on_rfq: 'new mail on your RFQ', wa_alert_partner_replied: 'a partner replied',
  wa_alert_customer_answered: 'the customer answered', wa_alert_review_open: 'a reading needs your check', wa_alert_draft_ready: 'a draft is ready', wa_alert_chase_exhausted: 'a partner silent after the last reminder',
  wa_alert_mail_unhandled: 'a mail could not be read', wa_alert_manager_decided: 'your manager decided your request', wa_alert_request_withdrawn: 'a request you sent no longer stands',
  wa_alert_colleague_answered: 'a colleague answered your question', wa_alert_lcl_digest_ready: 'the weekly LCL list is ready', wa_alert_request_to_decide: 'a request waits for your decision (Managers)',
  wa_alert_request_still_waiting: 'a request still waits for your decision (Managers)',
};
const ALERT_CHOICES = CHOICES.filter((c) => isWaAlertKey(c.key));
const OTHER_CHOICES = CHOICES.filter((c) => !isWaAlertKey(c.key));

export const TOOLS = {
  // There is no "all RFQs" scope (docs/DECISIONS.md 12): the scopes are mine and unassigned, and no scope means what the person may see (rfqVisibleSql: own and unassigned).
  // Round 3.3 (P13): the doc line no longer offers `all`. The argument parser still reads a stray `all` as no scope (an older plan or a model's slip): it can never widen what the person sees.
  find_rfqs: def('read', { text: word(80).optional(), scope: z.preprocess((v) => (v === 'all' ? undefined : v), z.enum(['mine', 'unassigned']).optional()), stage: z.enum(['new', 'sourcing', 'compare', 'quote', 'awaiting', 'closed']).optional(), status: z.enum(['open', 'paused', 'won', 'lost', 'expired', 'cancelled']).optional(), mode: MODE.optional(), limit: int(1, 10).optional() },
    'List or search RFQs. text = a reference, customer, partner or place. args: text?, scope? mine|unassigned, stage? new|sourcing|compare|quote|awaiting|closed, status? open|paused|won|lost|expired|cancelled, mode?, limit? 1-10'),
  rfq_status: def('read', { ref }, 'Where one RFQ stands and what it waits on. args: ref'),
  what_needs_me: def('read', {}, 'What waits for the person today, from the Needs me filter of the inbox: drafts to send, unclaimed RFQs, replies and answers waiting, expiring quotations, other next steps. no args'),
  partners_not_replied: def('read', { ref: ref.optional() }, 'Partners asked for a price who have not answered. args: ref? (none = all the person\'s RFQs)'),
  explain_why: def('read', { ref, subject: z.enum(['option', 'partner']), id: word(80).optional() }, 'The stored reasons why a price option is incomplete, not eligible or not marked Lowest price (subject=option), or why a partner was not matched (subject=partner). args: ref, subject, id? (an option id, or a partner name or id)'),
  partner_response_times: def('read', { partner: word(80).optional(), days: int(1, 365).optional(), mode: MODE.optional() }, 'How fast partners answer. args: partner?, days? 1-365, mode?'),
  past_partner_quotes: def('read', { origin: word(60), destination: word(60), mode: MODE, months: int(1, 24).optional() }, 'Earlier partner prices for a route. args: origin, destination (place names in English or UN/LOCODE), mode FCL|LCL|AIR|FTL|LTL, months? 1-24', { money: ['quotes'] }),
  outcome_stats: def('read', { from: date.optional(), to: date.optional(), group_by: z.enum(['none', 'mode', 'month']).optional() }, 'Won, lost, expired, cancelled counts, win rate and lost reasons. args: from? YYYY-MM-DD, to?, group_by? none|mode|month', { money: ['value'] }),
  time_to_quote: def('read', { from: date.optional(), to: date.optional(), mode: MODE.optional() }, 'How long from a request to the first quotation sent. args: from?, to?, mode?'),
  rfq_money: def('read', { ref }, 'Cost, markup, selling price and validity of one RFQ. args: ref', { money: ['cost', 'margin_pct', 'sell', 'price', 'currency', 'option_price'] }),
  read_partner_reply: def('read', { ref, partner: word(80).optional() }, 'What a partner wrote on an RFQ. args: ref, partner?', { money: ['quotes'], readsOutside: true }),
  read_customer_mail: def('read', { ref }, 'What the customer last wrote on an RFQ. args: ref', { readsOutside: true }),
  guide_help: def('read', { search_terms_en: word(120) }, 'How to do something in the app (from the screen guides). args: search_terms_en = up to 8 English search words'),
  open_screen: def('read', { screen: z.enum(SCREENS), ref: ref.optional() }, `A link to a screen. args: screen ${SCREENS.join('|')}, ref? (required for screen=rfq)`),
  prepare_customer_questions: def('prepare', { ref }, 'Write or refresh the draft of questions to the customer. args: ref'),
  prepare_reminder: def('prepare', { ref, to: z.enum(['customer', 'partner']), partner: word(80).optional() }, 'Draft a reminder. args: ref, to customer|partner, partner? (name or id, when to=partner)'),
  prepare_partner_followup: def('prepare', { ref, partner: word(80).optional(), asks: z.string().max(200).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(z.enum(ASKS)).max(8)).optional(), note: word(300).optional() },
    `Draft a follow-up to a partner who replied. args: ref, partner?, asks? comma list of ${ASKS.join(',')}, note? = the person's OWN words copied exactly from the question, to put in the message`),
  prepare_cover_note: def('prepare', { ref }, 'Open the quotation cover message draft. args: ref', { money: ['preview'] }),
  prepare_rfq_from_text: def('prepare', {}, 'Make an RFQ from the text the person pasted in this message (shown as [pasted text, N characters]). no args'),
  propose_send: def('act', { ref: ref.optional(), message_id: z.string().uuid().optional() }, 'Show a card to send a draft; the person presses Send. args: ref?, message_id? (a draft id from the known ids)', { money: ['body'] }),
  propose_claim: def('act', { ref }, 'Show a card to claim an unassigned RFQ. args: ref'),
  propose_pass_on: def('act', { ref, to_user: word(80) }, 'Show a card to pass an RFQ to a colleague. args: ref, to_user = the name the person typed'),
  propose_extend_deadline: def('act', { ref, hours: int(1, 720) }, 'Show a card to give partners more working hours. args: ref, hours 1-720'),
  propose_outcome: def('act', { ref, outcome: z.enum(['won', 'lost']), reason: z.enum(['price', 'timing', 'competitor', 'no_response', 'customer_cancelled', 'cannot_serve', 'duplicate', 'other']).optional() }, 'Show a card to record won or lost. args: ref, outcome won|lost, reason? (needed for lost) price|timing|competitor|no_response|customer_cancelled|cannot_serve|duplicate|other'),
  // ask-once answers (decision 18, step 3d). The doc line names ALL the choices (eleven since round 4.3; plus the fifteen WhatsApp updates since round 5.0, named in one clause) on purpose: a choice becomes askable when its step is built (it is refused until then, by the card), and the planner prompt, which the recordings are keyed on, must not change each time.
  // ask-once answers (decision 18, step 3d): the person's own saved answers to the questions MARSA asked once, and a card to change one
  list_my_choices: def('read', {}, 'The person\'s saved answers to the questions MARSA asked them once (for example: the footer on replies, the common mailbox in Cc, the language of drafts, the weekly LCL list, the WhatsApp updates). no args'),
  propose_choice_change: def('act', { choice: z.enum(CHOICES.map((c) => c.key) as [string, ...string[]]), value: word(32) }, `Show a card to change one saved answer: use it to turn one on or off or to pick another option (list_my_choices only reads them). args: choice ${OTHER_CHOICES.map((c) => `${c.key} (${c.options.map((o) => o.value).join('|')}) = ${CHOICE_GLOSS[c.key] ?? c.key}`).join('; ')}; the WhatsApp updates, each (on|off) = whether that update also comes to the person's linked WhatsApp: ${ALERT_CHOICES.map((c) => `${c.key} = ${CHOICE_GLOSS[c.key] ?? c.key}`).join(', ')}; value = one of that choice's options`),
} as const satisfies Record<string, ToolDef>;

export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];
export const isTool = (s: string): s is ToolName => Object.hasOwn(TOOLS, s);
export const ARG_NAMES = [...new Set(TOOL_NAMES.flatMap((n) => Object.keys((TOOLS[n].args as unknown as { shape: Record<string, unknown> }).shape)))].sort();

/** What Aqeel never does. The planner may only NAME the reason; the words and the link are written by code (never.ts). */
export const NEVER_REASONS = ['confirm_margin', 'choose_quote', 'sanctions_decision', 'lane_review', 'payment_terms', 'settings_users', 'delete', 'send_directly', 'change_recipient', 'price_on_whatsapp', 'out_of_scope'] as const;
export type NeverReason = (typeof NEVER_REASONS)[number];
