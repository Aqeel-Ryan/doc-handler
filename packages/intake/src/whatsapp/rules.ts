import { createHash } from 'node:crypto';

/**
 * THE RULES OF THE CUSTOMER LINE, pure (unit tested: packages/intake/test/whatsapp-rules.unit.test.ts). Who may be written to, when, and with what; what a STOP is; what our buttons say; how a chat is sorted.
 * Nothing here reads a database or sends anything.
 */

// ───────────────────────── the 24-hour window (Meta: "Service messages") ─────────────────────────

export const WINDOW_HOURS = 24;
export interface WindowState { open: boolean; closesAt: string | null; hoursLeft: number; minutesLeft: number }
/** The customer service window: open for 24 hours from the customer's LAST message (it resets on each new one). */
export function windowOf(lastInboundAt: Date | string | null, now: Date): WindowState {
  if (!lastInboundAt) return { open: false, closesAt: null, hoursLeft: 0, minutesLeft: 0 };
  const closes = new Date(new Date(lastInboundAt).getTime() + WINDOW_HOURS * 3_600_000);
  const left = closes.getTime() - now.getTime();
  return left > 0 ? { open: true, closesAt: closes.toISOString(), hoursLeft: Math.floor(left / 3_600_000), minutesLeft: Math.floor(left / 60_000) } : { open: false, closesAt: closes.toISOString(), hoursLeft: 0, minutesLeft: 0 };
}

// ───────────────────────── STOP (WHATSAPP-INBOX 13; REVIEW-LATER 4.2) ─────────────────────────

const STOP_WORDS = ['stop', 'unsubscribe', 'إيقاف', 'إلغاء الاشتراك'];
const fold = (t: string): string => t.normalize('NFKC').toLowerCase().replace(/[إأآ]/g, 'ا').replace(/[ً-ْـ]/g, '').replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
const FOLDED = STOP_WORDS.map(fold);
/**
 * 'stop': the message IS a stop word (STOP, UNSUBSCRIBE, إيقاف, إلغاء الاشتراك, any case, punctuation ignored). 'unsure': a short message (five words or fewer) that holds one with other words ("please stop"): the stop is
 * APPLIED (the safe direction) and flagged for a person. Anything longer ("is it a non-stop service?") is not a stop. No confirmation is ever sent back (decision 5).
 */
export function stopOf(text: string | null | undefined): 'stop' | 'unsure' | null {
  const t = fold(text ?? '');
  if (!t) return null;
  if (FOLDED.includes(t)) return 'stop';
  const words = t.split(' ');
  if (words.length > 5) return null;
  return FOLDED.some((w) => (` ${t} `).includes(` ${w} `)) ? 'unsure' : null;
}

// ───────────────────────── what may be sent (the order: inside the window free text; outside it only an approved template, only with a recorded opt-in, never after STOP) ─────────────────────────

export interface PartyState { lastInboundAt: Date | string | null; stoppedAt: Date | string | null; optInAt: Date | string | null }
export type SendRefusal = 'line_off' | 'window_closed' | 'stopped' | 'no_opt_in' | 'template_not_approved' | 'template_held' | 'templates_off';
export type SendCheck = { ok: true; as: 'free' | 'template' } | { ok: false; code: SendRefusal };
const t = (d: Date | string | null): number => (d ? new Date(d).getTime() : NaN);
/** The customer wrote AFTER they said stop (a reply inside that new window is an answer to them). */
export const wroteAfterStop = (p: PartyState): boolean => !p.stoppedAt || t(p.lastInboundAt) > t(p.stoppedAt);
/** A recorded opt-in that stands: recorded, and the customer never said stop (the order: "never after the customer said stop"; nothing in round 4.3 lifts a STOP: listed for the owner). */
export const optInStands = (p: PartyState): boolean => !!p.optInAt && !p.stoppedAt;
/** Free text: only inside the window, and never as an answer to the STOP itself. */
export function mayWriteFree(p: PartyState, now: Date, lineOn: boolean): SendCheck {
  if (!lineOn) return { ok: false, code: 'line_off' };
  if (!windowOf(p.lastInboundAt, now).open) return { ok: false, code: 'window_closed' };
  if (!wroteAfterStop(p)) return { ok: false, code: 'stopped' };
  return { ok: true, as: 'free' };
}
/** A template (outside the window): approved by Meta, templates allowed on the line, a recorded opt-in, and never after STOP. */
/**
 * A template's state on the line (WHATSAPP-TEMPLATES K1): sendable ('ok') only when Meta APPROVED it, Meta's category is UTILITY (never assumed: a category Meta has not reported is not sendable) and its quality
 * is not RED, and it is not held. A re-classification, a pause or a RED rating holds it until the Admin looks ('held').
 */
