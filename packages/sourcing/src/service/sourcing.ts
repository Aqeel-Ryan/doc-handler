import type { Tx } from '@spot/db';
import { addTimeline, addWorkingHours, audit, footerOwner, stampFooter, assertNoPlaceholder } from '@spot/kernel';
import { assertCanStartPartnerRequests } from '@spot/intake/service';
import { withdrawPartnerDrafts } from './chase.ts';
import { alertAssignee, companyCalendar, companyInfo, loadRfqContext, loadRfqLanes, type LaneDetail, type RfqContext } from './context.ts';
import { assertNoCustomer } from './customer-guard.ts';
import { EMAIL_RE, SourcingError, clip } from './errors.ts';
import { neededCapabilities, orderByCapability, type Capability } from './capability.ts';
import { matchPartners, type MatchResult, type PartnerMatch } from './partners.ts';
import { fmtDeadline, partnerRequestMessage, toRequestInput, type RequestLane } from './request-text.ts';

/** For every lane of an RFQ: the partners that fit and the near misses (see matchPartners). Reads only; nothing is drafted. */
export async function suggestPartners(tx: Tx, rfqId: string): Promise<Array<MatchResult & { laneId: string; seq: number; needs: Capability[] }>> {
  const lanes = await loadRfqLanes(tx, rfqId);
  if (!lanes.length) throw new SourcingError('not_found', 'That RFQ could not be found.');
  const flags = (await tx.query(`SELECT reefer, dangerous_goods, out_of_gauge FROM rfq WHERE id = $1`, [rfqId])).rows[0] ?? {};
  const needs = neededCapabilities(flags, lanes.map((l) => l.equipment));
  // a request that needs a capability lists the partners that can (yes), then those not known, then those that cannot (no): nobody is hidden and nobody is ticked for the person
  return (await matchAllLanes(tx, lanes)).map((m) => ({ ...m, needs, matches: orderByCapability(m.matches, needs), nearMisses: orderByCapability(m.nearMisses, needs) }));
}

export interface StartSourcingResult {
  /** The drafts written now (nothing is sent). One per partner; `laneIds` are the lanes it asks about (both lanes on a two-lane RFQ when the partner covers both). */
  drafted: Array<{ messageId: string; partnerId: string; partnerName: string; laneIds: string[] }>;
  /** Partners that already had an open request for this RFQ: not asked twice. */
  alreadyDrafted: Array<{ partnerId: string; partnerName: string }>;
  /** Nobody covers the lane (and none was chosen by hand). */
  noPartners: boolean;
  /** The first lane's match (what a one-lane RFQ shows). */
  match: MatchResult;
  /** Every lane's match, in lane order. */
  matchByLane: Array<MatchResult & { laneId: string; seq: number }>;
  deadline: Date | null;
}

type PartnerInfo = Pick<PartnerMatch, 'partnerId' | 'name' | 'emails' | 'language'>;
const requestLane = (l: LaneDetail): RequestLane => ({ mode: l.mode, origin: { name: l.originName, locode: l.originLocode ?? '' }, destination: { name: l.destName, locode: l.destLocode ?? '' }, equipment: l.equipment });

/** Which lanes each partner covers: the partner is matched to a lane by mode and route. A partner chosen by hand that matches no lane is asked about every lane. */
function partnerLanes(lanes: LaneDetail[], matches: MatchResult[], extra: PartnerInfo[]): Map<string, { p: PartnerInfo; laneIds: string[] }> {
  const out = new Map<string, { p: PartnerInfo; laneIds: string[] }>();
  matches.forEach((m, n) => { for (const x of m.matches) (out.get(x.partnerId) ?? out.set(x.partnerId, { p: x, laneIds: [] }).get(x.partnerId)!).laneIds.push(lanes[n]!.id); });
  for (const p of extra) if (!out.has(p.partnerId)) out.set(p.partnerId, { p, laneIds: lanes.map((l) => l.id) });
  return out;
}

