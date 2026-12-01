import { MILESTONE_KINDS, type MilestoneKind } from './milestones.ts';
import { checkEvent } from './sanity.ts';
import { findDate, hasStatusPhrase, parseStatusMail, type PortEventInput } from './port.ts';

/**
 * Status mails, in two steps. Rules first (port.ts parseStatusMail); only when the rules find NOTHING, a model (Haiku) reads the mail through the same JSON
 * reader the mail sorter and the Sales reader use (the extraction port for free text). The model's answer is never trusted as it stands:
 *   - a kind must be one of ours; a date must be a real date, not more than a week ahead;
 *   - a container, B/L or booking number must appear in the mail's own text (a number the model invented is dropped);
 *   - only facts are returned; the mail's text is not kept.
 * A mail that states a status but has no usable reference (nothing to tie it to a shipment) is reported as `noReference`, so the caller puts it in front of a person.
 * Residency: this sends mail text to the model API, so it is for synthetic data until D-08 is decided (the reader is off unless LLM_MODE is live/record with a key).
 */
export interface StatusReader { readonly id: string; readJson(task: { name: string; instructions: string; schema: Record<string, unknown>; text: string; maxTokens?: number }): Promise<unknown | null> }

/** The kinds a mail can state. `unrecognised_discharge` is made by MARSA when a place is not understood: it is never read from a mail (and the recorded model answers stay valid). */
const READABLE_KINDS = MILESTONE_KINDS.filter((k) => k !== 'unrecognised_discharge');
export const STATUS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['is_status', 'events'],
  properties: {
    is_status: { type: 'boolean' },
    events: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'date', 'container_no', 'bl_no', 'booking_no', 'cause', 'location'],
        properties: {
          kind: { type: 'string', enum: [...READABLE_KINDS] },
          date: { type: ['string', 'null'], description: 'YYYY-MM-DD, as stated in the mail' },
          container_no: { type: ['string', 'null'] }, bl_no: { type: ['string', 'null'] }, booking_no: { type: ['string', 'null'] },
          cause: { type: ['string', 'null'] },
          location: { type: ['string', 'null'], description: 'The port or place where it happened, exactly as the mail names it; null if it is not named' },
        },
      },
    },
  },
};
export const STATUS_INSTRUCTIONS = `You read ONE email a freight forwarder received from a shipping line, terminal, port or customs agent, in English or Arabic. Say whether it reports the status of a shipment (is_status), and list each status fact it states. kind is one of: ${READABLE_KINDS.join(', ')}. date is the date the fact happened (YYYY-MM-DD) as written in the mail, or null if none is stated. container_no, bl_no and booking_no are copied exactly as written in the mail, or null: never guess or make one up. cause is the stated reason for a delay or hold, or null. location is the port or place where the fact happened, copied as the mail names it, or null. A discharge, loading or departure at a TRANSSHIPMENT port (the cargo changes vessel there; the mail says transshipment, connecting vessel, feeder or hub) is transshipment_discharged, transshipment_loaded or hub_departed: it is NOT discharged, arrived or departed, which are only for the origin and the final port. List only facts that HAVE happened and that the mail STATES in words: never infer a later step from an earlier one (a box on the quay or a vessel docked does not mean discharged). An expected or estimated time (ETA, ETD, schedule, forecast, "will arrive"), a question, a price quote, an invoice or a newsletter is not a status fact: is_status false and no events. Answer with JSON only.`;

export type StatusRead =
  | { via: 'rules' | 'model'; events: PortEventInput[]; noReference?: false }
  | { via: 'none'; events: []; noReference: boolean; why: string };

const sameNo = (s: string) => s.toUpperCase().replace(/[\s-]/g, '');

