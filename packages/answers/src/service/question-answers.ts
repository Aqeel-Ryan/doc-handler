import type { Tx } from '@spot/db';
import { addTimeline, audit, AUTOMATION, recordReviewRow, rememberConfirmation } from '@spot/kernel';
import { squash } from '@spot/intake';
import { upsertQuestionsDraft } from '@spot/intake/service';
import { hashMessageId, stripQuoted } from '@spot/mail';

/**
 * THE CUSTOMER'S OWN ANSWER COUNTS AS THE CONFIRMATION (decision 44b). MARSA drafted a question to the customer ("Doha port could be more than one place. Which one?", with the choices it offered). When the customer
 * answers in their own mail, that answer confirms the place, exactly like a person's pick, under these limits:
 *   - only for the question that was asked (a question of the RFQ's open questions, about the origin or the destination, with its own choices) and only for a side of the lane that is still not confirmed;
 *   - only when ONE of the choices MARSA offered is named in the customer's new text (quoted history is cut) and the sentence that names it is kept as the evidence (300 characters at most);
 *   - an unclear answer goes to the person, who sees it as today: no choice named, two named, a negation or a question in the answering sentence, or the customer's free words naming another place.
 * THE QUESTION MUST HAVE BEEN ASKED: only a `customer_questions` message with status 'sent' and sent_at BEFORE the answering mail counts, and the question's own words must be in what was sent (a draft never counts, a question
 * that was only stored never counts). When the mail carries In-Reply-To or References it must be a reply in that thread (one of them is the Message-ID of the sent question); a mail with no thread information at all is
 * accepted on the sent-before rule alone (the provider gave nothing more to check: docs/records/REVIEW-LATER.md).
 * It reads what the product already reads: the question's own choices and the answers reader's rules (`extractValues`); NO new model call, NO new prompt. Mail from an unverified sender, or from anyone but the RFQ's customer, never reaches here (the hook checks first).
 * Never: a price, a number, anything on an image, a sanctions decision, a Send. It only fills in a place that was waiting for an answer, and nothing is sent: the person still presses "Looks right" and Send.
 */
export const ANSWER_SENTENCE_MAX = 300;
const NEGATION = /(?:^|[^\p{L}])(?:not|no|never|instead of|rather than|except|neither|nor|لا|ليس|وليس|بدل|بدلا)(?![\p{L}])|n['’]t\b/iu;

interface Question { field: string; text: string; options?: string[] }
interface Option { label: string; code: string; name: string }
const optionOf = (label: string): Option | null => {
  const m = /^(.*?)\s*\(([A-Z]{2}[A-Z2-9]{3})\)\s*$/.exec(label);
  return m ? { label, code: m[2]!, name: m[1]!.trim() } : null;
};

/** The sentences of a text, in order. */
export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?؟])\s+|\n+/u).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

export type AnswerReading = { kind: 'answered'; option: Option; sentence: string } | { kind: 'unclear'; why: 'none' | 'several' | 'negated' | 'question' };

/**
 * Reads the customer's new text against the choices of ONE question. Pure. Exactly one choice must be named (its place name or its UN/LOCODE, whole words); the sentence naming it must not be negated or a question.
 */
export function readAnswerToQuestion(newText: string, q: Question): AnswerReading {
  const options = (q.options ?? []).map(optionOf).filter((o): o is Option => !!o);
  if (options.length < 2) return { kind: 'unclear', why: 'none' };
  const named = options.filter((o) => ` ${squash(newText)} `.includes(` ${squash(o.name)} `) || ` ${squash(newText)} `.includes(` ${squash(o.code)} `));
  if (named.length === 0) return { kind: 'unclear', why: 'none' };
  if (named.length > 1) return { kind: 'unclear', why: 'several' };
  const option = named[0]!;
  const sentence = sentencesOf(newText).find((s) => ` ${squash(s)} `.includes(` ${squash(option.name)} `) || ` ${squash(s)} `.includes(` ${squash(option.code)} `));
  if (!sentence) return { kind: 'unclear', why: 'none' };
  if (NEGATION.test(sentence)) return { kind: 'unclear', why: 'negated' };
  if (/[?؟]/.test(sentence)) return { kind: 'unclear', why: 'question' };
  return { kind: 'answered', option, sentence: sentence.length > ANSWER_SENTENCE_MAX ? sentence.slice(0, ANSWER_SENTENCE_MAX - 1) + '…' : sentence };
}

export interface QuestionAnswersResult { confirmed: Array<{ field: string; code: string; sentence: string }>; unclear: string[] }