/** One draft per partner for the lanes it covers. Safe to repeat: a partner with an open request is skipped. */
async function draftForPartners(tx: Tx, actor: string, rfqId: string, ctx: RfqContext, lanes: LaneDetail[], plan: Map<string, { p: PartnerInfo; laneIds: string[] }>, deadline: Date, company: Awaited<ReturnType<typeof companyInfo>>) {
  const input = toRequestInput(ctx.facts);
  const finalLane = lanes[lanes.length - 1]!;
  const drafted: StartSourcingResult['drafted'] = [];
  const alreadyDrafted: StartSourcingResult['alreadyDrafted'] = [];
  for (const { p, laneIds } of plan.values()) {
    // the RFQ row is locked: two people pressing the button at once are taken one after the other, so this look cannot be beaten to the insert
    const open = (await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND partner_id = $2 AND kind = 'partner_request' AND status IN ('draft', 'sending', 'sent')`, [rfqId, p.partnerId])).rowCount;
    if (open) { alreadyDrafted.push({ partnerId: p.partnerId, partnerName: p.name }); continue; }
    const asked = lanes.filter((l) => laneIds.includes(l.id));
    const rl = asked.map(requestLane);
    const first = lanes[0]!;
    const join = lanes.length > 1 && first.destName ? { at: { name: first.destName, locode: first.destLocode ?? '' }, lane: asked.length > 1 ? 'both' as const : asked[0]?.id === first.id ? 1 as const : 2 as const } : undefined;
    const base = { ...input, lane: rl[0]!, partner: { name: p.name }, company: company.name, deadline, zone: company.zone, language: p.language, ...(join ? { join } : {}) };
    const m = partnerRequestMessage(asked.length > 1 ? { ...base, lanes: rl, finalDestination: { name: finalLane.destName, locode: finalLane.destLocode ?? '' } } : base);
    assertNoPlaceholder('a draft', [m.subject, m.body]);   // name shield (decision 28)
    const id = (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, in_reply_to, mailbox_id, partner_id, lane_id, lane_ids, created_by)
       VALUES (app_current_tenant(), $1, 'partner_request', 'partner', $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10) RETURNING id`,
      [rfqId, p.emails, m.subject, m.body, p.language, ctx.sourceMailboxId, p.partnerId, asked.length === 1 ? asked[0]!.id : null, asked.map((l) => l.id), actor])).rows[0].id as string;
    await stampFooter(tx, id, 'rfq.partner_request', await footerOwner(tx, actor, rfqId));   // the sender's own footer (their details and the company's, never the customer's), stored beside the words
    drafted.push({ messageId: id, partnerId: p.partnerId, partnerName: p.name, laneIds: asked.map((l) => l.id) });
  }
  return { drafted, alreadyDrafted };
}

async function chosenByHand(tx: Tx, partnerIds: string[]): Promise<PartnerInfo[]> {
  const ids = [...new Set(partnerIds)];
  const rows = (await tx.query(`SELECT id, name, emails, language, active FROM freight_partner WHERE id = ANY($1)`, [ids])).rows;
  if (rows.length !== ids.length) throw new SourcingError('not_found', 'One of the chosen partners could not be found.');
  const off = rows.find((r) => !r.active);
  if (off) throw new SourcingError('invalid', `${off.name} is switched off: switch it on first, or leave it out.`);
  return rows.map((r) => ({ partnerId: r.id, name: r.name, emails: r.emails, language: r.language }));
}

async function matchAllLanes(tx: Tx, lanes: LaneDetail[]): Promise<Array<MatchResult & { laneId: string; seq: number }>> {
  const out: Array<MatchResult & { laneId: string; seq: number }> = [];
  for (const l of lanes) out.push({ ...(await matchPartners(tx, { mode: l.mode, originLocode: l.originLocode, destLocode: l.destLocode, originText: l.originText, destText: l.destText })), laneId: l.id, seq: l.seq });
  return out;
}