export type TemplateState = 'ok' | 'not_approved' | 'held';
export function templateStateOf(row: { status: string; category: string | null; quality: string; held: boolean } | null | undefined): TemplateState {
  if (!row) return 'not_approved';
  if (row.held || row.quality === 'red' || (row.category !== null && row.category !== 'utility')) return 'held';
  if (row.status !== 'approved' || row.category !== 'utility') return 'not_approved';
  return 'ok';
}
export function mayUseTemplate(p: PartyState, o: { lineOn: boolean; templatesAllowed: boolean; template: TemplateState }): SendCheck {
  if (!o.lineOn) return { ok: false, code: 'line_off' };
  if (p.stoppedAt) return { ok: false, code: 'stopped' };
  if (!optInStands(p)) return { ok: false, code: 'no_opt_in' };
  if (!o.templatesAllowed) return { ok: false, code: 'templates_off' };
  if (o.template === 'held') return { ok: false, code: 'template_held' };
  if (o.template !== 'ok') return { ok: false, code: 'template_not_approved' };
  return { ok: true, as: 'template' };
}
/** Inside the window free text (or the same message as a session message); outside it the template. */
export function maySend(p: PartyState, now: Date, o: { lineOn: boolean; templatesAllowed: boolean; template: TemplateState }): SendCheck {
  const free = mayWriteFree(p, now, o.lineOn);
  if (free.ok || free.code === 'line_off') return free;
  if (free.code === 'stopped' && windowOf(p.lastInboundAt, now).open) return free;
  return mayUseTemplate(p, o);
}

// ───────────────────────── the customer templates (decision 69; English first, decision 52) ─────────────────────────

export const TEMPLATE_QUOTATION = 'spot_quotation_attached';
export const TEMPLATE_NEED_DETAILS = 'spot_need_details';
export const TEMPLATE_FOLLOW_UP = 'spot_quotation_follow_up';
/**
 * THE ONLY TEMPLATES THE CUSTOMER LINE SENDS (WHATSAPP-TEMPLATES section 2, K5): their names, their words exactly as submitted to Meta, their header and buttons, and the one draft kind each belongs to.
 * packages/intake/test/whatsapp-templates.unit.test.ts fails when these differ from docs/records/WHATSAPP-TEMPLATES.md. A staff template can never go on the customer line (prepareSend refuses any other name).
 */
export const CUSTOMER_TEMPLATES = {
  [TEMPLATE_QUOTATION]: { body: 'Quotation {{1}} from {{2}} is attached.', header: 'document', buttons: ['Accept', 'Ask a question'], kind: 'quotation' },
  [TEMPLATE_NEED_DETAILS]: { body: 'About your request {{1}}: we need a few details to quote. Please reply here.', header: null, buttons: [], kind: 'customer_questions' },
  [TEMPLATE_FOLLOW_UP]: { body: 'Your quotation {{1}} is valid until {{2}}. Reply here if you have questions.', header: null, buttons: [], kind: 'customer_reminder' },
} as const;
export type CustomerTemplate = keyof typeof CUSTOMER_TEMPLATES;
export const isCustomerTemplate = (name: string | null | undefined): name is CustomerTemplate => !!name && Object.hasOwn(CUSTOMER_TEMPLATES, name);
/** A template's words with its parameters, {{1}}, {{2}} in order. */
export const fillTemplate = (name: CustomerTemplate, params: readonly string[]): string => CUSTOMER_TEMPLATES[name].body.replace(/\{\{(\d)\}\}/g, (_m, n: string) => params[Number(n) - 1] ?? '');
/** Decision 69, word for word. */
export const quotationSentence = (number: string, company: string): string => fillTemplate(TEMPLATE_QUOTATION, [number, company]);
export const needDetailsSentence = (reference: string): string => fillTemplate(TEMPLATE_NEED_DETAILS, [reference]);
/** The follow-up's wording is the plan's default (REVIEW-LATER 4.2: decision 69 gives no text); its date is written as the other customer texts write it ("31 Dec 2026", K3). */
export const followUpSentence = (number: string, validUntilIso: string): string => fillTemplate(TEMPLATE_FOLLOW_UP, [number, waDayText(validUntilIso)]);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-31 -> "31 Dec 2026": the same form as the quotation's dayText (packages/quoting/src/quotation/price-format.ts; a test keeps them equal). */
export function waDayText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}
/** The two buttons of the quotation (decision 68); English first, the Arabic labels come later (decision 52). Meta allows 20 characters each. */
export const QUOTE_BUTTONS = [{ which: 'accept', title: 'Accept' }, { which: 'ask', title: 'Ask a question' }] as const;

// ───────────────────────── our buttons: the id names the quotation and its version, so a tap names what it answers ─────────────────────────

export type ButtonWhich = 'accept' | 'ask';
/** quote:<quotation id>:<version>:<first 12 of the message hash>:accept|ask */
export const quoteButtonId = (quoteId: string, version: number, hash: string, which: ButtonWhich): string => `quote:${quoteId}:${version}:${hash.slice(0, 12)}:${which}`;
export function parseButtonId(idText: string | null | undefined): { quoteId: string; version: number; hashPrefix: string; which: ButtonWhich } | null {
  const m = /^quote:([0-9a-f-]{36}):(\d{1,4}):([0-9a-f]{12}):(accept|ask)$/i.exec(idText ?? '');
  return m ? { quoteId: m[1]!.toLowerCase(), version: Number(m[2]), hashPrefix: m[3]!.toLowerCase(), which: m[4]!.toLowerCase() as ButtonWhich } : null;
}

