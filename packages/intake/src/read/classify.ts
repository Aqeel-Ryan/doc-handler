import { z } from 'zod';
import { assemble, askModel, ENQUIRY_BASE_SCHEMA, groundModel, mergeFacts, type EnquiryContext, type EnquiryRead, type ModelEnquiry } from './enquiry.ts';
import { readFacts } from './enquiry-rules.ts';
import type { Facts } from './enquiry-rules.ts';
import type { MailText } from './types.ts';
import { MAIL_READING_BLOCK } from './prompt-blocks.ts';

/**
 * The small classifier for mail the rules cannot decide (task `mail-classify`, Haiku). It is only asked about mail that would otherwise become a card under
 * "Mail that needs a person" (an outside mail the reader could not read, or that "might be an enquiry"). Its limits, each tested:
 *   - It may turn the card into an RFQ ONLY when it says "new enquiry" AND every value it read appears in the mail (the enquiry reader's own check) AND
 *     what is left reads as a lane. One value that is not in the mail and the card stays.
 *   - It may NEVER mark mail as noise. "Probably not an RFQ" keeps the card, adds that label and sorts the card to the bottom.
 *   - A failed call is not an opinion: no label, no change, the rules' card stands.
 *   - Mail on an existing RFQ (change, cancellation, an answer) is not classified here: that waits for the round after sending, where it is acted on.
 */
export const MAIL_KINDS = ['new_enquiry', 'answer_to_questions', 'partner_rates', 'invoice_or_bill', 'auto_reply', 'other_business', 'unclear'] as const;
export type MailKind = (typeof MAIL_KINDS)[number];
/** The kinds that read as "probably not an RFQ": the card stays, labelled. */
export const NOT_RFQ_KINDS: readonly MailKind[] = ['answer_to_questions', 'partner_rates', 'invoice_or_bill', 'auto_reply', 'other_business'];
export const KIND_WORDS: Record<MailKind, string> = {
  new_enquiry: 'a new enquiry', answer_to_questions: 'a short answer to a question', partner_rates: 'rates from a freight partner', invoice_or_bill: 'an invoice or a bill',
  auto_reply: 'an automatic reply', other_business: 'other business mail', unclear: 'unclear',
};

const { is_enquiry: _drop, ...enquiryProps } = ENQUIRY_BASE_SCHEMA.properties;
void _drop;
export const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: [...MAIL_KINDS], description: 'new_enquiry: asks for a quote to move cargo as one shipment. answer_to_questions: a short reply to questions someone asked the sender. partner_rates: a carrier, airline or agent sending its own rates or a circular nobody asked for. invoice_or_bill: an invoice, statement or payment request. auto_reply: out of office or other automatic answer. other_business: any other business mail. unclear: cannot tell.' },
    ...enquiryProps,
  },
  required: ['kind', ...ENQUIRY_BASE_SCHEMA.required.filter((k) => k !== 'is_enquiry')],
  additionalProperties: false,
};
export const CLASSIFY_INSTRUCTIONS = `You read one email received by a freight forwarder, in English or Arabic, and say what kind of mail it is.
${MAIL_READING_BLOCK}
kind: new_enquiry only when the sender asks for a quote to move cargo as one shipment. A mail that only answers earlier questions, offers the sender's own rates, bills us or is automatic gets its own kind (answer_to_questions, partner_rates, invoice_or_bill, auto_reply, other_business). Use unclear when you cannot tell.
When kind is new_enquiry, fill the other fields from the email. For any other kind, leave the other fields "" or 0.`;

const ClassifyZ = z.object({
  kind: z.enum(MAIL_KINDS),
  customer_name: z.string().max(200), mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL', 'none']), origin: z.string().max(120), destination: z.string().max(120), goods: z.string().max(300),
  container_type: z.string().max(30), container_count: z.number().int().min(0).max(10000), trucks: z.number().int().min(0).max(1000), truck_type: z.string().max(40),
  pallets: z.number().int().min(0).max(100000), pieces: z.number().int().min(0).max(100000), weight_kg: z.number().min(0).max(1e9), volume_cbm: z.number().min(0).max(1e7),
  incoterm: z.string().max(10), ready_date: z.string().max(10), needed_by: z.string().max(10),
  transshipment: z.enum(['direct_only', 'via_hub', 'none']), via_hub: z.string().max(120), confidence: z.enum(['certain', 'likely', 'unsure']), unsure_fields: z.array(z.string().max(40)).max(20),
});
export type ModelClassification = z.infer<typeof ClassifyZ>;
export const parseClassification = (raw: unknown): ModelClassification | null => { const p = ClassifyZ.safeParse(raw); return p.success ? p.data : null; };
export const classifyModelText = (mail: MailText): string => `From: ${mail.fromName ?? ''} <${mail.from ?? ''}>\nSubject: ${mail.subject}\n\n${mail.body}`;