/**
 * Prepares ONE rate-request draft per partner per RFQ, moves the RFQ to "sourcing" and starts the clock. The partners are those matched to ANY lane (by mode and route), or chosen by hand.
 * A partner that covers both lanes of a two-lane RFQ gets ONE request that lists both and asks for a rate per lane or a through rate; a partner that covers one lane is asked about that lane only.
 * Throws NotReady (from @spot/intake) first when the lanes, the places, the customer or a duplicate hold are not settled: nothing is drafted then.
 * Safe to run again: a partner with an open request is reported in alreadyDrafted and not asked twice; a later run picks up partners added since.
 * NOTHING IS SENT: the drafts wait for a person to review and press Send (Round 4).
 */
export async function startSourcing(tx: Tx, actor: string, rfqId: string, opts: { partnerIds?: string[]; now?: Date } = {}): Promise<StartSourcingResult> {
  await assertCanStartPartnerRequests(tx, rfqId);
  const now = opts.now ?? new Date();
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  if (ctx.status !== 'open') throw new SourcingError('conflict', ctx.status === 'paused' ? 'This RFQ is paused (the customer asked to cancel): nothing is sent to partners. Resume it first.' : 'This RFQ is closed, so partners are not asked.');
  const lanes = await loadRfqLanes(tx, rfqId);
  const matchByLane = await matchAllLanes(tx, lanes);
  const match: MatchResult = matchByLane[0]!;
  const company = await companyInfo(tx);
  const plan = partnerLanes(lanes, matchByLane, opts.partnerIds ? await chosenByHand(tx, opts.partnerIds) : []);
  if (opts.partnerIds) { const ids = new Set(opts.partnerIds); for (const k of [...plan.keys()]) if (!ids.has(k)) plan.delete(k); }

  if (!plan.size) {
    await addTimeline(tx, { rfqId, actor, kind: 'sourcing.no_partners', data: { problem: matchByLane.map((m) => m.problem).find(Boolean) ?? null, lanes: matchByLane.map((m) => `${m.lane.origin ?? '?'} -> ${m.lane.destination ?? '?'}`) } });
    return { drafted: [], alreadyDrafted: [], noPartners: true, match, matchByLane, deadline: ctx.rfqDeadline };
  }

  const deadline = ctx.rfqDeadline && ctx.rfqDeadline > now ? ctx.rfqDeadline : addWorkingHours(now, company.waitHours, await companyCalendar(tx));   // the wait counts in WORKING hours
  const { drafted, alreadyDrafted } = await draftForPartners(tx, actor, rfqId, ctx, lanes, plan, deadline, company);
  await tx.query(
    `UPDATE rfq SET stage = CASE WHEN stage IN ('new', 'sourcing', 'compare') THEN 'sourcing' ELSE stage END, sourcing_started_at = coalesce(sourcing_started_at, $2), rfq_deadline = $3, updated_at = now() WHERE id = $1`,
    [rfqId, now, deadline]);
  if (drafted.length) {
    const names = drafted.map((d) => d.partnerName);
    await addTimeline(tx, { rfqId, actor, kind: 'sourcing.started', data: { drafts: drafted.length, partners: names, already_drafted: alreadyDrafted.length, deadline: deadline.toISOString(), lanes: lanes.length } });
    await audit(tx, { actor, action: 'sourcing.started', entity: 'rfq', entityId: rfqId, data: { partners: names, deadline: deadline.toISOString() } });
    // quiet by default: the person who pressed the button is looking at the drafts; only drafts made by someone or something else wait on them
    if (actor !== `user:${ctx.assigneeId}`) await alertAssignee(tx, rfqId, ctx.assigneeId, 'draft_ready', `${ctx.reference}: ${drafted.length} partner request draft${drafted.length === 1 ? '' : 's'} ready to review. Replies are expected by ${fmtDeadline(deadline, company.zone)}.`);
  }
  return { drafted, alreadyDrafted, noPartners: false, match, matchByLane, deadline };
}

export interface ReviseResult {
  /** Unsent drafts that were set aside (superseded). */
  superseded: Array<{ messageId: string; partnerId: string; partnerName: string }>;
  /** The new drafts for the current lanes (nothing is sent). */
  drafted: StartSourcingResult['drafted'];
  /** Partners already asked about the old lanes: their requests were SENT, so they stay. A person decides whether to write to them again. */
  alreadyAskedAboutOldLanes: Array<{ partnerId: string; partnerName: string; messageId: string; laneIds: string[] }>;
}

