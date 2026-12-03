import type { Tx } from '@spot/db';
import { addTimeline, addWorkingHours, audit } from '@spot/kernel';
import { assertCanStartPartnerRequests } from '@spot/intake/service';
import { withdrawPartnerDrafts } from './chase.ts';
import { alertAssignee, companyCalendar, companyInfo, loadRfqContext } from './context.ts';
import { assertNoCustomer } from './customer-guard.ts';
import { EMAIL_RE, SourcingError, clip } from './errors.ts';
import { matchPartners, type MatchResult, type PartnerMatch } from './partners.ts';
import { fmtDeadline, partnerRequestMessage, toRequestInput } from './request-text.ts';

/** For every lane of an RFQ: the partners that fit and the near misses (see matchPartners). Reads only; nothing is drafted. */
export async function suggestPartners(tx: Tx, rfqId: string): Promise<Array<MatchResult & { laneId: string; seq: number }>> {
  const lanes = (await tx.query(`SELECT id, seq, mode, origin_locode, dest_locode, origin_text, dest_text FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows;
  if (!lanes.length) throw new SourcingError('not_found', 'That RFQ could not be found.');
  const out: Array<MatchResult & { laneId: string; seq: number }> = [];
  for (const l of lanes) out.push({ ...(await matchPartners(tx, { mode: l.mode, originLocode: l.origin_locode, destLocode: l.dest_locode, originText: l.origin_text, destText: l.dest_text })), laneId: l.id, seq: l.seq });
  return out;
}

export interface StartSourcingResult {
  /** The drafts written now (nothing is sent). */
  drafted: Array<{ messageId: string; partnerId: string; partnerName: string }>;
  /** Partners that already had an open request for this RFQ: not asked twice. */
  alreadyDrafted: Array<{ partnerId: string; partnerName: string }>;
  /** Nobody covers the lane (and none was chosen by hand). */
  noPartners: boolean;
  match: MatchResult;
  deadline: Date | null;
}

/**
 * Prepares ONE rate-request draft per chosen partner (default: every partner that matches the first lane), moves the RFQ to "sourcing" and starts the clock.
 * Throws NotReady (from @spot/intake) first when the lane, the places, the customer or a duplicate hold are not settled: nothing is drafted then.
 * Safe to run again: a partner with an open request is reported in alreadyDrafted and not asked twice; a later run picks up partners added since.
 * NOTHING IS SENT: the drafts wait for a person to review and press Send (Round 4).
 */
export async function startSourcing(tx: Tx, actor: string, rfqId: string, opts: { partnerIds?: string[]; now?: Date } = {}): Promise<StartSourcingResult> {
  await assertCanStartPartnerRequests(tx, rfqId);
  const now = opts.now ?? new Date();
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  if (ctx.status !== 'open') throw new SourcingError('conflict', ctx.status === 'paused' ? 'This RFQ is paused (the customer asked to cancel): nothing is sent to partners. Resume it first.' : 'This RFQ is closed, so partners are not asked.');
  const lane = ctx.lane;
  const match = await matchPartners(tx, { mode: lane.mode, originLocode: lane.originLocode, destLocode: lane.destLocode, originText: lane.originText, destText: lane.destText });
  const company = await companyInfo(tx);

  let chosen: Array<Pick<PartnerMatch, 'partnerId' | 'name' | 'emails' | 'language'>>;
  if (opts.partnerIds) {
    const ids = [...new Set(opts.partnerIds)];
    const rows = (await tx.query(`SELECT id, name, emails, language, active FROM freight_partner WHERE id = ANY($1)`, [ids])).rows;
    if (rows.length !== ids.length) throw new SourcingError('not_found', 'One of the chosen partners could not be found.');
    const off = rows.find((r) => !r.active);
    if (off) throw new SourcingError('invalid', `${off.name} is switched off: switch it on first, or leave it out.`);
    chosen = rows.map((r) => ({ partnerId: r.id, name: r.name, emails: r.emails, language: r.language }));
  } else chosen = match.matches;

  if (!chosen.length) {
    await addTimeline(tx, { rfqId, actor, kind: 'sourcing.no_partners', data: { problem: match.problem, lane: `${match.lane.origin ?? '?'} -> ${match.lane.destination ?? '?'}` } });
    return { drafted: [], alreadyDrafted: [], noPartners: true, match, deadline: ctx.rfqDeadline };
  }

  const deadline = ctx.rfqDeadline && ctx.rfqDeadline > now ? ctx.rfqDeadline : addWorkingHours(now, company.waitHours, await companyCalendar(tx));   // the wait counts in WORKING hours
  const input = toRequestInput(ctx.facts);
  const drafted: StartSourcingResult['drafted'] = [];
  const alreadyDrafted: StartSourcingResult['alreadyDrafted'] = [];
  for (const p of chosen) {
    // the RFQ row is locked: two people pressing the button at once are taken one after the other, so this look cannot be beaten to the insert
    const open = (await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND partner_id = $2 AND kind = 'partner_request' AND status IN ('draft', 'sending', 'sent')`, [rfqId, p.partnerId])).rowCount;
    if (open) { alreadyDrafted.push({ partnerId: p.partnerId, partnerName: p.name }); continue; }
    const m = partnerRequestMessage({ ...input, partner: { name: p.name }, company: company.name, deadline, zone: company.zone, language: p.language });
    const id = (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, in_reply_to, mailbox_id, partner_id, lane_id, created_by)
       VALUES (app_current_tenant(), $1, 'partner_request', 'partner', $2, $3, $4, $5, NULL, $6, $7, $8, $9) RETURNING id`,
      [rfqId, p.emails, m.subject, m.body, p.language, ctx.sourceMailboxId, p.partnerId, lane.id, actor])).rows[0].id as string;
    drafted.push({ messageId: id, partnerId: p.partnerId, partnerName: p.name });
  }
  await tx.query(
    `UPDATE rfq SET stage = CASE WHEN stage IN ('new', 'sourcing', 'compare') THEN 'sourcing' ELSE stage END, sourcing_started_at = coalesce(sourcing_started_at, $2), rfq_deadline = $3, updated_at = now() WHERE id = $1`,
    [rfqId, now, deadline]);
  if (drafted.length) {
    const names = drafted.map((d) => d.partnerName);
    await addTimeline(tx, { rfqId, actor, kind: 'sourcing.started', data: { drafts: drafted.length, partners: names, already_drafted: alreadyDrafted.length, deadline: deadline.toISOString() } });
    await audit(tx, { actor, action: 'sourcing.started', entity: 'rfq', entityId: rfqId, data: { partners: names, deadline: deadline.toISOString() } });
    await alertAssignee(tx, rfqId, ctx.assigneeId, 'draft_ready', `${ctx.reference}: ${drafted.length} partner request draft${drafted.length === 1 ? '' : 's'} ready to review. Replies are expected by ${fmtDeadline(deadline, company.zone)}.`);
  }
  return { drafted, alreadyDrafted, noPartners: false, match, deadline };
}

const OPEN_KINDS = ['partner_request', 'partner_reminder', 'partner_followup'];

/**
 * A person edits a draft to a partner. Only while it is a draft. The recipients are the partner's own addresses unless `manual` is chosen on purpose (then the basis
 * is recorded as manual). The text is checked again: an edit that brings in the customer's name, contact, email, reference, the requester, or our margin is REFUSED.
 */
export async function editRequestDraft(tx: Tx, actor: string, messageId: string, edit: { subject?: string; body?: string; to?: string[]; manual?: boolean }): Promise<{ id: string }> {
  const m = (await tx.query(
    `SELECT m.id, m.rfq_id, m.kind, m.status, m.subject, m.body, m.to_addrs, m.recipient_basis, p.emails AS partner_emails
     FROM rfq_message m LEFT JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id WHERE m.id = $1 FOR UPDATE OF m`, [messageId])).rows[0];
  if (!m || !OPEN_KINDS.includes(m.kind)) throw new SourcingError('not_found', 'That draft could not be found.');
  if (m.status !== 'draft') throw new SourcingError('conflict', 'This message is no longer a draft: it cannot be edited.');
  const subject = edit.subject !== undefined ? clip(edit.subject.trim(), 300) : (m.subject as string);
  const body = edit.body !== undefined ? clip(edit.body, 20000) : (m.body as string);
  if (!subject) throw new SourcingError('invalid', 'The subject cannot be empty.');
  let to = m.to_addrs as string[], basis = m.recipient_basis as string;
  if (edit.to !== undefined) {
    to = [...new Set(edit.to.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    if (!to.length || to.some((e) => !EMAIL_RE.test(e))) throw new SourcingError('invalid', 'Give at least one valid email address.');
    const own = new Set((m.partner_emails as string[] | null) ?? []);
    const foreign = to.filter((e) => !own.has(e));
    if (foreign.length && !edit.manual) throw new SourcingError('refused', `${foreign.join(', ')} ${foreign.length === 1 ? 'is' : 'are'} not ${foreign.length === 1 ? 'an address' : 'addresses'} of this partner. To send to another address, choose “other address” on purpose.`);
    basis = foreign.length ? 'manual' : 'partner';
  }
  await assertNoCustomer(tx, m.rfq_id, [subject, body], to);
  await tx.query(`UPDATE rfq_message SET subject = $2, body = $3, to_addrs = $4, recipient_basis = $5, updated_at = now() WHERE id = $1`, [messageId, subject, body, to, basis]);
  await addTimeline(tx, { rfqId: m.rfq_id, actor, kind: 'draft.edited', data: { kind: m.kind, subject_changed: subject !== m.subject, body_changed: body !== m.body, recipients_changed: edit.to !== undefined, basis } });
  return { id: messageId };
}

/** A person throws a draft away (the partner is not asked, or not chased). Only a draft. */
export async function discardRequestDraft(tx: Tx, actor: string, messageId: string): Promise<void> {
  const m = (await tx.query(`SELECT id, rfq_id, kind, status, partner_id FROM rfq_message WHERE id = $1 FOR UPDATE`, [messageId])).rows[0];
  if (!m || !OPEN_KINDS.includes(m.kind)) throw new SourcingError('not_found', 'That draft could not be found.');
  if (m.status !== 'draft') throw new SourcingError('conflict', 'This message is no longer a draft.');
  await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE id = $1`, [messageId]);
  await addTimeline(tx, { rfqId: m.rfq_id, actor, kind: 'draft.discarded', data: { kind: m.kind, partner_id: m.partner_id } });
}

