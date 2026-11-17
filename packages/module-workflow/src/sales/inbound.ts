import { z } from 'zod';
import type { Tx } from '@marsa/db';
import { jobRow, type JobRow } from '../jobs.ts';
import { externalIds, sameParty, type MailIds } from './identifiers.ts';
import type { JsonReader, MailText } from './ports.ts';

/**
 * What an inbound mail is, and which job it belongs to. Two questions, in this order:
 *   1. Does it belong to a job we already have? By the conversation (a mail we already linked), by our job reference, or by a
 *      container / booking / B/L number the customer quotes. A mail that belongs to a job never makes a second job.
 *   2. If so, what is it: an amendment, a status question, a document submission, a cancellation, or something else?
 * Nothing here writes; inbox.ts acts on the answer.
 */

export interface JobLink {
  job: JobRow;
  via: 'thread' | 'reference' | 'identifier' | 'person';
  /** For an identifier link: which number matched. A booking or B/L number has no check digit, so a typo can match another job's. */
  idKind?: 'container' | 'booking' | 'bl';
  /** What matched: the job reference, or the container / booking / B/L number. */
  matched: string;
  /** The sender is the customer on the job (the same address, or a colleague at the same company). */
  sameParty: boolean;
}

const STRENGTH = { thread: 0, reference: 1, identifier: 2, person: 3 } as const;

/** The jobs this mail belongs to, strongest link first. Several different jobs is possible (and is handled as "needs a person"). */
/** Jobs named by our reference or by a number the customer quotes that we hold (not the conversation). */
async function explicitHits(tx: Tx, ids: MailIds): Promise<Map<string, { via: 'reference' | 'identifier'; matched: string }>> {
  const hits = new Map<string, { via: 'reference' | 'identifier'; matched: string }>();
  const add = (jobId: string, via: 'reference' | 'identifier', matched: string) => { if (!hits.has(jobId) || via === 'reference') hits.set(jobId, { via, matched }); };
  if (ids.jobRefs.length) for (const r of (await tx.query(`SELECT id, reference FROM job WHERE upper(reference) = ANY($1)`, [ids.jobRefs])).rows) add(r.id, 'reference', r.reference);
  const ext = externalIds(ids);
  if (ext.length) {
    // The customer's own numbers kept on the job from their enquiry, then the shipment file (booking, B/L, containers read from documents).
    for (const r of (await tx.query(`SELECT id, details -> 'ids' AS ids FROM job WHERE (details -> 'ids') ?| $1::text[]`, [ext])).rows) {
      add(r.id, 'identifier', (r.ids as string[]).find((x) => ext.includes(x)) ?? ext[0]!);
    }
    for (const r of (await tx.query(
      `SELECT j.id, coalesce(upper(s.booking_no), upper(s.bl_no)) AS matched FROM job j JOIN shipment s ON s.id = j.shipment_id
       WHERE upper(s.booking_no) = ANY($1) OR upper(s.bl_no) = ANY($1)`, [ext])).rows) add(r.id, 'identifier', r.matched);
    for (const r of (await tx.query(
      `SELECT DISTINCT j.id, upper(regexp_replace(f.value_raw, '\\s', '', 'g')) AS matched
       FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id JOIN job j ON j.shipment_id = d.shipment_id
       WHERE f.superseded_at IS NULL AND f.value_raw IS NOT NULL AND upper(regexp_replace(f.value_raw, '\\s', '', 'g')) = ANY($1)
         AND (f.path IN ('refs.booking_no', 'refs.bl_no', 'refs.house_bl_no', 'refs.master_bl_no') OR f.path LIKE 'cargo.containers[%].number')`, [ext])).rows) add(r.id, 'identifier', r.matched);
  }
  return hits;
}

/**
 * The jobs this mail belongs to, strongest link first. Several different jobs is possible (and is handled as "needs a person").
 * `chain` is the mail's ancestry, nearest parent first: the conversation belongs to the job of the NEAREST mail we linked, so when a customer starts
 * a new shipment on an old thread the new job takes the thread over. What the customer WRITES overrides the thread: a job reference or a held
 * number in the new text (`strongIds`, which excludes the subject, because a reply's subject carries the first mail's tag) says which job this is
 * about, even on a thread that has moved to another job.
 */