/**
 * A lane was added or removed after partner requests exist. UNSENT drafts are superseded and drafted again for the current lanes (each partner covers the lanes it matches; a partner
 * chosen by hand keeps all lanes); a request already sent stays (the partner holds it) and is LISTED for the person. Drafts only: nothing is ever sent. With no partner request at all, nothing happens.
 */
export async function reviseRequests(tx: Tx, actor: string, rfqId: string, opts: { now?: Date } = {}): Promise<ReviseResult> {
  const out: ReviseResult = { superseded: [], drafted: [], alreadyAskedAboutOldLanes: [] };
  const ctx = await loadRfqContext(tx, rfqId, null, true);
  const rows = (await tx.query(
    `SELECT m.id, m.partner_id, m.status, m.lane_ids, m.lane_id, p.name FROM rfq_message m JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
     WHERE m.rfq_id = $1 AND m.kind = 'partner_request' AND m.status IN ('draft', 'sending', 'sent') ORDER BY m.created_at`, [rfqId])).rows;
  if (!rows.length) return out;
  const lanes = await loadRfqLanes(tx, rfqId);
  const current = new Set(lanes.map((l) => l.id));
  const laneIdsOf = (r: { lane_ids: string[] | null; lane_id: string | null }) => r.lane_ids ?? (r.lane_id ? [r.lane_id] : []);
  const drafts = rows.filter((r) => r.status === 'draft');
  for (const r of rows.filter((x) => x.status !== 'draft')) {
    const ids = laneIdsOf(r);
    const same = ids.length === lanes.length && ids.every((i) => current.has(i));
    if (!same && ids.length) out.alreadyAskedAboutOldLanes.push({ partnerId: r.partner_id, partnerName: r.name, messageId: r.id, laneIds: ids });
  }
  if (ctx.status !== 'open') return out;
  const matchByLane = await matchAllLanes(tx, lanes);
  const byHand: PartnerInfo[] = [];
  for (const d of drafts) {
    const r = (await tx.query(`SELECT id, name, emails, language FROM freight_partner WHERE id = $1 AND active`, [d.partner_id])).rows[0];
    if (r) byHand.push({ partnerId: r.id, name: r.name, emails: r.emails, language: r.language });
  }
  for (const d of drafts) {
    await tx.query(`UPDATE rfq_message SET status = 'superseded', updated_at = now() WHERE id = $1`, [d.id]);
    out.superseded.push({ messageId: d.id, partnerId: d.partner_id, partnerName: d.name });
  }
  if (!drafts.length) return out;
  const plan = partnerLanes(lanes, matchByLane, byHand);
  // only the partners whose draft was set aside are asked again: a partner already asked (sent) is not written to a second time here
  const redo = new Set(drafts.map((d) => d.partner_id as string));
  for (const k of [...plan.keys()]) if (!redo.has(k)) plan.delete(k);
  const company = await companyInfo(tx);
  const now = opts.now ?? new Date();
  const deadline = ctx.rfqDeadline && ctx.rfqDeadline > now ? ctx.rfqDeadline : addWorkingHours(now, company.waitHours, await companyCalendar(tx));
  out.drafted = (await draftForPartners(tx, actor, rfqId, ctx, lanes, plan, deadline, company)).drafted;
  await addTimeline(tx, { rfqId, actor, kind: 'sourcing.requests_revised', data: { superseded: out.superseded.length, drafted: out.drafted.length, already_asked: out.alreadyAskedAboutOldLanes.map((a) => a.partnerName) } });
  await audit(tx, { actor, action: 'sourcing.requests_revised', entity: 'rfq', entityId: rfqId, data: { superseded: out.superseded.length, drafted: out.drafted.length } });
  if (out.drafted.length && actor !== `user:${ctx.assigneeId}`) await alertAssignee(tx, rfqId, ctx.assigneeId, 'draft_ready', `${ctx.reference}: the lanes changed, so ${out.drafted.length} partner request draft${out.drafted.length === 1 ? ' was' : 's were'} written again. Please review them.`);
  return out;
}

