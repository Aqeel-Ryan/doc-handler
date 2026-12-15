import type { Tx } from '@spot/db';
import { addTimeline, audit, type JsonReader } from '@spot/kernel';
import { assumptionNote, readEnquiry, readEnquiryRules, type EnquiryRead } from '../read/enquiry.ts';
import { looksLikeEnquiry } from '../read/enquiry-rules.ts';
import { readPlainRequest } from '../read/plain-request.ts';
import { refsInNewText } from '../read/link.ts';
import { createRfq, type NewLane, type Note } from '../service/rfq.ts';
import { decideAssignment, type AssignmentRule } from '../service/assignment.ts';
import { camelEquipment, readerContext } from '../service/inbound.ts';
import { openWa, waBind } from './keys.ts';
import { ANSWER_SIGNS, sortChat, type ChatFacts } from './rules.ts';
import { ASK, CARGO, hasRateSigns, SHIPPING } from '../sort/rules.ts';

/**
 * THE SORTER FOR CHATS (decision 32; WHATSAPP-RECONCILE 4.3 step 3), run by the worker after the webhook saved the messages (the queue). By RULES first: the reply context to our own message, an RFQ reference in
 * the text, the number's one open RFQ (or its confirmed contact's), then the text's enquiry signs read by the enquiry RULES (no model). Only a chat the rules settle as an RFQ chat is ever read by the model,
 * and only through the reader it is given (the name-shield gateway, decision 28); it is given the customer's words only: never the number, the profile name or a message id. A chat the rules are unsure of
 * is a Possible RFQ (decision 40) and is not read until a person presses "Make an RFQ from it". An ordinary chat is never read (decision 13: it stays as it is).
 * Fragments are read together once the chat has been quiet for the company's quiet minutes (default 2). A tapped button is an answer and goes to the answer hook at once.
 * Nothing here sends anything, claims, records an outcome or touches a mailbox: the answer hook (given by the worker) does what an answer needs, through the same function as a mail.
 */
export interface AnswerInput {
  rfq: { id: string; reference: string; assignee_id: string | null };
  partyId: string; waMessageId: string;
  /** A tapped button (its id) or text (read by the customer-answer reader). */
  button: string | null; text: string | null;
  /** The wamid the message replied to (our quotation's message names the version it answers). */
  replyTo: string | null;
}
/** What the worker gives: reads a customer's answer (the same function as for mail). Null = it was not an answer (nothing to do). */
export type AnswerHook = (tx: Tx, a: AnswerInput) => Promise<{ reason: string; intent: string } | null>;
export interface ProcessOptions { reader: JsonReader | null; now: Date; onAnswer?: AnswerHook; /** Read everything now (tests, a person's refresh): ignores the quiet minutes. */ force?: boolean }
export interface Processed { parties: number; joined: number; made: number; possible: number; ordinary: number; answers: number }

const OPEN_DAYS = 30;
const works = (u: { role: string; also_coordinator: boolean }) => u.role === 'coordinator' || (u.role === 'owner' && u.also_coordinator);

/** The customer's words of a set of messages, in order, opened from their sealed rows (in memory only). */
async function wordsOf(rows: Array<{ id: string; body_sealed: string | null }>): Promise<string> {
  return rows.map((r) => openWa(r.body_sealed, waBind('wa_message', 'body', r.id)) ?? '').filter(Boolean).join('\n');
}

/** Sorts every chat that has waited its quiet time. One company (the caller's transaction). */
export async function processPending(tx: Tx, o: ProcessOptions): Promise<Processed> {
  const out: Processed = { parties: 0, joined: 0, made: 0, possible: 0, ordinary: 0, answers: 0 };
  const line = (await tx.query(`SELECT id, enabled FROM whatsapp_connection WHERE purpose = 'customer'`)).rows[0];
  if (!line?.enabled) return out;   // the line is switched off: nothing is read (N3 interim)
  const quiet = Number((await tx.query(`SELECT whatsapp_quiet_minutes FROM company_setting`)).rows[0]?.whatsapp_quiet_minutes ?? 2);
  const parties = (await tx.query(
    `SELECT DISTINCT p.id FROM wa_party p JOIN wa_message m ON m.party_id = p.id AND m.tenant_id = p.tenant_id
      WHERE p.connection_id = $1 AND m.direction = 'in' AND m.sorted IS NULL AND (m.button_id IS NOT NULL OR $3 OR p.last_inbound_at <= $2::timestamptz - make_interval(mins => $4))`,
    [line.id, o.now, o.force === true, quiet])).rows.map((r) => r.id as string);
  for (const id of parties) { await sortParty(tx, id, o, out); out.parties++; }
  return out;
}