/** THE hash of a WhatsApp message a person reads before pressing Send: the body, the buttons, the template and the PDF's own hash. */
export function waMessageHash(m: { body: string; template: string | null; buttons: readonly string[]; pdfSha256: string | null; to: string }): string {
  return createHash('sha256').update(JSON.stringify(['whatsapp', m.to, m.template, m.body, [...m.buttons], m.pdfSha256])).digest('hex');
}

// ───────────────────────── the sorter for a chat (decision 32: by rules; the model reads only chats the rules settle as RFQ chats) ─────────────────────────

export interface ChatFacts {
  /** The RFQ of OUR message this chat replies to (Meta's context id), if any. */
  replyToRfq: string | null;
  /** An RFQ named by its reference in the text that belongs to this number (or its contact's customer). */
  referencedRfq: string | null;
  /** The open RFQs (last 30 days) of this number, or of the contact a person confirmed for it. */
  openRfqs: string[];
  /** A person confirmed which customer contact this number is. */
  knownContact: boolean;
  /** What the enquiry rules see in the text (no model): 'clear' = they read a route; 'sign' = it looks like an enquiry but the rules cannot read it; 'none'. */
  enquiry: 'clear' | 'sign' | 'none';
  /** "Not for us" was said on this number's Possible RFQ (and not undone). */
  dismissed: boolean;
  /** The text carries a sign of an ANSWER (yes, no, a price, a change, a question) or of shipping (the mail sorter's sign words); "Happy Eid" carries none. */
  answerSign: boolean;
}
export type ChatVerdict =
  | { verdict: 'join'; rfqId: string; rule: 'reply_to_ours' | 'reference' | 'open_rfq' }
  | { verdict: 'new_rfq'; rule: 'known_contact_enquiry' | 'clear_enquiry' }
  | { verdict: 'possible'; rule: 'unsure_enquiry' }
  | { verdict: 'ordinary'; rule: 'no_sign' | 'dismissed' };
/** The order: the reply context, an RFQ reference, the number's one open RFQ, then the text. A Possible RFQ only when the rules are unsure (decision 40). */
export function sortChat(f: ChatFacts): ChatVerdict {
  if (f.replyToRfq) return { verdict: 'join', rfqId: f.replyToRfq, rule: 'reply_to_ours' };
  if (f.referencedRfq) return { verdict: 'join', rfqId: f.referencedRfq, rule: 'reference' };
  // the number's one open RFQ is joined only by a message that reads as about it (W3 review 4.3): a greeting stays an ordinary chat and is never read by the model
  if (f.openRfqs.length === 1 && (f.answerSign || f.enquiry !== 'none')) return { verdict: 'join', rfqId: f.openRfqs[0]!, rule: 'open_rfq' };
  if (f.enquiry === 'none') return { verdict: 'ordinary', rule: 'no_sign' };
  if (f.knownContact) return { verdict: 'new_rfq', rule: 'known_contact_enquiry' };
  if (f.enquiry === 'clear') return { verdict: 'new_rfq', rule: 'clear_enquiry' };
  if (f.dismissed) return { verdict: 'ordinary', rule: 'dismissed' };
  return { verdict: 'possible', rule: 'unsure_enquiry' };
}

/** An answer's signs in a chat (the mail sorter's sign words are added by the caller): yes, no, a change, a cancellation, a question, a price talk. English and Arabic. */
export const ANSWER_SIGNS = /\b(?:yes|yeah|yep|ok|okay|accept(?:ed)?|agreed?|approved?|confirm(?:ed)?|go ahead|proceed|book(?:ed)?|no|not interested|too (?:high|expensive)|discount|cheaper|best price|cancel(?:led)?|change|instead|price|rate|quote|quotation|offer)\b|\?|؟|نعم|موافق|أوافق|اوافق|تمام|احجز|لا\s|غالي|خصم|إلغاء|الغاء|تغيير|بدل|سعر|عرض|كم/i;

/** How a person may record an opt-in (WHATSAPP-INBOX 13). */
export const OPT_IN_SOURCES = ['in_writing', 'website', 'by_phone', 'in_person', 'company_form'] as const;
export type OptInSource = (typeof OPT_IN_SOURCES)[number];
/** The consent text's version a person records with the opt-in (the Owner approves the wording: END-CHECKLIST). */
export const CONSENT_TEXT_VERSION = 'consent-v1';

/** The message kinds that carry a file: its bytes are kept SEALED in wa_media (the owner's ruling, 8 Dec 2026), scanned first; a voice note is played, never transcribed. */
export const MEDIA_KINDS = new Set(['image', 'document', 'audio', 'voice', 'video', 'sticker']);
/** "Not for us" on a Possible RFQ chat can be undone by any coordinator for 12 hours (decision 40). */
export const NOT_FOR_US_UNDO_HOURS = 12;
