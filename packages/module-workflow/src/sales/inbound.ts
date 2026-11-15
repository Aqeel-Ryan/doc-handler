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
  via: 'thread' | 'reference' | 'identifier';
  /** What matched: the job reference, or the container / booking / B/L number. */
  matched: string;
  /** The sender is the customer on the job (the same address, or a colleague at the same company). */
  sameParty: boolean;
}

const STRENGTH = { thread: 0, reference: 1, identifier: 2 } as const;

/** The jobs this mail belongs to, strongest link first. Several different jobs is possible (and is handled as "needs a person"). */
export async function findJobLinks(tx: Tx, from: string | null, chain: string[], ids: MailIds): Promise<JobLink[]> {
  const hits = new Map<string, { via: JobLink['via']; matched: string }>();
  const add = (jobId: string, via: JobLink['via'], matched: string) => {
    const had = hits.get(jobId);
    if (!had || STRENGTH[via] < STRENGTH[had.via]) hits.set(jobId, { via, matched });
  };
  if (chain.length) for (const r of (await tx.query(`SELECT DISTINCT job_id FROM job_mail WHERE message_id_hash = ANY($1)`, [chain])).rows) add(r.job_id, 'thread', 'the conversation');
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
  if (!hits.size) return [];
  const jobs = (await tx.query(`SELECT * FROM job WHERE id = ANY($1)`, [[...hits.keys()]])).rows.map((r) => jobRow(r as JobRow));
  return jobs
    .map((job) => ({ job, ...hits.get(job.id)!, sameParty: sameParty(from, job.customer_email) }) as JobLink)
    .sort((a, b) => STRENGTH[a.via] - STRENGTH[b.via] || +b.job.created_at - +a.job.created_at);
}

export type InboundKind = 'amendment' | 'cancellation' | 'status_question' | 'document_submission' | 'other';

const CANCEL = /\b(cancel(?:led|ling|lation)?|call(?:ing)? (?:it )?off|no longer (?:need|require|want|going)|withdraw(?:n|ing)?|not (?:going ahead|proceeding)|drop (?:the|this) (?:shipment|booking|enquiry|inquiry))\b/i;
const CHANGE = /\b(chang(?:e|ed|ing)|amend(?:ed|ment|ing)?|revis(?:e|ed|ion)|correct(?:ion|ed|ing)?|instead of|rather than|increas(?:e|ed|ing)|reduc(?:e|ed|ing)|additional|an extra|postpone[sd]?|delay(?:ed)?|bring (?:it )?forward|push(?:ed)? back|will now|has changed|have changed|different (?:port|date|weight|size|container|destination|cargo)|update(?:d)? (?:the )?(?:details|weight|volume|date|port|destination|quantity|cargo))\b/i;
const STATUS = /\b(status|any update|update on|an update|where is|where's|where are|when (?:will|does|do|is|are)|eta|etd|track(?:ing)?|has (?:it|the \w+) (?:sailed|shipped|left|arrived|been)|any news|progress|how(?:'s| is) (?:it|the) (?:going|shipment)|what(?:'s| is) happening)\b/i;
const DOC_FILE = /\.(pdf|png|jpe?g|tiff?|xlsx?|docx?|csv)$/i;
const NOT_A_DOCUMENT = /^(image\d*|logo|signature|outlook-|~wrd)/i;

/** The documents attached, by name (signature images and logos do not count). */
export const documentNames = (names: string[] | undefined) => (names ?? []).filter((n) => DOC_FILE.test(n) && !NOT_A_DOCUMENT.test(n));

/** The rules. A cancellation or a change outranks a question asked in the same mail, because it changes what we must do. */
export function classifyByRules(m: Pick<MailText, 'subject' | 'body' | 'attachmentNames'>): { kind: InboundKind; reason: string } {
  const text = `${m.subject}\n${m.body.slice(0, 4000)}`;
  const docs = documentNames(m.attachmentNames);
  if (CANCEL.test(text)) return { kind: 'cancellation', reason: 'asks to cancel' };
  if (docs.length && !CHANGE.test(m.body.slice(0, 1500))) return { kind: 'document_submission', reason: `${docs.length} document${docs.length === 1 ? '' : 's'} attached` };
  if (CHANGE.test(text)) return { kind: 'amendment', reason: 'asks for a change' };
  if (STATUS.test(text) || /\?\s*$/m.test(m.body.slice(0, 600))) return { kind: 'status_question', reason: 'asks where things stand' };
  return { kind: 'other', reason: 'no clear request' };
}

const KindZ = z.object({ kind: z.enum(['amendment', 'cancellation', 'status_question', 'document_submission', 'other']), reason: z.string().max(200) }).strict();
const KIND_SCHEMA = {
  type: 'object',
  properties: { kind: { type: 'string', enum: ['amendment', 'cancellation', 'status_question', 'document_submission', 'other'] }, reason: { type: 'string' } },
  required: ['kind', 'reason'], additionalProperties: false,
};
const KIND_INSTRUCTIONS = `You read an email from a customer about a shipment a freight forwarder already has. Say what the customer is doing:
amendment (changes a detail: route, date, weight, cargo, containers), cancellation (wants to cancel), status_question (asks where the shipment is or what happens next),
document_submission (sends documents such as a bill of lading, invoice or packing list), or other. If it changes something AND asks a question, choose amendment. Choose other when unsure.`;

/** The model reads it when one is set up; its answer must fit the schema or the rules decide. */
export async function classifyInbound(m: MailText, reader: JsonReader | null): Promise<{ kind: InboundKind; reason: string; by: string }> {
  const rules = classifyByRules(m);
  if (!reader) return { ...rules, by: 'rules' };
  const raw = await reader.readJson({
    name: 'inbound_kind', instructions: KIND_INSTRUCTIONS, schema: KIND_SCHEMA,
    text: `Subject: ${m.subject}\nAttachments: ${(m.attachmentNames ?? []).join(', ') || 'none'}\n\n${m.body.slice(0, 4000)}`,
  }).catch(() => null);
  const parsed = KindZ.safeParse(raw);
  // Documents attached are a fact, not an opinion: the model cannot turn a mail with no documents into a document submission.
  if (parsed.success && !(parsed.data.kind === 'document_submission' && !documentNames(m.attachmentNames).length)) return { ...parsed.data, by: reader.id };
  return { ...rules, by: 'rules' };
}