export async function findJobLinks(tx: Tx, from: string | null, chain: string[], ids: MailIds, strongIds: MailIds = ids): Promise<JobLink[]> {
  const hits = new Map<string, { via: JobLink['via']; matched: string }>();
  const thread = chain.length ? (await tx.query(`SELECT job_id FROM job_mail WHERE message_id_hash = ANY($1) ORDER BY array_position($1::text[], message_id_hash::text) LIMIT 1`, [chain])).rows[0] : undefined;
  const explicit = await explicitHits(tx, ids);
  const strong = strongIds === ids ? explicit : await explicitHits(tx, strongIds);
  if (strong.size) {
    // The text names a job: that wins over the conversation.
    for (const [id, h] of strong) hits.set(id, h);
  } else if (thread) {
    hits.set(thread.job_id, { via: 'thread', matched: 'the conversation' });
    // A reference only in the subject is inherited from the first mail of the thread: it does not override the thread. It still counts for the same job.
  } else {
    for (const [id, h] of explicit) hits.set(id, h);
  }
  if (!hits.size) return [];
  const jobs = (await tx.query(`SELECT * FROM job WHERE id = ANY($1)`, [[...hits.keys()]])).rows.map((r) => jobRow(r as JobRow));
  return jobs
    .map((job) => {
      const h = hits.get(job.id)!;
      // A number given after "booking" or "B/L" is that, even if it is also shaped like a container number: those have no check digit.
      const idKind = h.via === 'identifier' ? (ids.bookings.includes(h.matched) ? 'booking' : ids.bls.includes(h.matched) ? 'bl' : ids.containers.includes(h.matched) ? 'container' : undefined) : undefined;
      return { job, ...h, idKind, sameParty: sameParty(from, job.customer_email) } as JobLink;
    })
    .sort((a, b) => STRENGTH[a.via] - STRENGTH[b.via] || +b.job.created_at - +a.job.created_at);
}

export type InboundKind = 'amendment' | 'cancellation' | 'status_question' | 'document_submission' | 'other';