/** Waits longer for partners: the deadline moves on from now (or from the deadline when it is still ahead) by `hours` working hours (default: the company's wait). */
export async function extendSourcing(tx: Tx, actor: string, rfqId: string, opts: { hours?: number; now?: Date } = {}): Promise<{ deadline: Date }> {
  const now = opts.now ?? new Date();
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  if (ctx.status !== 'open' || !['sourcing', 'compare'].includes(ctx.stage)) throw new SourcingError('conflict', 'Only an open RFQ that is asking partners can wait longer.');
  const hours = opts.hours ?? (await companyInfo(tx)).waitHours;
  if (!Number.isFinite(hours) || hours < 1 || hours > 720) throw new SourcingError('invalid', 'Wait between 1 and 720 hours.');
  const from = ctx.rfqDeadline && ctx.rfqDeadline > now ? ctx.rfqDeadline : now;
  const deadline = addWorkingHours(from, hours, await companyCalendar(tx));   // working hours
  await tx.query(`UPDATE rfq SET rfq_deadline = $2, stage = 'sourcing', updated_at = now() WHERE id = $1`, [rfqId, deadline]);
  await addTimeline(tx, { rfqId, actor, kind: 'sourcing.extended', data: { hours, deadline: deadline.toISOString() } });
  await audit(tx, { actor, action: 'sourcing.extended', entity: 'rfq', entityId: rfqId, data: { hours } });
  return { deadline };
}