/**
 * The hook's step for a verified mail from the RFQ's customer, before any quotation went out: confirms every question the mail answers clearly. Writes inside the caller's transaction. The questions answered are removed from the
 * RFQ's open questions (they are never asked again) and the open questions draft is written again without them.
 */
export async function confirmFromCustomerAnswer(tx: Tx, rfq: { id: string; reference: string; assignee_id: string | null }, mail: { text: string; receivedAt?: Date; inReplyTo?: string[] | string | null; references?: string[] }): Promise<QuestionAnswersResult> {
  const out: QuestionAnswersResult = { confirmed: [], unclear: [] };
  const row = (await tx.query(`SELECT r.open_questions, r.status, l.id AS lane_id, l.origin_locode, l.dest_locode FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = 1 WHERE r.id = $1 FOR UPDATE OF r`, [rfq.id])).rows[0];
  if (!row || row.status !== 'open') return out;
  const questions = (row.open_questions ?? []) as Question[];
  // the question must really have gone to the customer, before this mail, and this mail must answer THAT message when it says what it replies to
  const sent = (await tx.query(`SELECT body, rfc_message_id_hash FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_questions' AND status = 'sent' AND sent_at IS NOT NULL AND sent_at < $2`, [rfq.id, mail.receivedAt ?? new Date()])).rows as Array<{ body: string; rfc_message_id_hash: string | null }>;
  if (!sent.length) return out;
  const said = [...(Array.isArray(mail.inReplyTo) ? mail.inReplyTo : mail.inReplyTo ? [mail.inReplyTo] : []), ...(mail.references ?? [])].map((x) => x.trim()).filter(Boolean);
  const hashes = new Set(said.flatMap((x) => [hashMessageId(x), hashMessageId(`<${x.replace(/^<|>$/g, '')}>`)]));
  const inThread = said.length === 0 ? sent : sent.filter((m) => !!m.rfc_message_id_hash && hashes.has(m.rfc_message_id_hash.trim()));
  if (!inThread.length) return out;
  const newText = stripQuoted(mail.text).slice(0, 4000);
  const keep: Question[] = [];
  for (const q of questions) {
    const side = q.field === 'origin' ? 'origin' : q.field === 'destination' ? 'dest' : null;
    if (!side || (side === 'origin' ? row.origin_locode : row.dest_locode)) { keep.push(q); continue; }   // only a place still waiting for an answer
    if (!inThread.some((m) => m.body.includes(q.text))) { keep.push(q); continue; }   // asked in a message that was sent, and this mail answers that message
    const read = readAnswerToQuestion(newText, q);
    if (read.kind !== 'answered') { out.unclear.push(q.field); keep.push(q); continue; }
    const known = (await tx.query(`SELECT name FROM ref_unlocode WHERE code = $1`, [read.option.code])).rows[0];
    if (!known) { out.unclear.push(q.field); keep.push(q); continue; }   // a choice that is not in the table is never taken
    await tx.query(`UPDATE rfq_lane SET ${side}_locode = $2, ${side}_text = $3 WHERE id = $1 AND ${side}_locode IS NULL`, [row.lane_id, read.option.code, read.option.name]);
    const asked = `${q.field}: ${q.text}`;
    await rememberConfirmation(tx, { rfqId: rfq.id, field: 'place', targetKey: q.field, text: asked, answer: { locode: read.option.code, name: read.option.name, question: q }, basis: 'customer_answer', actor: AUTOMATION, evidence: read.sentence, sourceRef: `question:${q.field}` });
    await addTimeline(tx, { rfqId: rfq.id, actor: AUTOMATION, kind: 'answer.customer_confirmed', data: { field: q.field, locode: read.option.code } });
    await audit(tx, { actor: AUTOMATION, action: 'answer.customer_confirmed', entity: 'rfq', entityId: rfq.id, data: { field: q.field, locode: read.option.code } });
    if (rfq.assignee_id) await recordReviewRow(tx, { kind: 'place', actor: `user:${rfq.assignee_id}`, field: q.field, rfqId: rfq.id, systemAnswer: null, personAnswer: read.option.code, basis: 'customer_answer', evidence: read.sentence, sourceRef: `question:${q.field}` });
    out.confirmed.push({ field: q.field, code: read.option.code, sentence: read.sentence });
  }
  if (out.confirmed.length) {
    await tx.query(`UPDATE rfq SET open_questions = $2::jsonb, updated_at = now() WHERE id = $1`, [rfq.id, JSON.stringify(keep)]);
    await upsertQuestionsDraft(tx, rfq.id, AUTOMATION);
  }
  return out;
}
