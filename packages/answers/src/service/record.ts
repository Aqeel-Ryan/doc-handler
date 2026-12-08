import type { Tx } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import { addTimeline, AUTOMATION, audit, choiceValue, assertNoPlaceholderIn } from '@spot/kernel';
import { hashMessageId } from '@spot/mail';
import { readCustomerAnswer, type AnswerRead } from '../read/reader.ts';
import type { Intent } from '../read/rules.ts';
import { buildChanges, loadCurrent } from './current.ts';
import { confirmFromCustomerAnswer } from './question-answers.ts';
import type { OutcomePorts } from './ports.ts';

export interface HookRfq { id: string; reference: string; assignee_id: string | null }
export interface HookMail { mailboxId?: string; providerId?: string; from: { address: string }; subject: string; text: string; receivedAt: Date; senderCheck: { verified: boolean }; inReplyTo?: string[]; references?: string[] }
export interface RecordDeps { reader: JsonReader | null; ports: OutcomePorts; now?: Date }

/** What an answer was read as, in words for the alert and the timeline. Never the customer's words. */
export const INTENT_WORDS: Record<Intent, string> = {
  accept: 'said yes', reject: 'turned the quotation down', question: 'asked a question', conditional: 'said yes with a condition', counter: 'wants a lower price or made an offer',
  change: 'asks for a change', cancel: 'asked to cancel', other: 'wrote something Spot could not read as an answer',
};

/** True when the address is the RFQ's customer: the customer email of the RFQ, a contact of its customer, or the requester when replies go to them. */
export async function isCustomerSender(tx: Tx, rfqId: string, address: string): Promise<boolean> {
  const a = address.trim().toLowerCase();
  const partner = (await tx.query(`SELECT 1 FROM freight_partner p, unnest(p.emails) e WHERE lower(e) = $1 LIMIT 1`, [a])).rowCount;
  if (partner) return false;
  return !!(await tx.query(
    `SELECT 1 FROM rfq r WHERE r.id = $1 AND (lower(r.customer_email) = $2 OR (r.reply_to_requester AND lower(r.requested_by_email) = $2)
       OR EXISTS (SELECT 1 FROM customer_contact c WHERE c.customer_id = r.customer_id AND lower(c.email) = $2))`, [rfqId, a])).rowCount;
}

/**
 * Decision 53: which VERSION of the quotation the customer's mail replies to, by the Message-ID it answers (In-Reply-To first, else the newest one its References name). Null when it names none of the quotation mails.
 * A mail that answers a version that was REPLACED by a later one is the customer answering the OLD quotation: it is attached to the latest version and put to a person, never accepted by itself.
 */
export async function versionAnswered(tx: Tx, rfqId: string, mail: { inReplyTo?: string[]; references?: string[] }): Promise<number | null> {
  const hashes = (ids: string[] | undefined) => (ids ?? []).map((x) => x.trim()).filter(Boolean).flatMap((x) => [hashMessageId(x), hashMessageId(`<${x.replace(/^<|>$/g, '')}>`)]);
  const mine = (await tx.query(`SELECT q.version, m.rfc_message_id_hash AS h FROM customer_quote q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id WHERE q.rfq_id = $1 AND m.rfc_message_id_hash IS NOT NULL AND q.sent_at IS NOT NULL`, [rfqId])).rows as Array<{ version: number; h: string }>;
  for (const set of [hashes(mail.inReplyTo), hashes(mail.references)]) {
    const hit = mine.filter((x) => set.includes(String(x.h).trim())).map((x) => Number(x.version));
    if (hit.length) return Math.max(...hit);
  }
  return null;
}

