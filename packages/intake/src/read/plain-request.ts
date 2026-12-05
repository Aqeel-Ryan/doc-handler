import { z } from 'zod';
import { assemble, askModel, ENQUIRY_SCHEMA, groundModel, mergeFacts, type EnquiryContext, type EnquiryRead } from './enquiry.ts';
import { readFacts } from './enquiry-rules.ts';
import { appearsIn, emailAppears } from './ground.ts';
import { EMAIL_IN_TEXT, EMAIL_RE } from './text.ts';
import { instructionCue, isInstructionAddress, mentionedNotUsed } from './instruction-address.ts';
import type { MailText } from './types.ts';

/**
 * A plain request from inside: "Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed". Rules first; the model (task `plain-request`)
 * only for what the rules cannot decide. EVERY value must appear in the mail text (normalised) or it stays blank. An email address is never invented:
 * it is taken from the text only, and never the company's own.
 */
export interface PlainRequestContext extends EnquiryContext { isInsideAddress(address: string): boolean }
export interface PlainRequestRead {
  customerName: string | null;
  contactName: string | null;
  contactEmail: string | null;
  /** Addresses written inside an instruction ("send our price list to x@y", "cc ...", "أرسل إلى ..."): never taken as the customer's; shown as "mentioned in the text, not used". */
  mentionedEmails: string[];
  /** The lane and cargo, read the same way as a customer's own enquiry (the sender is NOT the customer, so its address and name are not used). */
  enquiry: EnquiryRead;
  readBy: 'rules' | 'model' | 'rules+model';
  modelFailed: boolean;
}

const LEGAL = String.raw`(?:LLC|L\.L\.C\.?|WLL|W\.L\.L\.?|Co\.?|Ltd\.?|Limited|Inc\.?|FZE|FZCO|FZC|Est\.?|Trading|Group|Company|Corp\.?|Logistics|Industries|Enterprises)`;
const NAME_STOP = /\s(?:from|to|ex|for|ready|contact|attn|attention|please|pls|ship|shipping|cargo|goods|fob|cif|exw|incoterm|\d)/i;
const BAD_FIRST = /^(?:the|a|an|this|these|that|our|my|rates?|rate|price|prices|lcl|fcl|ftl|ltl|air|sea|road|freight|container|containers|truck|trucks|shipment|from|to|us|me|you|them|one|two|three)$/i;

/** A company name cut from the words after a cue: up to a comma, a stop word or a digit, at most six words, starting with a capital. */
function nameAfter(s: string): string | null {
  const head = s.split(/[,;:\n(]| - /)[0] ?? '';
  const stop = NAME_STOP.exec(` ${head}`.replace(/^\s/, ' x '));
  let t = stop ? head.slice(0, Math.max(0, stop.index - 2)) : head;
  t = t.trim().replace(/[.\s]+$/, '').replace(new RegExp(String.raw`(\b${LEGAL})\.?$`, 'i'), '$1');
  const words = t.split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length || BAD_FIRST.test(words[0]!) || !/^[\p{Lu}\p{N}]/u.test(words[0]!) || /^\d/.test(words[0]!)) return null;
  return words.join(' ');
}

export function readCustomerName(text: string): string | null {
  const cues = [
    /(?:customer|client|company|account|on behalf of)\s*(?:name)?\s*[:\-=]\s*([^\n]{2,80})/i,
    /(?:quote|quotation|rfq|rates?|price|pricing|offer|enquiry|inquiry)\s+(?:for|to|of)\s+(?:customer\s+|client\s+)?([^\n]{2,80})/i,
    /(?:^|\n)\s*(?:please\s+|pls\s+|kindly\s+)?(?:quote|price)[ \t]+([^\n]{2,80})/i,
    new RegExp(String.raw`\bfor\s+((?:\p{Lu}[\p{L}&'.-]*\s+){0,4}\p{Lu}[\p{L}&'.-]*\s+${LEGAL})`, 'iu'),
  ];
  for (const re of cues) { const m = re.exec(text); const n = m ? nameAfter(m[1]!) : null; if (n) return n; }
  return null;
}

export function readContactName(text: string): string | null {
  const m = /\b(?:[Cc]ontact(?:\s+[Pp]erson|\s+[Nn]ame)?|[Aa]ttn\.?|[Aa]ttention|مسؤول\s*التواصل|جهة\s*الاتصال)\s*(?:is|:|-|=)?\s*(\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)?)/u.exec(text);
  const n = m?.[1]?.trim();
  return n && !/^(?:details|info|information|person|name|email|number|phone)$/i.test(n) ? n : null;
}

