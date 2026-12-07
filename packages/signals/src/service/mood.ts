import type { Tx } from '@spot/db';
import { assertNoPlaceholder } from '@spot/kernel';
import type { MoodKind, MoodRead } from '../read/index.ts';

/**
 * Where mood labels live: `rfq_signal` (migration 0040). One row per kind per source mail; a mail read as calm leaves one 'calm' row (no sentence) so an older label stops showing.
 * Only the short sentence that supports a label is kept (at most 300 characters, enforced by the database too). The mail is never stored, and neither are its sender or subject:
 * `mailRef` is the rfq_mail_ref id or a hash of the provider's id.
 *
 * VISIBILITY: a row belongs to its RFQ and its company (row-level security, FORCE). The company is enforced here by the database; WHICH PEOPLE may see an RFQ is not: the caller
 * (the API) must check that the signed-in user may see the RFQ before it calls moodForRfq, exactly as for every other RFQ read. Labels are shown to that person only: never to the
 * customer, never in a report, never in a draft.
 */
export interface SaveMoodInput { rfqId: string; mailRef: string; read: MoodRead }

const MAIL_REF = /^[A-Za-z0-9_:.-]{1,128}$/;

/** Saves what one mail was read as. Returns the number of rows added (0 when this mail was already saved). A repeat for the same mail changes nothing. */
export async function saveMood(tx: Tx, input: SaveMoodInput): Promise<number> {
  if (!input.rfqId?.trim()) throw new Error('saveMood needs the RFQ the mail is linked to.');
  if (!MAIL_REF.test(input.mailRef)) throw new Error('saveMood: mailRef must be an id or a hash (letters, digits, _ : . -), never an address or a subject.');
  const rows: Array<{ kind: MoodKind | 'calm'; sentence: string; count: number | null }> = input.read.labels.length
    ? input.read.labels.map((l) => ({ kind: l.kind, sentence: l.sentence, count: l.kind === 'reminder' ? l.reminderCount ?? null : null }))
    : [{ kind: 'calm', sentence: '', count: null }];
  assertNoPlaceholder('a mood sentence', rows.map((r) => r.sentence));   // name shield (decision 28): the model's sentence, restored by the gateway
  let added = 0;
  for (const r of rows) {
    added += (await tx.query(
      `INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref, reminder_count) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, rfq_id, mail_ref, kind) DO NOTHING`, [input.rfqId, r.kind, r.sentence, input.mailRef, r.count])).rowCount ?? 0;
  }
  return added;
}

/** What the panel shows: the label AND the sentence that caused it. A label is never shown without its sentence (the type has no way to). */
export interface MoodLabelView {
  kind: MoodKind;
  /** The label in words, for the chip. */
  label: string;
  /** The customer's own sentence, copied from their mail. Always present, never empty. */
  sentence: string;
  reminderCount: number | null;
  mailRef: string;
  readAt: string;
}

const ORDINAL: Record<number, string> = { 1: 'Reminder', 2: 'Second reminder', 3: 'Third reminder' };
export const labelWords = (kind: MoodKind, reminderCount: number | null): string =>
  kind === 'urgent' ? 'Urgent' : kind === 'unhappy' ? 'Unhappy' : reminderCount ? ORDINAL[reminderCount] ?? `Reminder ${reminderCount}` : 'Reminder';

/**
 * The labels to show for an RFQ: the latest of each kind, except that a label is hidden when a NEWER mail was read as calm (the customer's tone changed). A mail that was read
 * and has other labels does not hide the rest. A mail whose reading failed saved nothing, so it neither adds nor hides. The caller has checked the RFQ is visible to the user.
 */
export async function moodForRfq(tx: Tx, rfqId: string): Promise<MoodLabelView[]> {
  const rows = (await tx.query(
    `SELECT DISTINCT ON (kind) kind, sentence, reminder_count, mail_ref, created_at, seq FROM rfq_signal WHERE rfq_id = $1 ORDER BY kind, seq DESC`, [rfqId])).rows as
    Array<{ kind: MoodKind | 'calm'; sentence: string; reminder_count: number | null; mail_ref: string; created_at: Date; seq: string }>;
  const calmSeq = Number(rows.find((r) => r.kind === 'calm')?.seq ?? 0);
  return rows
    .filter((r): r is typeof r & { kind: MoodKind } => r.kind !== 'calm' && r.sentence.length > 0 && Number(r.seq) > calmSeq)
    .map((r) => ({ kind: r.kind, label: labelWords(r.kind, r.reminder_count), sentence: r.sentence, reminderCount: r.reminder_count, mailRef: r.mail_ref, readAt: r.created_at.toISOString() }))
    .sort((a, b) => ['urgent', 'unhappy', 'reminder'].indexOf(a.kind) - ['urgent', 'unhappy', 'reminder'].indexOf(b.kind));
}