const alert = (tx: Tx, userId: string | null, rfqId: string, text: string) => userId
  ? tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'customer_answered', $2, $3)`, [userId, rfqId, text.slice(0, 300)])
  : Promise.resolve();

/**
 * THE PLAIN-YES DECISION, one function for every channel (round 4.3: decision 68, "a tapped Accept is treated like a plain yes"). A plain yes is taken as the acceptance of the LATEST version only when the answer
 * NAMES that version (a mail in the thread of that version's quotation mail; a WhatsApp tap on that version's own button, or a text reply to that version's WhatsApp message), the RFQ is open and was not changed
 * after the quotation went out, and the person holding the RFQ chose "record it as won at once" (ask-once choice 3; "ask me first" is the default and what an unassigned RFQ uses). Anything else waits for a person.
 * Nothing is sent either way. `how` is only what the outcome row records ('mail' or 'whatsapp').
 */
export async function acceptPlainYes(tx: Tx, a: { rfq: HookRfq; quote: { id: string; version: number; sent_at: Date }; named: number | null; oldVersion: number | null; answerId: string; openNow: boolean; how: 'mail' | 'whatsapp'; ports: OutcomePorts; now: Date }): Promise<{ handled: boolean; extra: string }> {
  const { rfq, quote } = a;
  const stale = !!(await tx.query(`SELECT 1 FROM amendment_proposal WHERE rfq_id = $1 AND status = 'applied' AND kind = 'change' AND decided_at > $2`, [rfq.id, quote.sent_at])).rowCount;
  if (a.oldVersion != null) return { handled: false, extra: ` (this answers version ${a.oldVersion}; version ${quote.version} was sent after, so it was not accepted by itself)` };
  // round 3.0 (owner, batch 3): a yes is taken as an acceptance of the LATEST version only when the answer names it; a plain yes that names no quotation goes to a person whatever choice 3 says
  if (a.named !== quote.version) return { handled: false, extra: ` (it does not name the latest quotation, version ${quote.version}, so it was not accepted by itself)` };
  if (!a.openNow) return { handled: false, extra: ' (the RFQ is not open, so it was not accepted by itself)' };
  if (stale) return { handled: false, extra: ' (the RFQ was changed after the quotation went out, so it was not accepted by itself)' };
  // ask-once choice 3 (decision 18; round 2.3): "ask me first" (the default, and what an unassigned RFQ uses) leaves the plain yes WAITING for a person, who records Won with one click; only a person who chose
  // "record it as won at once" has it recorded by itself. Nothing is sent either way.
  if ((rfq.assignee_id ? await choiceValue({ tx }, rfq.assignee_id, 'plain_yes_from_customer') : 'ask_me') !== 'record_won') return { handled: false, extra: ' (it waits for a person to record it: nobody has chosen to have a plain yes recorded at once)' };
  await tx.query(`UPDATE customer_quote SET status = 'accepted' WHERE id = $1 AND status = 'sent'`, [quote.id]);
  await a.ports.recordOutcome(tx, AUTOMATION, rfq.id, { outcome: 'won', how: a.how, quoteId: quote.id });
  await tx.query(`UPDATE customer_answer SET handled_by = $2, handled_at = $3 WHERE id = $1`, [a.answerId, AUTOMATION, a.now]);
  await audit(tx, { actor: AUTOMATION, action: 'customer.accepted', entity: 'rfq', entityId: rfq.id, data: { quote_id: quote.id, answer_id: a.answerId, ...(a.how === 'whatsapp' ? { channel: 'whatsapp' } : {}) } });
  return { handled: true, extra: '' };
}

/**
 * The hook for a mail linked to an RFQ. Null = not a customer's mail (a partner's, a stranger's): nothing is done. A customer's mail from an unverified sender is only noted.
 * Before any quotation was sent the answer is not stored: one alert. After one was sent the mail is read; only a PLAIN yes records the acceptance (the quotation accepted, the RFQ won
 * through the outcome port), and only when the mail replies in the thread of the LATEST version's quotation mail and choice 3 allows it; anything else leaves everything as it is and waits as "needs a person". The mail text is read in memory and not kept.
 */
export async function handleCustomerMail(tx: Tx, mail: HookMail, rfq: HookRfq, deps: RecordDeps): Promise<{ reason: string; intent: string } | null> {
  if (!(await isCustomerSender(tx, rfq.id, mail.from.address))) return null;
  if (!mail.senderCheck.verified) return { reason: 'it is from the customer but the sender could not be verified, so it was only noted and not read as an answer', intent: 'customer_mail_unverified' };
  const now = deps.now ?? new Date();
  const quote = (await tx.query(`SELECT id, version, sell_amount::float AS sell, sent_at FROM customer_quote WHERE rfq_id = $1 AND status = 'sent' ORDER BY version DESC LIMIT 1`, [rfq.id])).rows[0] as { id: string; version: number; sell: number; sent_at: Date } | undefined;
  if (!quote) {
    // decision 44b: the customer's own answer to a question MARSA drafted confirms that question (only when it is clear and the answering sentence is in the mail); anything unclear stays for the person
    const said = await confirmFromCustomerAnswer(tx, rfq, mail);
    const had = (await tx.query(`SELECT 1 FROM alert WHERE rfq_id = $1 AND kind = 'customer_answered' AND read_at IS NULL LIMIT 1`, [rfq.id])).rowCount;
    if (said.confirmed.length) {
      await alert(tx, rfq.assignee_id, rfq.id, `${rfq.reference}: the customer answered ${said.confirmed.length === 1 ? 'a question' : 'questions'} about ${said.confirmed.map((c) => c.field).join(' and ')}. Spot used the answer: check it on the RFQ.`);
      return { reason: 'the customer answered the questions Spot asked; the clear answers were used as the confirmation and the assignee was told', intent: 'customer_answer_confirmed' };
    }
    if (!had) await alert(tx, rfq.assignee_id, rfq.id, `${rfq.reference}: the customer answered. Open the mail in the mailbox.`);
    return { reason: 'the customer wrote before a quotation was sent; the assignee was told', intent: 'customer_answer_early' };
  }
  // decision 53: a reply to an EARLIER (replaced) version is attached to the latest one and flagged, never accepted by itself
  const named = quote ? await versionAnswered(tx, rfq.id, mail) : null;
  const oldVersion = named != null && named < quote!.version ? named : null;
  const read: AnswerRead = await readCustomerAnswer({ subject: mail.subject, body: mail.text }, { reader: deps.reader, today: now, quote: { sellAmount: quote.sell } });
  assertNoPlaceholderIn('a customer answer', read, [mail.subject, mail.text]);   // name shield (decision 28): the reading (values, sentences, notes) holds no placeholder the mail did not
  // the ledger row of THIS mail: by its mailbox and provider id (the ledger no longer holds the sender)
  const ledger = mail.mailboxId && mail.providerId ? (await tx.query(`SELECT id FROM inbound_ledger WHERE mailbox_id = $1 AND provider_ref = $2 AND outcome = 'received' ORDER BY created_at DESC LIMIT 1`, [mail.mailboxId, mail.providerId])).rows[0]?.id ?? null : null;
  const readBy = read.readBy;
  const answerId = (await tx.query(
    `INSERT INTO customer_answer (tenant_id, rfq_id, ledger_id, quote_id, intent, plain_yes, read_by, answers_version) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [rfq.id, ledger, quote.id, read.intent, read.plainYes, readBy, oldVersion])).rows[0].id as string;
  await addTimeline(tx, { rfqId: rfq.id, actor: AUTOMATION, kind: 'customer.answered', data: { intent: read.intent, plain_yes: read.plainYes, read_by: readBy, note: read.note, dropped: read.dropped.length || undefined, ...(oldVersion != null ? { answers_version: oldVersion, latest_version: quote!.version } : {}) } });
  const cur = await loadCurrent(tx, rfq.id, true);
  let handled = false;
  let extra = '';
  if (read.plainYes && read.intent === 'accept') {
    ({ handled, extra } = await acceptPlainYes(tx, { rfq, quote, named, oldVersion, answerId, openNow: cur.status === 'open', how: 'mail', ports: deps.ports, now }));
  } else if (read.intent === 'change') {
    const changes = buildChanges(cur, read.values);
    if (Object.keys(changes).length) {
      await tx.query(`UPDATE amendment_proposal SET status = 'superseded', decided_at = now() WHERE rfq_id = $1 AND kind = 'change' AND status = 'open'`, [rfq.id]);
      await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, answer_id, kind, changes) VALUES (app_current_tenant(), $1, $2, 'change', $3)`, [rfq.id, answerId, JSON.stringify(changes)]);
      await addTimeline(tx, { rfqId: rfq.id, actor: AUTOMATION, kind: 'amendment.proposed', data: { fields: Object.keys(changes) } });
    }
  } else if (read.intent === 'cancel') {
    if (!(await tx.query(`SELECT 1 FROM amendment_proposal WHERE rfq_id = $1 AND kind = 'cancel' AND status = 'open'`, [rfq.id])).rowCount) {
      await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, answer_id, kind, changes) VALUES (app_current_tenant(), $1, $2, 'cancel', '{}')`, [rfq.id, answerId]);
    }
    if (cur.status === 'open') await deps.ports.pauseRfq(tx, AUTOMATION, rfq.id, { reason: 'The customer asked to cancel.', source: 'customer_cancellation' });
  }
  await alert(tx, rfq.assignee_id, rfq.id, `${rfq.reference}: the customer ${INTENT_WORDS[read.intent]}${oldVersion != null ? `, answering version ${oldVersion}; version ${quote!.version} was sent after` : ''}.`);
  return { reason: `the customer's answer was read (${read.intent}${read.plainYes ? ', plain yes' : ''}, by ${readBy})${handled ? '; the quotation was accepted' : '; it waits for a person'}${extra}`, intent: `customer_${read.intent}` };
}
