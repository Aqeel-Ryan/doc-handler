import type { Tx } from '@spot/db';
import { addTimeline, AUTOMATION, assertNoPlaceholderIn } from '@spot/kernel';
import { parseButtonId } from '@spot/intake/whatsapp';
import { readCustomerAnswer, type AnswerRead } from '../read/reader.ts';
import { loadCurrent } from './current.ts';
import { acceptPlainYes, INTENT_WORDS, type HookRfq, type RecordDeps } from './record.ts';
import { confirmFromCustomerAnswer } from './question-answers.ts';

/**
 * A customer's answer on WhatsApp (decision 68; WHATSAPP-RECONCILE 4.3 step 7). Called by the worker for an RFQ chat, never by the webhook.
 *  - A TAPPED "Accept" on our quotation is a plain yes (no reader, no model: we made the button's id). It names the quotation and version it was sent with, so it goes through THE SAME decision as a plain yes in
 *    mail (acceptPlainYes: ask-once choice 3; the latest version only; an open, unchanged RFQ). A tap on an older version, a replaced quotation, a closed or changed RFQ, a forged id or a tap from another number
 *    is shown as "needs you" and never taken as an acceptance.
 *  - A tapped "Ask a question" is a question: it waits for a person; nothing is sent back.
 *  - TEXT is read by the customer-answer reader exactly as a mail is (through the reader it is given: the gateway). It names a version only when it replies to that version's WhatsApp message.
 * Every answer is one customer_answer row (source whatsapp_button or whatsapp_text, with the message it came from: a second delivery changes nothing). The text is read in memory and not kept beyond the chat's days.
 */
export interface WhatsAppAnswer { rfq: HookRfq; partyId: string; waMessageId: string; button: string | null; text: string | null; replyTo: string | null }