export function validateModelAnswer(answer: unknown, mail: { subject: string; body: string; date: Date | null }, now: Date): { isStatus: boolean; events: PortEventInput[]; unreferenced: number } {
  const a = answer as { is_status?: unknown; events?: unknown } | null;
  if (!a || typeof a !== 'object' || typeof a.is_status !== 'boolean') return { isStatus: false, events: [], unreferenced: 0 };
  const text = sameNo(`${mail.subject} ${mail.body}`);
  const grounded = (v: unknown): string | null => (typeof v === 'string' && v.trim().length >= 5 && text.includes(sameNo(v)) ? v.trim().toUpperCase() : null);
  const out = new Map<string, PortEventInput>();
  let unreferenced = 0;
  for (const e of Array.isArray(a.events) ? (a.events as Array<Record<string, unknown>>) : []) {
    if (!(READABLE_KINDS as readonly string[]).includes(String(e.kind))) continue;
    const at = typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? findDate(e.date, now.getUTCFullYear()) : null;
    const when = at ?? mail.date;
    if (!when || when.getTime() > now.getTime() + 7 * 864e5) continue;
    const container = grounded(e.container_no), bl = grounded(e.bl_no), booking = grounded(e.booking_no);
    if (!container && !bl && !booking) { unreferenced++; continue; }
    const cause = typeof e.cause === 'string' && e.cause.trim() ? e.cause.trim().slice(0, 300) : null;
    // a place the model names must be in the mail's own words (like the numbers): a place it made up is dropped
    const place = typeof e.location === 'string' && e.location.trim().length >= 2 && `${mail.subject} ${mail.body}`.toLowerCase().includes(e.location.trim().toLowerCase()) ? e.location.trim().slice(0, 120) : null;
    out.set(`${e.kind}|${container ?? ''}|${bl ?? ''}|${booking ?? ''}|${place ?? ''}`, { kind: e.kind as MilestoneKind, occurredAt: when, containerNo: container, blNo: bl, bookingNo: booking, cause, ...(place ? { location: place } : {}) });
  }
  return { isStatus: a.is_status, events: [...out.values()], unreferenced };
}

const STATUS_WORDS = /\b(discharg\w*|arriv\w*|sail\w*|depart\w*|gate[- ]?(?:in|out)|releas\w*|cleared|customs|hold|inspect\w*|deliver\w*|berth\w*|docked|on board|left port|signed for|unload\w*|vessel)\b|تم|أبحرت|وصلت|الإفراج|حجز|فحص|التسليم|رست|خرجت|استلم|الجمارك|السفينة/i;
const REFERENCE_HINT = /\b[A-Z]{3}[UJZ][\s-]?\d{6}[\s-]?\d\b|\b(?:booking|b\/l|bill of lading|hbl|mbl)\b|الحجز|البوليصة/i;
/** Worth a model call? Only a mail that mentions a status word or something that looks like a reference (saves cents on newsletters and invoices). */
export const worthAsking = (m: { subject: string; body: string }) => STATUS_WORDS.test(`${m.subject}\n${m.body}`) || REFERENCE_HINT.test(`${m.subject}\n${m.body}`);
const NO_REF = 'it states a status but gives no container, B/L or booking number we can tie to a shipment';

export async function readStatusMail(reader: StatusReader | null, mail: { subject: string; body: string; date: Date | null }, now: Date = new Date()): Promise<StatusRead> {
  const r = await read(reader, mail, now);
  if (!r.events.length) return r;
  // Sanity before anything is offered to a person (ISO 6346 check digit, no future actuals, no date a year off). If nothing survives, a person sees the mail.
  const ok = r.events.filter((e) => !checkEvent(e, now));
  if (ok.length) return { via: r.via as 'rules' | 'model', events: ok };
  return { via: 'none', events: [], noReference: true, why: `every fact it states failed a sanity check (${checkEvent(r.events[0]!, now)})` };
}

async function read(reader: StatusReader | null, mail: { subject: string; body: string; date: Date | null }, now: Date): Promise<StatusRead> {
  const rules = parseStatusMail(mail);
  if (rules.length) return { via: 'rules', events: rules };
  // A status phrase with no reference is a status we cannot tie to a shipment: a person must see it (never dropped), with or without a model.
  const phrase = hasStatusPhrase(mail);
  if (reader && worthAsking(mail)) {
    const answer = await reader.readJson({ name: 'status_mail', instructions: STATUS_INSTRUCTIONS, schema: STATUS_SCHEMA, text: `Subject: ${mail.subject}\n\n${mail.body.slice(0, 6000)}`, maxTokens: 800 });
    const v = validateModelAnswer(answer, mail, now);
    if (v.events.length) return { via: 'model', events: v.events };
    if (v.isStatus || v.unreferenced) return { via: 'none', events: [], noReference: true, why: NO_REF };
  }
  if (phrase) return { via: 'none', events: [], noReference: true, why: NO_REF };
  return { via: 'none', events: [], noReference: false, why: 'nothing in the mail reads like a status we can use' };
}