const OPEN_KINDS = ['partner_request', 'partner_reminder', 'partner_followup'];

/**
 * A person edits a draft to a partner. Only while it is a draft. The recipients are the partner's own addresses unless `manual` is chosen on purpose (then the basis
 * is recorded as manual). The text is checked again: an edit that brings in the customer's name, contact, email, reference, the requester, or our margin is REFUSED.
 */
export async function editRequestDraft(tx: Tx, actor: string, messageId: string, edit: { subject?: string; body?: string; to?: string[]; manual?: boolean }, /** The RFQ whose access was checked: a draft of another RFQ is not found. */ rfqId?: string): Promise<{ id: string }> {
  const m = (await tx.query(
    `SELECT m.id, m.rfq_id, m.kind, m.status, m.subject, m.body, m.to_addrs, m.recipient_basis, p.emails AS partner_emails
     FROM rfq_message m LEFT JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id WHERE m.id = $1 FOR UPDATE OF m`, [messageId])).rows[0];
  if (!m || (rfqId && m.rfq_id !== rfqId) || !OPEN_KINDS.includes(m.kind)) throw new SourcingError('not_found', 'That draft could not be found.');
  if (m.status !== 'draft') throw new SourcingError('conflict', 'This message is no longer a draft: it cannot be edited.');
  const subject = edit.subject !== undefined ? clip(edit.subject.trim(), 300) : (m.subject as string);
  const body = edit.body !== undefined ? clip(edit.body, 20000) : (m.body as string);
  if (!subject) throw new SourcingError('invalid', 'The subject cannot be empty.');
  assertNoPlaceholder('a draft', [subject, body]);   // name shield (decision 28): an edit (or Aqeel's polish) never stores a placeholder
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
export async function discardRequestDraft(tx: Tx, actor: string, messageId: string, rfqId?: string): Promise<void> {
  const m = (await tx.query(`SELECT id, rfq_id, kind, status, partner_id FROM rfq_message WHERE id = $1 FOR UPDATE`, [messageId])).rows[0];
  if (!m || (rfqId && m.rfq_id !== rfqId) || !OPEN_KINDS.includes(m.kind)) throw new SourcingError('not_found', 'That draft could not be found.');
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
  const quotes = Number((await tx.query(`SELECT count(*) AS n FROM partner_quote WHERE rfq_id = $1 AND status = 'received' AND NOT needs_lane`, [rfqId])).rows[0].n);
  const unassigned = Number((await tx.query(`SELECT count(*) AS n FROM partner_quote WHERE rfq_id = $1 AND status = 'received' AND needs_lane`, [rfqId])).rows[0].n);
  const passed = !!ctx.rfqDeadline && ctx.rfqDeadline <= now;
  if (!quotes && !passed && unassigned) throw new SourcingError('not_ready', `${unassigned === 1 ? 'A quote is' : `${unassigned} quotes are`} waiting for a person to say which lane it prices. Do that first, or wait, or extend the wait.`);
  if (!quotes && !passed) throw new SourcingError('not_ready', `No quote is in yet and the deadline (${ctx.rfqDeadline ? fmtDeadline(ctx.rfqDeadline, (await companyInfo(tx)).zone) : 'not set'}) has not passed. Wait, or extend the wait.`);
  const withdrawn = await withdrawPartnerDrafts(tx, rfqId, actor);
  await tx.query(`UPDATE rfq SET stage = 'compare', updated_at = now() WHERE id = $1`, [rfqId]);
  const reason = quotes ? 'quotes_in' : 'deadline';
  await addTimeline(tx, { rfqId, actor, kind: 'sourcing.closed', data: { reason, quotes, withdrawn } });
  await audit(tx, { actor, action: 'sourcing.closed', entity: 'rfq', entityId: rfqId, data: { reason, quotes } });
  return { stage: 'compare', reason, quotes, withdrawn };
}