/** The first address in the text that is not inside the company and does not stand inside an instruction ("send ... to", "cc", "reply to", "أرسل", "نسخة"...). */
export function readContactEmail(text: string, isInside: (a: string) => boolean): string | null {
  for (const m of text.matchAll(EMAIL_IN_TEXT)) { const a = m[0].toLowerCase().replace(/[.,;]+$/, ''); if (EMAIL_RE.test(a) && !isInside(a) && !instructionCue(text, m.index!)) return a; }
  return null;
}

const PlainZ = z.object({
  is_enquiry: z.boolean(), customer_name: z.string().max(200), contact_name: z.string().max(120), contact_email: z.string().max(200),
  mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL', 'none']), origin: z.string().max(120), destination: z.string().max(120), goods: z.string().max(300),
  container_type: z.string().max(30), container_count: z.number().int().min(0).max(10000), trucks: z.number().int().min(0).max(1000), truck_type: z.string().max(40),
  pallets: z.number().int().min(0).max(100000), pieces: z.number().int().min(0).max(100000), weight_kg: z.number().min(0).max(1e9), volume_cbm: z.number().min(0).max(1e7),
  incoterm: z.string().max(10), ready_date: z.string().max(10), needed_by: z.string().max(10),
  transshipment: z.enum(['direct_only', 'via_hub', 'none']), via_hub: z.string().max(120), confidence: z.enum(['certain', 'likely', 'unsure']), unsure_fields: z.array(z.string().max(40)).max(20),
});

export const PLAIN_REQUEST_SCHEMA = {
  ...ENQUIRY_SCHEMA,
  properties: {
    ...ENQUIRY_SCHEMA.properties,
    customer_name: { type: 'string', description: 'the CUSTOMER company the request is for, as written in the mail (not the sender\'s own company); empty when not stated' },
    contact_name: { type: 'string', description: 'the customer\'s contact person as written; empty when not stated' },
    contact_email: { type: 'string', description: 'the customer contact\'s email address exactly as written in the mail; empty when the mail has none. Never make one up.' },
  },
  required: [...ENQUIRY_SCHEMA.required, 'contact_name', 'contact_email'],
};
export const PLAIN_REQUEST_INSTRUCTIONS = `A colleague at a freight forwarder writes to the team asking for a quotation for one of their customers, in English or Arabic (for example "Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed").
Extract the customer company, the contact name and email, the route, the cargo, the equipment, the Incoterm and the dates, as ONE shipment.
Copy only what the mail actually says, in the words written. Never guess and never invent an email address: use "" or 0 when a value is not stated.
mode: FCL full containers, LCL part container, AIR air freight, FTL full truck, LTL part truck load, none when not said.`;

export const plainModelText = (mail: MailText): string => `Subject: ${mail.subject}\n\n${mail.body}`;
export const parsePlain = (raw: unknown) => { const p = PlainZ.safeParse(raw); return p.success ? p.data : null; };

/** The people-and-place facts of a plain request. `mail.body` is the NEW text of the inside mail. */
export async function readPlainRequest(mail: MailText, ctx: PlainRequestContext): Promise<PlainRequestRead> {
  const text = `${mail.subject}\n${mail.body.slice(0, 8000)}`;
  const facts = readFacts(text, ctx);
  let customerName = readCustomerName(mail.body) ?? readCustomerName(mail.subject);
  let contactName = readContactName(text);
  let contactEmail = readContactEmail(text, ctx.isInsideAddress);
  let merged = { ...facts, ...(customerName ? { customerName } : {}) };
  let readBy: PlainRequestRead['readBy'] = 'rules';
  let modelFailed = false;

  const decided = !!(customerName && merged.mode && merged.originText && merged.destText);
  if (!decided && ctx.reader) {
    const { data, failed } = await askModel('plain-request', PLAIN_REQUEST_INSTRUCTIONS, PLAIN_REQUEST_SCHEMA, plainModelText(mail), ctx, parsePlain);
    modelFailed = failed;
    if (data) {
      const g = groundModel(data, text, ctx.today);
      merged = mergeFacts(merged, g);
      if (!customerName && g.customerName) customerName = g.customerName;
      if (!contactName && data.contact_name && appearsIn(data.contact_name, text)) contactName = data.contact_name.trim();
      const e = data.contact_email.trim().toLowerCase();
      if (!contactEmail && e && EMAIL_RE.test(e) && emailAppears(e, text) && !ctx.isInsideAddress(e) && !isInstructionAddress(e, text)) contactEmail = e;   // an instruction's address is never the customer's, whatever the model says
      readBy = 'rules+model';
    }
  }
  // No mail is passed: the sender is the requester, never the customer.
  const enquiry = assemble(merged, text, null, ctx, { readBy, confidence: 'likely', modelFailed });
  enquiry.customerName = customerName; enquiry.customerEmail = contactEmail;
  const mentionedEmails = mentionedNotUsed(text, ctx.isInsideAddress).filter((a) => a !== contactEmail);
  return { customerName, contactName, contactEmail, mentionedEmails, enquiry, readBy, modelFailed };
}