const CANCEL = /\b(cancel(?:led|ling|lation)?|call(?:ing)? (?:it )?off|no longer (?:need|require|want|going)|withdraw(?:n|ing)?|not (?:going ahead|proceeding)|drop (?:the|this) (?:shipment|booking|enquiry|inquiry)|pulled out|(?:will|won'?t|would) not (?:be )?ship(?:ping)?|won'?t be shipping|scrap(?:ped)?|abandon(?:ed)?)\b|إلغاء|الغاء|نلغي|ألغي|نلغى/i;
const CHANGE = /\b(chang(?:e|ed|ing)|amend(?:ed|ment|ing)?|revis(?:e|ed|ion)|correct(?:ion|ed|ing)?|instead of|rather than|increas(?:e|ed|ing)|reduc(?:e|ed|ing)|additional|an extra|postpone[sd]?|(?:please|pls|kindly|to|can you|could you|need to|want to) delay|delay (?:the|our|this) (?:shipment|booking|cargo|sailing|pickup|pick-up)|bring (?:it )?forward|push(?:ed)? back|will now|has changed|have changed|different (?:port|date|weight|size|container|destination|cargo)|update(?:d)? (?:the )?(?:details|weight|volume|date|port|destination|quantity|cargo)|(?:is|are) now|must be changed|needs? to be (?:changed|corrected|updated)|wrong|incorrect|mistake|typo|should (?:be|read|say)|add(?:ing)? (?:\d+|a|an|another|more|one|two) |\d+ more (?:pallets?|cartons?|packages?|pieces|containers?|boxes|cbm|kgs?)|hold (?:the |our |this )?(?:cargo|shipment|booking|container)|need(?:ed)? (?:it |them |this )?(?:earlier|sooner|later|urgently|by air)|switch to|air ?freight (?:part|it|instead))\b|تغيير|تعديل|نود تحديث/i;
const STATUS = /\b(status|any update|update on|an update|where is|where's|where are|when (?:will|does|do|is|are)|eta|etd|track(?:ing)?|has (?:it|the \w+) (?:sailed|shipped|left|arrived|been)|any news|progress|how(?:'s| is) (?:it|the) (?:going|shipment)|what(?:'s| is) happening|cut-?off)\b|أين|متى|وضع الشحنة|حالة الشحنة/i;
const DOC_FILE = /\.(pdf|png|jpe?g|tiff?|xlsx?|docx?|csv)$/i;
const NOT_A_DOCUMENT = /^(image\d*|logo|signature|outlook-|~wrd)/i;

/** The documents attached, by name (signature images and logos do not count). */
export const documentNames = (names: string[] | undefined) => (names ?? []).filter((n) => DOC_FILE.test(n) && !NOT_A_DOCUMENT.test(n));

export interface Intents { kind: InboundKind; kinds: InboundKind[]; reason: string }
const PRIORITY: InboundKind[] = ['cancellation', 'amendment', 'document_submission', 'status_question', 'other'];
const ordered = (k: InboundKind[]): InboundKind[] => PRIORITY.filter((p) => k.includes(p));

/**
 * The rules. A mail can do SEVERAL things ("change the weight to 4,000 kg, and can we still make Thursday?"), so every intent that is present is
 * returned, and each is acted on. `kind` is the one that matters most: a cancellation, then a change, then documents, then a question.
 */
export function classifyByRules(m: Pick<MailText, 'subject' | 'body' | 'attachmentNames'>): Intents {
  const text = `${m.subject}\n${m.body.slice(0, 4000)}`;
  const docs = documentNames(m.attachmentNames);
  const found: InboundKind[] = [];
  if (CANCEL.test(text)) found.push('cancellation');
  if (CHANGE.test(text)) found.push('amendment');
  if (docs.length) found.push('document_submission');
  if (STATUS.test(text) || /\?/.test(m.body.slice(0, 1500))) found.push('status_question');
  const kinds = found.length ? ordered(found) : (['other'] as InboundKind[]);
  const reason = kinds.map((k) => ({ cancellation: 'asks to cancel', amendment: 'asks for a change', document_submission: `${docs.length} document${docs.length === 1 ? '' : 's'} attached`, status_question: 'asks where things stand', other: 'no clear request' })[k]).join('; ');
  return { kind: kinds[0]!, kinds, reason };
}

const KindZ = z.object({ intents: z.array(z.enum(['amendment', 'cancellation', 'status_question', 'document_submission', 'other'])).min(1).max(5), reason: z.string() }).strict(); // the model explains itself at length: kept, cut to fit, never a reason to discard a valid answer
const KIND_SCHEMA = {
  type: 'object',
  properties: { intents: { type: 'array', items: { type: 'string', enum: ['amendment', 'cancellation', 'status_question', 'document_submission', 'other'] } }, reason: { type: 'string' } },
  required: ['intents', 'reason'], additionalProperties: false,
};
const KIND_INSTRUCTIONS = `You read an email from a customer about a shipment a freight forwarder already has. List EVERYTHING the customer is doing; a mail often does more than one thing:
amendment (changes a detail: route, date, weight, cargo, containers), cancellation (wants to cancel), status_question (asks where the shipment is, whether a date can still be met, or what happens next),
document_submission (sends documents such as a bill of lading, invoice or packing list), other (none of these). Ignore quoted earlier messages and signatures. The email may be in any language, including Arabic.
Use other only when none of the others applies.`;

/** The model reads it when one is set up; its answer must fit the schema or the rules decide. */
export async function classifyInbound(m: MailText, reader: JsonReader | null): Promise<Intents & { by: string }> {
  const rules = classifyByRules(m);
  if (!reader) return { ...rules, by: 'rules' };
  const raw = await reader.readJson({
    name: 'inbound_kind', instructions: KIND_INSTRUCTIONS, schema: KIND_SCHEMA,
    text: `Subject: ${m.subject}\nAttachments: ${(m.attachmentNames ?? []).join(', ') || 'none'}\n\n${m.body.slice(0, 4000)}`,
  }).catch(() => null);
  const parsed = KindZ.safeParse(raw);
  if (parsed.success) {
    // Documents attached are a fact, not an opinion: the model can neither invent a document submission nor miss one.
    let kinds = [...new Set(parsed.data.intents)].filter((k) => !(k === 'document_submission' && !documentNames(m.attachmentNames).length));
    if (documentNames(m.attachmentNames).length && !kinds.includes('document_submission')) kinds.push('document_submission');
    if (kinds.length > 1) kinds = kinds.filter((k) => k !== 'other');
    kinds = kinds.length ? ordered(kinds) : ['other'];
    return { kind: kinds[0]!, kinds, reason: parsed.data.reason.slice(0, 200), by: reader.id };
  }
  return { ...rules, by: 'rules' };
}