/**
 * Stops asking: the RFQ moves to "compare" when at least one quote is in or the deadline has passed (otherwise `not_ready`, with the deadline). Unsent drafts to
 * partners are withdrawn. Comparing the quotes is Round 4; nothing is compared here.
 */
export async function closeSourcing(tx: Tx, actor: string, rfqId: string, opts: { now?: Date } = {}): Promise<{ stage: 'compare'; reason: 'quotes_in' | 'deadline'; quotes: number; withdrawn: number }> {
  const now = opts.now ?? new Date();
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  if (ctx.status !== 'open') throw new SourcingError('conflict', 'This RFQ is not open.');
  if (ctx.stage !== 'sourcing') throw new SourcingError('conflict', ctx.stage === 'compare' ? 'Sourcing is already closed.' : 'This RFQ is not asking partners.');
  const quotes = Number((await tx.query(`SELECT count(*) AS n FROM partner_quote WHERE rfq_id = $1 AND status = 'received'`, [rfqId])).rows[0].n);
  const passed = !!ctx.rfqDeadline && ctx.rfqDeadline <= now;
  if (!quotes && !passed) throw new SourcingError('not_ready', `No quote is in yet and the deadline (${ctx.rfqDeadline ? fmtDeadline(ctx.rfqDeadline, (await companyInfo(tx)).zone) : 'not set'}) has not passed. Wait, or extend the wait.`);
  const withdrawn = await withdrawPartnerDrafts(tx, rfqId, actor);
  await tx.query(`UPDATE rfq SET stage = 'compare', updated_at = now() WHERE id = $1`, [rfqId]);
  const reason = quotes ? 'quotes_in' : 'deadline';
  await addTimeline(tx, { rfqId, actor, kind: 'sourcing.closed', data: { reason, quotes, withdrawn } });
  await audit(tx, { actor, action: 'sourcing.closed', entity: 'rfq', entityId: rfqId, data: { reason, quotes } });
  return { stage: 'compare', reason, quotes, withdrawn };
}