const alert = (tx: Tx, userId: string | null, rfqId: string, text: string) => userId
  ? tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'customer_answered', $2, $3)`, [userId, rfqId, text.slice(0, 300)])
  : Promise.resolve();

export async function handleWhatsAppAnswer(tx: Tx, a: WhatsAppAnswer, deps: RecordDeps): Promise<{ reason: string; intent: string } | null> {
  const now = deps.now ?? new Date();
  const rfq = a.rfq;
  const own = (await tx.query(`SELECT wa_party_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]?.wa_party_id as string | null | undefined;
  const fromItsNumber = own === a.partyId;
  const quote = (await tx.query(`SELECT id, version, sell_amount::float AS sell, sent_at FROM customer_quote WHERE rfq_id = $1 AND status = 'sent' ORDER BY version DESC LIMIT 1`, [rfq.id])).rows[0] as { id: string; version: number; sell: number; sent_at: Date } | undefined;

  if (!quote) {
    if (a.button) return null;   // a tap with no sent quotation: nothing it can answer (the message stays in the chat)
    // decision 44b, as for mail: the customer's own clear answer to a question MARSA asked confirms that question
    const said = fromItsNumber && a.text ? await confirmFromCustomerAnswer(tx, rfq, { text: a.text, receivedAt: now }) : { confirmed: [] as Array<{ field: string }> };
    const had = (await tx.query(`SELECT 1 FROM alert WHERE rfq_id = $1 AND kind = 'customer_answered' AND read_at IS NULL LIMIT 1`, [rfq.id])).rowCount;
    if (said.confirmed.length) {
      await alert(tx, rfq.assignee_id, rfq.id, `${rfq.reference}: the customer answered on WhatsApp about ${said.confirmed.map((c) => c.field).join(' and ')}. Spot used the answer: check it on the RFQ.`);
      return { reason: 'the customer answered the questions on WhatsApp; the clear answers were used', intent: 'customer_answer_confirmed' };
    }
    if (!had) await alert(tx, rfq.assignee_id, rfq.id, `${rfq.reference}: the customer wrote on WhatsApp. Open the chat.`);
    return { reason: 'the customer wrote on WhatsApp before a quotation was sent; the assignee was told', intent: 'customer_answer_early' };
  }

  // which version the answer names
  let named: number | null = null;
  let read: AnswerRead;
  let source: 'whatsapp_button' | 'whatsapp_text';
  if (a.button) {
    source = 'whatsapp_button';
    const b = parseButtonId(a.button);
    if (b) {
      // the id must be one of THIS RFQ's quotations, sent on WhatsApp with that very content (the hash prefix of what the person read and sent)
      const q = (await tx.query(
        `SELECT q.version FROM customer_quote q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id
          WHERE q.id = $1 AND q.rfq_id = $2 AND q.version = $3 AND m.channel = 'whatsapp' AND m.status = 'sent' AND left(m.content_hash, 12) = $4`, [b.quoteId, rfq.id, b.version, b.hashPrefix])).rows[0];
      named = q ? Number(q.version) : null;
    }
    const accept = b?.which === 'accept';
    read = { intent: accept ? 'accept' : 'question', plainYes: accept, readBy: 'rules', values: {}, note: null, dropped: [] } as unknown as AnswerRead;
  } else {
    source = 'whatsapp_text';
    if (a.replyTo) {
      const q = (await tx.query(
        `SELECT q.version FROM wa_message w JOIN customer_quote q ON q.message_id = w.rfq_message_id AND q.tenant_id = w.tenant_id WHERE w.wamid = $1 AND w.direction = 'out' AND q.rfq_id = $2`, [a.replyTo, rfq.id])).rows[0];
      named = q ? Number(q.version) : null;
    }
    read = await readCustomerAnswer({ subject: '', body: a.text ?? '' }, { reader: deps.reader, today: now, quote: { sellAmount: quote.sell } });
    assertNoPlaceholderIn('a customer answer', read, [a.text ?? '']);   // name shield (decision 28)
  }
  const oldVersion = named != null && named < quote.version ? named : null;
  const ins = await tx.query(
    `INSERT INTO customer_answer (tenant_id, rfq_id, quote_id, intent, plain_yes, read_by, answers_version, source, wa_message_id) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id, wa_message_id) WHERE wa_message_id IS NOT NULL DO NOTHING RETURNING id`,
    [rfq.id, quote.id, read.intent, read.plainYes, read.readBy, oldVersion, source, a.waMessageId]);
  if (!ins.rowCount) return { reason: 'this answer was already taken', intent: 'duplicate' };   // a second delivery, a double tap: nothing changes
  const answerId = ins.rows[0].id as string;
  await addTimeline(tx, { rfqId: rfq.id, actor: AUTOMATION, kind: 'customer.answered', data: { intent: read.intent, plain_yes: read.plainYes, read_by: read.readBy, channel: 'whatsapp', tapped: !!a.button, ...(oldVersion != null ? { answers_version: oldVersion, latest_version: quote.version } : {}) } });
  const cur = await loadCurrent(tx, rfq.id, true);
  let handled = false, extra = '';
  if (!fromItsNumber) extra = ' (it came from a number that is not this RFQ\'s customer number, so it was not accepted by itself)';
  else if (read.plainYes && read.intent === 'accept') ({ handled, extra } = await acceptPlainYes(tx, { rfq, quote, named, oldVersion, answerId, openNow: cur.status === 'open', how: 'whatsapp', ports: deps.ports, now }));
  const words = a.button ? (read.intent === 'accept' ? 'tapped Accept on WhatsApp' : 'tapped "Ask a question" on WhatsApp') : `${INTENT_WORDS[read.intent]} on WhatsApp`;
  await alert(tx, rfq.assignee_id, rfq.id, `${rfq.reference}: the customer ${words}${oldVersion != null ? `, answering version ${oldVersion}; version ${quote.version} was sent after` : ''}.`);
  return { reason: `the customer's WhatsApp answer (${read.intent}${read.plainYes ? ', plain yes' : ''}, ${a.button ? 'a tapped button' : `read by ${read.readBy}`})${handled ? '; the quotation was accepted' : '; it waits for a person'}${extra}`, intent: `customer_${read.intent}` };
}