/** Every non-empty value the model claimed, and whether the mail holds it (the check the enquiry reader uses). */
export function claimedValues(m: ModelClassification, grounded: Partial<Facts>): Array<{ field: string; ok: boolean }> {
  const g = grounded as Record<string, unknown>;
  const rows: Array<[string, boolean, string]> = [
    ['customer_name', !!m.customer_name, 'customerName'], ['mode', m.mode !== 'none', 'mode'], ['origin', !!m.origin, 'originText'], ['destination', !!m.destination, 'destText'], ['goods', !!m.goods, 'goods'],
    ['container_type', !!m.container_type, 'containerType'], ['container_count', m.container_count > 0, 'containerCount'], ['trucks', m.trucks > 0, 'trucks'], ['truck_type', !!m.truck_type, 'truckType'],
    ['pallets', m.pallets > 0, 'pallets'], ['pieces', m.pieces > 0, 'pieceCount'], ['weight_kg', m.weight_kg > 0, 'weightKg'], ['volume_cbm', m.volume_cbm > 0, 'volumeCbm'], ['incoterm', !!m.incoterm, 'incoterm'],
    ['ready_date', !!m.ready_date, 'readyDate'], ['needed_by', !!m.needed_by, 'neededBy'], ['via_hub', m.transshipment === 'via_hub' && !!m.via_hub, 'viaHubText'],
  ];
  return rows.filter(([, claimed]) => claimed).map(([field, , key]) => ({ field, ok: g[key] !== undefined }));
}

export type Classification =
  /** The call failed (or gave nothing usable): NOT an opinion. The rules' outcome stands, nothing is labelled. */
  | { status: 'failed' }
  | { status: 'opinion'; kind: MailKind; label: 'probably_not_rfq' | null; read: EnquiryRead | null; ungrounded: string[] };

/** Asks the model what the mail is. Never throws for a bad answer. `read` is set only when the card may become an RFQ. */
export async function classifyMail(mail: MailText, ctx: EnquiryContext): Promise<Classification> {
  if (!ctx.reader) return { status: 'failed' };
  const { data, failed } = await askModel('mail-classify', CLASSIFY_INSTRUCTIONS, CLASSIFY_SCHEMA, classifyModelText(mail), ctx, parseClassification);
  if (!data) return { status: 'failed' };
  void failed;
  const text = `${mail.subject}\n${mail.body.slice(0, 8000)}`;
  const label = NOT_RFQ_KINDS.includes(data.kind) ? 'probably_not_rfq' as const : null;
  if (data.kind !== 'new_enquiry') return { status: 'opinion', kind: data.kind, label, read: null, ungrounded: [] };
  const asEnquiry: ModelEnquiry = { ...data, is_enquiry: true };
  const grounded = groundModel(asEnquiry, text, ctx.today);
  const ungrounded = claimedValues(data, grounded).filter((c) => !c.ok).map((c) => c.field);
  if (ungrounded.length) return { status: 'opinion', kind: data.kind, label: null, read: null, ungrounded };
  const rules = readFacts(text, ctx);
  const merged = mergeFacts(rules, grounded);
  const readsAsLane = !!(merged.originText && merged.destText) || merged.routeFound;
  if (!readsAsLane) return { status: 'opinion', kind: data.kind, label: null, read: null, ungrounded: [] };
  return { status: 'opinion', kind: data.kind, label: null, read: assemble(merged, text, mail, ctx, { readBy: 'model', confidence: data.confidence, modelFailed: false, unsure: data.unsure_fields }), ungrounded: [] };
}