async function sortParty(tx: Tx, partyId: string, o: ProcessOptions, out: Processed): Promise<void> {
  const party = (await tx.query(`SELECT * FROM wa_party WHERE id = $1 FOR UPDATE`, [partyId])).rows[0];
  if (!party) return;
  const rows = (await tx.query(`SELECT id, kind, body_sealed, reply_to_wamid, button_id, at FROM wa_message WHERE party_id = $1 AND direction = 'in' AND sorted IS NULL ORDER BY at, created_at`, [partyId])).rows as Array<{ id: string; kind: string; body_sealed: string | null; reply_to_wamid: string | null; button_id: string | null; at: Date }>;
  if (!rows.length) return;
  const mark = (ids: string[], sorted: string, rfqId: string | null) => tx.query(`UPDATE wa_message SET sorted = $2, sorted_at = $3, rfq_id = coalesce($4, rfq_id) WHERE id = ANY($1::uuid[])`, [ids, sorted, o.now, rfqId]);
  const rfqOfOurs = async (wamid: string | null): Promise<string | null> => (wamid ? ((await tx.query(`SELECT rfq_id FROM wa_message WHERE wamid = $1 AND direction = 'out' AND rfq_id IS NOT NULL`, [wamid])).rows[0]?.rfq_id as string | undefined) ?? null : null);
  const rfqRow = async (id: string) => (await tx.query(`SELECT id, reference, assignee_id, status FROM rfq WHERE id = $1`, [id])).rows[0] as { id: string; reference: string; assignee_id: string | null; status: string } | undefined;

  // 1. a tapped button is an answer: it names our quotation (its id is ours), so no reader has to interpret it, and no model is asked
  const taps = rows.filter((r) => r.button_id);
  for (const t of taps) {
    const rfqId = (await rfqOfOurs(t.reply_to_wamid)) ?? ((await tx.query(`SELECT q.rfq_id FROM customer_quote q WHERE q.id::text = split_part($1, ':', 2)`, [t.button_id])).rows[0]?.rfq_id as string | undefined) ?? null;
    const rfq = rfqId ? await rfqRow(rfqId) : undefined;
    // a tap from a number that is not the RFQ's own customer number (W3 review 4.3): marked answered, joined to no RFQ, and never handed to the answer reader
    const own = rfq ? ((await tx.query(`SELECT wa_party_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]?.wa_party_id as string | null) === partyId : false;
    await mark([t.id], 'answer', own ? rfq!.id : null);
    if (own && o.onAnswer) await o.onAnswer(tx, { rfq: rfq!, partyId, waMessageId: t.id, button: t.button_id, text: null, replyTo: t.reply_to_wamid });
    out.answers++;
  }
  const rest = rows.filter((r) => !r.button_id);
  if (!rest.length) return;

  // 2. the chat's facts, by rules
  const text = await wordsOf(rest);
  let replyToRfq: string | null = null;
  for (const r of rest) { replyToRfq = await rfqOfOurs(r.reply_to_wamid); if (replyToRfq) break; }
  const contact = party.contact_id ? (await tx.query(`SELECT id, customer_id FROM customer_contact WHERE id = $1`, [party.contact_id])).rows[0] as { id: string; customer_id: string } | undefined : undefined;
  let referencedRfq: string | null = null;
  for (const ref of refsInNewText(text)) {
    const r = (await tx.query(`SELECT id FROM rfq WHERE reference = $1 AND (wa_party_id = $2 OR ($3::uuid IS NOT NULL AND customer_id = $3))`, [ref, partyId, contact?.customer_id ?? null])).rows[0];
    if (r) { referencedRfq = r.id as string; break; }
  }
  const openRfqs = (await tx.query(
    `SELECT id FROM rfq WHERE status IN ('open', 'paused') AND created_at > $3::timestamptz - make_interval(days => $4) AND (wa_party_id = $1 OR ($2::uuid IS NOT NULL AND contact_id = $2)) ORDER BY created_at DESC LIMIT 2`,
    [partyId, contact?.id ?? null, o.now, OPEN_DAYS])).rows.map((r) => r.id as string);
  const ctx = await readerContext(tx);
  const ectx = { reader: null, resolver: ctx.resolver, companyCountry: ctx.companyCountry, today: o.now, volumetricDivisor: ctx.volumetricDivisor };
  const asMail = { from: null, fromName: null, subject: '', body: text };
  // the enquiry RULES only (no model): a sign is a shipping word or a stated cargo fact; "clear" is a sign the rules read a route from
  const sign = !!text && looksLikeEnquiry(asMail);
  const rulesRead = sign ? readEnquiryRules(asMail, ectx) : null;
  const enquiry: ChatFacts['enquiry'] = !sign ? 'none' : rulesRead && rulesRead.confidence !== 'unsure' ? 'clear' : 'sign';
  const answerSign = !!text && (ANSWER_SIGNS.test(text) || SHIPPING.test(text) || CARGO.test(text) || ASK.test(text) || hasRateSigns(text));
  const verdict = sortChat({ replyToRfq, referencedRfq, openRfqs, knownContact: !!contact, enquiry, dismissed: !!party.not_for_us_at, answerSign });
  const ids = rest.map((r) => r.id);

  if (verdict.verdict === 'join') {
    const rfq = await rfqRow(verdict.rfqId);
    if (!rfq) { await mark(ids, 'ordinary', null); out.ordinary++; return; }
    await mark(ids, 'rfq', rfq.id);
    await addTimeline(tx, { rfqId: rfq.id, actor: 'system:whatsapp', kind: 'whatsapp.arrived', data: { messages: ids.length, rule: verdict.rule } });
    // the customer's words on their RFQ: read as an answer (the same reader as a mail). Nothing read it as an answer: one quiet alert, as for an outside party's mail (ALERTS-QUIET mail_on_rfq)
    const done = o.onAnswer && text ? await o.onAnswer(tx, { rfq, partyId, waMessageId: rest[rest.length - 1]!.id, button: null, text, replyTo: rest.find((r) => r.reply_to_wamid)?.reply_to_wamid ?? null }) : null;
    if (!done && rfq.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'mail_on_rfq', $2, $3)`, [rfq.assignee_id, rfq.id, `${rfq.reference}: a new WhatsApp message arrived on this RFQ.`]);
    out.joined++;
    return;
  }
  if (verdict.verdict === 'new_rfq') {
    const made = await rfqFromChat(tx, { partyId, text, reader: o.reader, now: o.now, contact: contact ?? null, by: null });
    if (made) { await mark(ids, 'rfq', made.id); out.made++; return; }
    await mark(ids, 'possible', null); out.possible++;   // the read gave no request: a person decides
    return;
  }
  if (verdict.verdict === 'possible') { await mark(ids, 'possible', null); out.possible++; return; }
  await mark(ids, 'ordinary', null); out.ordinary++;
}

/**
 * An RFQ from a chat (source 'whatsapp'): read with the reader (the gateway) because the rules settled it as an RFQ chat, or because a person pressed "Make an RFQ from it" (`by`). The customer is the contact a
 * person confirmed for the number; otherwise the RFQ is held until a person picks the customer. The number becomes the RFQ's customer number (rfq.wa_party_id): the one number its quotation may go to.
 * Returns null when nothing in the text reads as a request (and no person asked).
 */
export async function rfqFromChat(tx: Tx, a: { partyId: string; text: string; reader: JsonReader | null; now: Date; contact: { id: string; customer_id: string } | null; by: string | null }): Promise<{ id: string; reference: string } | null> {
  const ctx = await readerContext(tx);
  const ectx = { reader: a.reader, resolver: ctx.resolver, companyCountry: ctx.companyCountry, today: a.now, volumetricDivisor: ctx.volumetricDivisor };
  const asMail = { from: null, fromName: null, subject: '', body: a.text };
  const res = await readEnquiry(asMail, ectx);
  let read: EnquiryRead | null = res.status === 'read' ? res.read : null;
  if (!read && a.by) read = (await readPlainRequest(asMail, { ...ectx, isInsideAddress: ctx.isInside })).enquiry;   // a person asked: take what can be read, the rest stays blank
  if (!read) return null;
  const r = read;
  const placeOut = (p: EnquiryRead['origin']) => ({ text: p.text || null, code: p.status === 'known' ? p.code : null });
  const o = placeOut(r.origin), d = placeOut(r.dest);
  const lane: NewLane = { mode: r.mode ?? null, originText: o.text, originLocode: o.code, destText: d.text, destLocode: d.code, equipment: camelEquipment(r.equipment as Record<string, unknown>) };
  const secondLane: NewLane | null = r.secondLane ? { mode: r.secondLane.mode, originText: r.secondLane.origin.text, originLocode: placeOut(r.secondLane.origin).code, destText: r.secondLane.destination.text, destLocode: placeOut(r.secondLane.destination).code, equipment: camelEquipment(r.secondLane.equipment as Record<string, unknown>) } : null;
  const notes: Note[] = [];
  for (const p of [r.origin, r.dest]) if (p.status === 'known' && p.assumed) notes.push({ field: 'place', text: p.assumed });
  const users = (await tx.query(`SELECT id, role, status, also_coordinator FROM app_user`)).rows as Array<{ id: string; role: string; status: string; also_coordinator: boolean }>;
  const country = async (c: string | null) => (c ? ((await tx.query(`SELECT trim(country) AS c FROM ref_unlocode WHERE code = $1`, [c])).rows[0]?.c as string | undefined) ?? null : null);
  const rules = (await tx.query(`SELECT position, enabled, mode, origin_country, dest_country, cargo_type, assignee_id FROM assignment_rule`)).rows
    .map((x) => ({ position: x.position, enabled: x.enabled, mode: x.mode, originCountry: x.origin_country?.trim() ?? null, destCountry: x.dest_country?.trim() ?? null, cargoType: x.cargo_type, assigneeId: x.assignee_id })) as AssignmentRule[];
  const accountOwnerId = a.contact ? ((await tx.query(`SELECT account_owner_id FROM customer WHERE id = $1`, [a.contact.customer_id])).rows[0]?.account_owner_id as string | null) : null;
  const decided = decideAssignment({
    allot: { status: 'none' }, ownMailboxUserId: null, accountOwnerId, rules, mode: r.mode, originCountry: await country(o.code), destCountry: await country(secondLane ? secondLane.destLocode : d.code),
    flags: { dangerousGoods: r.cargo.dangerousGoods, reefer: r.cargo.reefer, outOfGauge: r.cargo.outOfGauge }, activeUserIds: new Set(users.filter((u) => u.status === 'active' && works(u)).map((u) => u.id)),
  });
  const assignment = a.by ? { assigneeId: a.by, how: 'manual' as const, note: null } : decided;
  const heldReason = !a.contact ? 'This request came on WhatsApp from a number no customer contact is confirmed for: pick the customer.' : r.blocks ? 'Rate requests are held until the route is clear.' : null;
  const actor = a.by ? `user:${a.by}` : 'system:whatsapp';
  const created = await createRfq(tx, {
    source: 'whatsapp', actor, now: a.now,
    customerId: a.contact?.customer_id ?? null, contactId: a.contact?.id ?? null, customerPickNeeded: a.contact ? null : 'customer', customerRef: r.customerRef,
    goods: r.cargo.goods, weightKg: r.cargo.weightKg, volumeCbm: r.cargo.volumeCbm, pieces: r.cargo.pieces, cargoFacts: r.cargoFacts, cargoChecks: r.cargoChecks, dangerousGoods: r.cargo.dangerousGoods, reefer: r.cargo.reefer, outOfGauge: r.cargo.outOfGauge,
    incoterm: r.cargo.incoterm, readyDate: r.cargo.readyDate, neededBy: r.cargo.neededBy, transshipmentPref: r.transshipment.pref, viaHubLocode: r.transshipment.viaHub?.status === 'known' ? r.transshipment.viaHub.code : null,
    lane, secondLane, flags: r.flags.map((f) => ({ kind: f.kind, text: f.text })), assumptions: [...r.assumptions.map(assumptionNote), ...notes], openQuestions: r.questions.map((q) => ({ field: q.field, text: q.text, options: q.options.map((x) => x.label) })), heldReason,
    assignment, createdById: a.by,
    fieldSource: { how: r.readBy === 'rules' ? 'read_by_rules' : 'read_by_model', modelTask: r.readBy === 'rules' ? null : 'enquiry' },
  });
  await tx.query(`UPDATE rfq SET wa_party_id = $2 WHERE id = $1`, [created.id, a.partyId]);
  await addTimeline(tx, { rfqId: created.id, actor, kind: 'whatsapp.rfq_made', data: { by: a.by ? 'person' : 'rules', read_by: r.readBy } });
  await audit(tx, { actor, action: 'whatsapp.rfq_made', entity: 'rfq', entityId: created.id, data: { reference: created.reference, read_by: r.readBy } });
  if (assignment.assigneeId && !a.by) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'rfq_new', $2, $3)`, [assignment.assigneeId, created.id, `${created.reference}: a new RFQ for you, from WhatsApp.`]);
  return created;
}
