import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { HANDOVER_OUTSIDE, shownCount, addTimeline, audit, canEditRfq, canPassOn, factsOf, invalidateFor, listAutoConfirmations, loadPortResolver, plainPlaceName, portModeOfLane, flagDuplicatesFor, recordFieldSources, rfqVisibleSql, timelineFor, type Viewer } from '@spot/kernel';
import { ColleagueError, mustBeInside, cardVisibleSql, addSecondLane, answerReview, claimRfq, copyFromRfq, repeatSources, RepeatError, confirmCustomerName, pickCustomer, PickError, createRfq, storeMailParties, LaneError, listReviews, NameError, passOnRfq, quotationSent, raiseCustomerLegReview, removeSecondLane, reopenReview, updateLane, pasteView, readerContext, releaseHold, RfqError, rfqReadiness, setReplyBasis, upsertQuestionsDraft, redoQuestionsLanguage, confirmImageRfq, currentImageValues, imageReadView, ImageRfqError, markImageRead, AddressError, confirmCustomerAddress, customerAddressView, noteGoodsEdit, answerCargoFlag, CargoFlagError, type CargoFlagAnswer , withReeferBoxFlag } from '@spot/intake/service';
import { assemble, IMAGE_EDITABLE_FIELDS, IMAGE_EVIDENCE_MAX, IMAGE_FIELDS, readParties, readPlainRequest, type Facts, type ImageField } from '@spot/intake';
import { makeReadEnquiryImages } from '@spot/vision';
import { loadMailAttachment } from './attachment-view.ts';
import { fakeVisionEnabled, fakeVisionReader } from './fake-vision.ts';
import { requestLang } from '../../common/lang.ts';
import { getRfqParties, PARTY_ROLES, SanctionsError, setRfqParties } from '@spot/sanctions/service';
import { QuotingError, runComparison } from '@spot/quoting/service';
import { reconcileApprovals } from '@spot/quoting/approval';
import { runWithUsage } from '@spot/llm';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { can, canEditCustomer } from '@spot/access';
import { claimIfUnassigned, peopleOf, viewerOf } from '../quotation/rfq-access.ts';
import { undoAutoAnswer } from './undo-auto.ts';
import { startSourcing } from '@spot/sourcing/service';
import { named } from '../review/named.ts';
import { READ_ONLY_CUSTOMER } from '../customers/customers.controller.ts';
import { acceptPlaces, imageSuggestions, nameSuggestion, noteAccepted, pickSuggestion, type SuggestionItem } from '../learning/suggestions.ts';

const PICK_CUSTOMER = z.object({ customerId: z.string().uuid(), contactId: z.string().uuid().optional() });
const NAME_BODY = z.object({ name: z.string().trim().min(1).max(200).optional() });
const RELEASE_BODY = z.object({ note: z.string().trim().min(3).max(300) });
/** The answers of "Check the request" (decision 23, merge 1): each present key is an explicit answer by the person; nothing is answered by default. */
const CHECK_REQUEST = z.object({
  customer: PICK_CUSTOMER.optional(),
  name: z.union([z.object({ confirm: z.literal(true) }).strict(), z.object({ correct: z.string().trim().min(1).max(200) }).strict()]).optional(),
  address: z.object({ confirm: z.literal(true) }).strict().optional(),
  image: z.object({ confirm: z.literal(true), fields: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).optional() }).strict().optional(),
  release: RELEASE_BODY.strict().optional(),
  /**
   * Round 5.0: the answers to an open dangerous-goods or temperature check (the model and the rules did not agree; partners are not asked until it is answered). `dangerousGoods`: yes or no.
   * `reefer`: no, or yes WITH the temperature (a figure in `min` and/or `max`, in C or F).
   */
  cargo: z.object({
    dangerousGoods: z.boolean().optional(),
    reefer: z.union([
      z.object({ yes: z.literal(false) }).strict(),
      z.object({ yes: z.literal(true), min: z.number().nullable(), max: z.number().nullable(), unit: z.enum(['C', 'F']) }).strict(),
    ]).optional(),
  }).strict().optional(),
  /**
   * The screen's own button accepts what the screen SHOWED as recommended (decision 46): no confirm click per field. The server applies only what it recorded as shown to this person (a value never shown is never applied,
   * whatever this says), and an answer given above for the same thing wins. Editing a recommended value is an answer of the person and a correction of what was learned.
   */
  accept: z.literal(true).optional(),
  /** The recommended fields the person took into their own hands with Edit (their targets): the button does not accept a recommendation for them. */
  edited: z.array(z.string().max(80)).max(20).optional(),
  confirm: z.literal(true).optional(),
  /** Legacy combined check and draft action: makes the drafts (nothing is sent). */
  start: z.object({ partnerIds: z.array(z.string().uuid()).max(100).optional() }).strict().optional(),
}).strict();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'] as const;
const modeOf = (m: string) => (m === 'AIR' ? 'air' : m === 'FTL' || m === 'LTL' ? 'road' : 'sea') as 'air' | 'road' | 'sea';
const CODE = z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/);

/** What the board says about an RFQ in plain words and a tone: amber = the coordinator has something to do, blue = waiting. */
export function statusOf(r: { stage: string; status: string }): { label: string; tone: 'need' | 'wait' | 'ok' | 'neutral' } {
  if (r.status === 'paused') return { label: 'Paused', tone: 'wait' };
  if (r.status === 'won') return { label: 'Won', tone: 'ok' };
  if (r.status === 'lost') return { label: 'Lost', tone: 'neutral' };
  if (r.status === 'expired') return { label: 'Expired', tone: 'neutral' };
  if (r.status === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  if (r.stage === 'new') return { label: 'To check', tone: 'need' };
  if (r.stage === 'sourcing') return { label: 'Getting partner prices', tone: 'wait' };
  if (r.stage === 'compare') return { label: 'Compare the prices', tone: 'need' };
  if (r.stage === 'quote') return { label: 'Quote the customer', tone: 'need' };
  if (r.stage === 'awaiting') return { label: 'Waiting for the customer', tone: 'wait' };
  return { label: 'Closed', tone: 'neutral' };
}

/** How the RFQ arrived, as a kind and the name that goes with it: the web writes the sentence in the person's language. */
export function arrivedOf(r: { source: string; assigned_how: string | null; requested_by_name: string | null; requested_by_email: string | null; forwarded_by_email: string | null; creator_name: string | null }): { kind: string; by: string | null } {
  if (r.assigned_how === 'allotted') return { kind: 'allotted', by: r.requested_by_name ?? r.requested_by_email ?? r.forwarded_by_email };
  if (r.forwarded_by_email) return { kind: 'forwarded', by: r.forwarded_by_email };
  if (r.source === 'inside_mail' && (r.requested_by_name || r.requested_by_email)) return { kind: 'requested', by: r.requested_by_name ?? r.requested_by_email };
  if (r.source === 'common_mailbox') return { kind: 'common_mailbox', by: null };
  if (r.source === 'own_mailbox') return { kind: 'own_mailbox', by: null };
  return { kind: 'created', by: r.creator_name };
}

// ── request shapes (lenient where the web sends text: numbers as strings, pieces as lines, the short transshipment words) ──
const num = z.preprocess((v) => (v === '' || v === null ? null : typeof v === 'string' ? Number(v) : v), z.number().min(0).nullable().optional());
const text = (n: number) => z.string().trim().max(n).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/).transform((s) => s.slice(0, 10)).nullable().optional();
const pieces = z.union([z.array(z.unknown()).max(200), z.string().max(4000).transform((s) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean))]).optional();
const pref = z.enum(['direct_only', 'acceptable', 'via_hub', 'direct', 'via']).transform((p) => (p === 'direct' ? 'direct_only' : p === 'via' ? 'via_hub' : p)).optional();
const laneSchema = z.object({
  mode: z.enum(MODES), originText: text(200), originLocode: CODE.nullable().optional(), destText: text(200), destLocode: CODE.nullable().optional(),
  equipment: z.record(z.string(), z.unknown()).optional(),
});
const cargoShape = {
  goods: text(2000), weightKg: num, volumeCbm: num, pieces, dangerousGoods: z.boolean().optional(), reefer: z.boolean().optional(), outOfGauge: z.boolean().optional(),
  incoterm: z.preprocess((v) => (v === '' ? null : v), z.enum(INCOTERMS).nullable().optional()), customerRole: z.enum(['buyer', 'seller']).nullable().optional(),
  readyDate: isoDate, neededBy: isoDate, transshipmentPref: pref, viaHub: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(200).nullable().optional()),
};
const partyIn = z.object({ name: z.string().trim().max(200), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable().optional(), addressText: z.string().trim().max(300).nullable().optional() });
/** PUT /rfqs/:id/parties: a role left out is not touched; null (or an empty name) clears it. */
const partiesBody = z.object({ consignee: partyIn.nullable().optional(), shipper: partyIn.nullable().optional(), notify: partyIn.nullable().optional() }).strict();
const createSchema = z.object({
  parties: z.object({ consignee: partyIn.extend({ fromMail: z.boolean().optional() }).nullable().optional(), shipper: partyIn.extend({ fromMail: z.boolean().optional() }).nullable().optional(), notify: partyIn.extend({ fromMail: z.boolean().optional() }).nullable().optional() }).optional(),
  possibleSecondLeg: z.object({ evidence: z.string().trim().min(1).max(300) }).nullable().optional(),
  /** The second lane the paste reader made from the customer's words (decision 7), as the person left it on the form. */
  secondLane: laneSchema.nullable().optional(),
  /** Set when the RFQ was made from the "Read an image" page: every field read from the image is flagged until a person confirms it. */
  imageRead: z.object({ fields: z.record(z.string(), z.object({ evidence: z.string().trim().min(1).max(2000), attachmentId: z.string().trim().max(200).nullable().optional(), filename: z.string().trim().max(200).nullable().optional() })) }).optional(),
  customer: z.object({ id: z.string().uuid().optional(), name: z.string().trim().max(200).optional(), email: z.string().trim().toLowerCase().email().optional(), contactName: z.string().trim().max(120).optional() }).optional(),
  lane: laneSchema, source: z.enum(['form', 'paste']).default('form'), cargo: z.object(cargoShape).partial().optional(), incoterm: cargoShape.incoterm,
  /** The addresses the paste reader found inside an instruction ("send ... to", "cc", "أرسل"): kept as "mentioned in the text, not used", never as the customer's. */
  mentionedEmails: z.array(z.string().trim().toLowerCase().email()).max(10).optional(),
});
const patchSchema = z.object({ lane: laneSchema.partial().optional(), alsoUpdateNext: z.boolean().optional(), ...cargoShape }).strict();
/** One file as the web sends it: base64 (never a file path or URL). */
const imageFile = z.object({ filename: z.string().trim().min(1).max(200), mime: z.string().trim().max(100).optional(), base64: z.string().min(4) });
const readImageSchema = z.object({ files: z.array(imageFile).min(1).max(12) });
/** POST /rfqs/:id/confirm-image: the fields a person corrected (name: new value); left out = confirmed as read. */
const confirmImageSchema = z.object({ fields: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).optional() }).strict();
const addLaneSchema = z.object({ mode: z.enum(MODES), originText: text(200), originLocode: CODE.nullable().optional(), destText: text(200), destLocode: CODE.nullable().optional(), equipment: z.record(z.string(), z.unknown()).optional(), alsoUpdateFirst: z.boolean().optional() });
const patchLaneSchema = z.object({ mode: z.enum(MODES).optional(), originText: text(200), originLocode: CODE.nullable().optional(), destText: text(200), destLocode: CODE.nullable().optional(), equipment: z.record(z.string(), z.unknown()).optional(), alsoUpdateNext: z.boolean().optional() }).strict();
/** The camelCase keys the first lane's equipment is stored under. */
const EQUIPMENT_KEY: Partial<Record<ImageField, string>> = { container_type: 'containerType', container_count: 'count', trucks: 'trucks', pallets: 'pallets' };
/**
 * What a person corrected on the "Confirm these fields" panel, as an RFQ edit body (so the same validation as PATCH /rfqs/:id applies) and the parties to set. A value of '' / null clears the field.
 * Only the fields that read from an image and may be edited are accepted (422 otherwise).
 */
function editFromImageFields(fields: Record<string, string | number | boolean | null>, laneEquipment: Record<string, unknown>): { patch: Record<string, unknown>; parties: Record<string, { name: string } | null>; names: ImageField[] } {
  const patch: Record<string, unknown> = {};
  const lane: Record<string, unknown> = {};
  const equipment: Record<string, unknown> = { ...laneEquipment };
  let equipmentTouched = false;
  const parties: Record<string, { name: string } | null> = {};
  const names: ImageField[] = [];
  const blank = (v: unknown) => v === '' || v === null || v === undefined;
  for (const [name, v] of Object.entries(fields)) {
    if (!(IMAGE_EDITABLE_FIELDS as readonly string[]).includes(name)) throw new Coded(422, 'not_editable', 'That field cannot be changed here.', { field: name });
    const f = name as ImageField;
    names.push(f);
    const text = typeof v === 'string' ? v.trim() : v;
    if (f === 'mode') lane.mode = text;
    else if (f === 'origin') lane.originText = blank(text) ? null : text;
    else if (f === 'destination') lane.destText = blank(text) ? null : text;
    else if (EQUIPMENT_KEY[f]) { const k = EQUIPMENT_KEY[f]!; equipmentTouched = true; if (blank(text) || text === 0) delete equipment[k]; else equipment[k] = f === 'container_type' ? String(text).toUpperCase() : Number(text); }
    else if (f === 'goods') patch.goods = blank(text) ? null : text;
    else if (f === 'weight_kg') patch.weightKg = blank(text) ? null : text;
    else if (f === 'volume_cbm') patch.volumeCbm = blank(text) ? null : text;
    else if (f === 'incoterm') patch.incoterm = blank(text) ? null : String(text).toUpperCase();
    else if (f === 'ready_date') patch.readyDate = blank(text) ? null : text;
    else if (f === 'needed_by') patch.neededBy = blank(text) ? null : text;
    else if (f === 'dangerous_goods') patch.dangerousGoods = text === true || text === 'true';
    else if (f === 'reefer') patch.reefer = text === true || text === 'true';
    else if (f === 'consignee' || f === 'shipper' || f === 'notify') parties[f] = blank(text) ? null : { name: String(text) };
  }
  if (equipmentTouched) lane.equipment = equipment;
  if (Object.keys(lane).length) patch.lane = lane;
  return { patch, parties, names };
}

/** A lane or review problem as the API's one error shape: refused after a quotation was sent (409), a lane that does not join or a place in doubt (422). */
const laneHttp = (e: unknown): never => {
  if (e instanceof LaneError) {
    const status = e.code === 'not_found' ? 404 : e.code === 'quotation_sent' || e.code === 'closed' || e.code === 'review_state' || e.code === 'no_second_lane' ? 409 : 422;
    throw new Coded(status, e.code === 'quotation_sent' ? 'quotation_sent' : e.code, e.message, e.extra);
  }
  throw e;
};

@Controller('rfqs')
export class RfqsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private viewer(req: AuthedRequest): Viewer { return viewerOf(req); }
  /** Starting an RFQ, reading a pasted text or an image, claiming, passing on: the work of a coordinator (an Owner marked also a coordinator included). */
  private mustWork(req: AuthedRequest) { if (!can(req.session, 'rfq.work')) throw forbidden('You cannot work RFQs.'); }

  /** One RFQ the person may see, or 404 (never 403). */
  private async visible(req: AuthedRequest, tx: Tx, id: string) {
    if (!UUID.test(id)) throw notFound();
    const v = this.viewer(req);
    const r = (await tx.query(`SELECT r.*, to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, to_char(r.needed_by, 'YYYY-MM-DD') AS needed_by
      FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0];
    if (!r) throw notFound();
    return r as Record<string, any>;
  }

  private editable(req: AuthedRequest, r: Record<string, any>): boolean {
    return canEditRfq(viewerOf(req), peopleOf(r));
  }
  private mustEdit(req: AuthedRequest, r: Record<string, any>) { if (!this.editable(req, r)) throw forbidden('This RFQ is not yours to change.'); }

  /** A place code is accepted only when the UN/LOCODE table holds it. */
  private async checkPlaces(tx: Tx, codes: Array<string | null | undefined>) {
    for (const c of codes) {
      if (c && !(await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [c])).rowCount) throw new Coded(422, 'unknown_place', `${c} is not a place in the UN/LOCODE table.`);
    }
  }

  /**
   * "Via a named hub": a name or a code. A code that is in the UN/LOCODE table stands; anything else goes through the same place resolver as the origin and the destination
   * (the sea ports for FCL and LCL, else the lane's own mode). The resolver never guesses: an unknown or ambiguous name is refused (422) with the suggestions, so a person picks the place.
   * Empty clears it (null).
   */
  private async resolveHub(tx: Tx, written: string | null | undefined, laneMode: (typeof MODES)[number]): Promise<string | null | undefined> {
    if (written === undefined || written === null) return written;
    const text = written.trim();
    if (!text) return null;
    const asCode = text.toUpperCase();
    if (CODE.safeParse(asCode).success && (await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [asCode])).rowCount) return asCode;
    const x = (await loadPortResolver(tx)).resolve(text, null, portModeOfLane(laneMode));
    if (x.status === 'known') return x.code;
    throw new Coded(422, 'unknown_place', 'Pick the place from the list.', { field: 'viaHub', text, suggestions: x.status === 'uncertain' ? x.suggestions : [] });
  }

  private hubNeeded(pref: string | undefined | null, hub: string | null | undefined) {
    if (pref === 'via_hub' && !hub) throw new Coded(422, 'hub_needed', 'Name the hub, or choose another transshipment option.');
  }

  @Get()
  async list(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('tab') tab?: string, @Query('limit') limitRaw?: string, @Query('category') category?: string, @Query('page') pageRaw?: string) {
    // the newest 200 by default; a caller that needs more (a test that reads every RFQ it may see) asks up to 1000. Visibility is the same.
    const limit = limitRaw && /^\d{1,4}$/.test(limitRaw) ? Math.min(Math.max(Number(limitRaw), 1), 1000) : 200;
    const categories: Record<string, string[]> = { ongoing: ['open', 'paused'], success: ['won'], rejected: ['lost', 'cancelled', 'expired'] };
    const statuses = category && Object.hasOwn(categories, category) ? categories[category] : undefined;
    if (category !== undefined && !statuses) throw new Coded(400, 'invalid', 'That RFQ category does not exist.');
    const page = pageRaw && /^\d{1,6}$/.test(pageRaw) ? Math.max(1, Number(pageRaw)) : 1;
    const paged = !!statuses || (scope === 'passed' && pageRaw !== undefined);
    // there is no "all RFQs": the scope is mine, unassigned or passed on by me (or none: what this person may see); a manager's list is their coordinators' RFQs, read only
    if (scope !== undefined && scope !== '' && scope !== 'mine' && scope !== 'unassigned' && scope !== 'passed') throw new Coded(400, 'invalid', 'The scope is mine, unassigned or passed.');
    if (!can(req.session, 'rfq.view') && !can(req.session, 'rfq.view_managed')) throw forbidden('You do not see RFQs.');
    const managed = !can(req.session, 'rfq.view');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const vis = rfqVisibleSql(this.viewer(req), 1);
      const me = req.session.id;
      // Open and paused RFQs, and the ones that CLOSED AS EXPIRED in the last 14 days: the expiry has no alert (docs/records/ALERTS-QUIET.md), so it is shown here as the state "Expired".
      // "Passed on by me" (decision 38, round 2.3): the person's OWN RFQs after hand-over, at the moment they chose (rfq.passed_on_at). A list scope and a flag, not a reassignment: the person still holds them and
      // can edit them. They include the WON ones (closed), the last 90 days, newest first, and they are not in "Mine" any more. (The earlier meaning, an RFQ handed to another coordinator, is gone.)
      const where = statuses ? [vis, 'r.status = ANY($2::text[])'] : scope === 'passed'
        ? [vis, `r.assignee_id = $1::uuid AND r.passed_on_at IS NOT NULL AND r.passed_on_at > now() - interval '90 days'`]
        : [vis, `(r.status IN ('open', 'paused') OR (r.status = 'expired' AND r.closed_at > now() - interval '14 days') OR (r.status = 'won' AND r.passed_on_at IS NULL AND r.won_at > now() - interval '90 days'))`];   // a WON RFQ that is not yet passed on stays reachable (its Booking card): it shows as Won in Mine, Unassigned and the default list until it moves to Passed on by me
      if (scope === 'mine') where.push(`r.assignee_id = $1::uuid AND r.passed_on_at IS NULL`);
      else if (scope === 'unassigned') where.push(`r.assignee_id IS NULL`);
      if (tab !== 'all' && !managed) where.push(`(r.assignee_id IS NULL OR r.assignee_id = $1::uuid)`);
      // a manager signing in while the Managers switch is off sees nothing but that it is off
      const managersOff = managed && !(await tx.query(`SELECT managers_enabled FROM company_setting`)).rows[0]?.managers_enabled;
      const rows = managersOff ? [] : (await tx.query(
        `SELECT r.id, r.reference, r.stage, r.status, r.assignee_id, r.assigned_how, r.source, r.requested_by_name, r.requested_by_email, r.forwarded_by_email, r.updated_at,
                r.customer_name_read, c.name AS customer_name, u.display_name AS assignee_name, cu.display_name AS creator_name,
                (SELECT l.mode FROM rfq_lane l WHERE l.rfq_id = r.id ORDER BY l.seq LIMIT 1) AS mode,
                (r.image_read_fields <> '{}'::jsonb AND r.image_confirmed_at IS NULL) AS image_unconfirmed,
                EXISTS (SELECT 1 FROM approval_request ap WHERE ap.rfq_id = r.id AND ap.status = 'pending' AND ap.manager_id = $1::uuid) AS waiting_for_me,
                (EXISTS (SELECT 1 FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AND NOT EXISTS (SELECT 1 FROM customer_quote cq WHERE cq.rfq_id = r.id AND (cq.status = 'accepted' OR (cq.status = 'sent' AND r.revision_opened_at IS NULL)))) AS review_open,
                (SELECT string_agg(coalesce(l.origin_locode, l.origin_text || '?', '?') || ' > ' || coalesce(l.dest_locode, l.dest_text || '?', '?'), ', ' ORDER BY l.seq) FROM rfq_lane l WHERE l.rfq_id = r.id) AS lane
         FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
                    LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id
                    LEFT JOIN app_user cu ON cu.id = r.created_by_id AND cu.tenant_id = r.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC, r.id DESC LIMIT ${paged ? limit + 1 : limit} OFFSET ${paged ? (page - 1) * limit : 0}`, statuses ? [me, statuses] : [me])).rows;
      const n = async (extra: string) => Number((await tx.query(`SELECT count(*)::int AS n FROM rfq r WHERE ${vis} AND r.status IN ('open','paused') ${extra}`, [me])).rows[0].n);
      const items = rows.slice(0, limit).map((r) => {
        const s = statusOf(r);
        return {
          id: r.id, reference: r.reference, customer: r.customer_name ?? r.customer_name_read, lane: r.lane, mode: r.mode, status: s.label, statusTone: s.tone,
          reviewOpen: r.review_open === true, imageUnconfirmed: r.image_unconfirmed === true, ...(managed ? { waitingForMyApproval: r.waiting_for_me === true } : {}), assignee: r.assignee_name ?? null, assigneeId: r.assignee_id, howArrived: arrivedOf(r), canClaim: r.assignee_id === null && r.status !== 'expired', updatedAt: r.updated_at,
        };
      });
      const needPerson = managed ? 0 : Number((await tx.query(`SELECT count(*)::int AS n FROM triage_item t WHERE state = 'open' AND t.kind = 'processing_failed' AND ${cardVisibleSql('t', 1)}`, [me])).rows[0].n);
      return {
        items, ...(paged ? { hasMore: rows.length > limit } : {}), ...(managersOff ? { managersOff: true } : {}),
        counts: { mine: await n(`AND r.assignee_id = $1::uuid AND r.passed_on_at IS NULL`), passed: Number((await tx.query(`SELECT count(*)::int AS n FROM rfq r WHERE ${vis} AND r.assignee_id = $1::uuid AND r.passed_on_at IS NOT NULL AND r.passed_on_at > now() - interval '90 days'`, [me])).rows[0].n), unassigned: await n(`AND r.assignee_id IS NULL`), seen: await n(''), todo: await n(`AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid)`) },
        banners: { unassigned: await n(`AND r.assignee_id IS NULL`), needPerson, reviewsOpen: await n(`AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid) AND EXISTS (SELECT 1 FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AND NOT EXISTS (SELECT 1 FROM customer_quote cq WHERE cq.rfq_id = r.id AND (cq.status = 'accepted' OR (cq.status = 'sent' AND r.revision_opened_at IS NULL)))`) },
      };
    });
  }

  /** The paste box: reads text pasted from WhatsApp, a phone note or an email. Nothing is stored; the model is asked only for what the rules cannot read. */
  @Post('read-text') @HttpCode(200)
  async readText(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.mustWork(req);
    const { text } = parse(z.object({ text: z.string().trim().min(3).max(20000) }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const c = await readerContext(tx);
      const pr = await runWithUsage({ tenantId: req.tenantId }, () => readPlainRequest({ from: null, fromName: null, subject: '', body: text }, { reader: this.deps.reader ?? null, resolver: c.resolver, companyCountry: c.companyCountry, volumetricDivisor: c.volumetricDivisor, today: this.deps.now(), isInsideAddress: c.isInside }));
      return { read: { ...pasteView(pr), ...(() => { const p = readParties(text); return { parties: p.parties, partyNotes: p.notes }; })() } };
    });
  }

  /**
   * "Read an image": a scan or a photo of a customer's request (up to 5 images or 10 PDF pages, 5 MB each; the company's daily image cap, shared with partner reads, applies). Returns the fields read with
   * the sentence the model transcribed for each, for the person to check and create the RFQ from. Nothing is stored here: the person creates the RFQ (POST /rfqs with imageRead) and it is flagged.
   * Over the cap, off, or unreadable: a plain message (status 'capped' / 'unreadable'); the New RFQ form stays open for typing it by hand.
   */
  @Post('read-image') @HttpCode(200)
  async readImage(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.mustWork(req);
    const b = parse(readImageSchema, body, 'Choose the images (up to 5) or one scanned PDF to read.');
    const files = b.files.map((f, i) => {
      const clean = f.base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) throw new Coded(400, 'invalid', 'One of the files could not be read: send it again.');
      return { id: f.filename || String(i + 1), filename: f.filename, mime: f.mime ?? '', bytes: new Uint8Array(Buffer.from(clean, 'base64')) };
    });
    const reader = fakeVisionEnabled() ? fakeVisionReader() : this.deps.reader ?? null;
    const lang = requestLang(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const now = this.deps.now();
      const out = await runWithUsage({ tenantId: req.tenantId }, () => makeReadEnquiryImages(reader, lang)(tx, files, { today: now }, { now }));
      const base = { files: out.files.map((f) => ({ id: f.id, filename: f.filename, status: f.status, reason: f.reason })) };
      if (out.kind === 'capped') return { status: 'capped' as const, message: out.message, ...base };
      if (out.kind === 'unreadable') return { status: 'unreadable' as const, message: out.reason, ...base };
      if (out.kind === 'none') return { status: 'none' as const, message: 'There is no image or scanned page to read.', ...base };
      const c = await readerContext(tx);
      const facts: Facts = { fromModel: new Set(Object.keys(out.read.facts)), assumptions: [], routeFound: false, ...out.read.facts };
      const enquiry = assemble(facts, out.read.evidenceText, null, { reader: null, resolver: c.resolver, companyCountry: c.companyCountry, today: now, volumetricDivisor: c.volumetricDivisor }, { readBy: 'model', confidence: 'unsure', modelFailed: false });
      const view = pasteView({ customerName: out.read.facts.customerName ?? null, contactName: null, contactEmail: null, mentionedEmails: [], enquiry, readBy: 'model', modelFailed: false });
      return {
        status: 'read' as const, ...base, notes: out.notes,
        read: { ...view, parties: out.read.parties, partyNotes: [], imageRead: { fields: out.read.fields.map((f) => ({ name: f.name, value: f.value, evidence: f.evidence, attachmentId: f.attachmentId, filename: f.filename })) } },
      };
    });
  }

  @Post() @HttpCode(201) @ViaAqeel('create_rfq')
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.mustWork(req);
    const b = parse(createSchema, body);
    const cargo = b.cargo ?? {};
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const viaHub = await this.resolveHub(tx, cargo.viaHub, b.lane.mode);
      this.hubNeeded(cargo.transshipmentPref, viaHub);
      await this.checkPlaces(tx, [b.lane.originLocode, b.lane.destLocode]);
      let customerId: string | null = null, contactId: string | null = null, nameRead: string | null = null;
      const c = b.customer;
      const contactFor = async (cid: string) => {
        if (!c?.email) return null;
        const k = (await tx.query(`SELECT id FROM customer_contact WHERE customer_id = $1 AND email = $2`, [cid, c.email])).rows[0];
        if (k) return k.id as string;
        // the sender of a new RFQ is recorded as a contact (part of making the RFQ, which anyone may do), audited as every customer change is
        const made = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, created_by, source) VALUES (app_current_tenant(), $1, $2, $3, $4, 'typed') RETURNING id`, [cid, c.contactName || c.email, c.email, req.actor])).rows[0].id as string;
        await audit(tx, { actor: req.actor, action: 'customer.contact_added', entity: 'customer', entityId: cid, data: { contactId: made, name: c.contactName || c.email, email: c.email, via: 'new_rfq' } });
        return made;
      };
      if (c?.id) {
        const cust = (await tx.query(`SELECT id FROM customer WHERE id = $1`, [c.id])).rows[0];
        if (!cust) throw new Coded(422, 'unknown_customer', 'That customer could not be found.');
        customerId = cust.id; contactId = await contactFor(cust.id);
      } else if (c?.name) {
        const norm = c.name.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim();
        const same = (await tx.query(`SELECT id FROM customer WHERE name_norm = $1`, [norm])).rows;
        if (same.length === 1) customerId = same[0].id;
        else if (same.length === 0 && c.email) {
          customerId = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, created_by) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [c.name, norm, req.actor])).rows[0].id as string;
          await flagDuplicatesFor(tx, 'customer', customerId);
          await audit(tx, { actor: req.actor, action: 'customer.created', entity: 'customer', entityId: customerId, data: { name: c.name } });
        } else nameRead = c.name;   // several matches, or no email: held until a person picks
        if (customerId) contactId = await contactFor(customerId);
      }
      const incoterm = b.incoterm ?? cargo.incoterm ?? null;
      const { id, reference } = await createRfq(tx, {
        source: b.source, actor: req.actor, createdById: req.session.id, customerId, contactId, customerEmail: c?.email ?? null, customerNameRead: nameRead,
        // pasted or typed: "address not confirmed" until a person confirms it on the RFQ page (only a verified sender of a mail is confirmed by itself)
        customerEmailSource: b.source === 'paste' ? 'pasted' : 'typed', mentionedEmails: b.mentionedEmails ?? [],
        customerPickNeeded: !customerId && (c?.name || c?.email) ? 'customer' : null,
        goods: cargo.goods ?? null, weightKg: cargo.weightKg ?? null, volumeCbm: cargo.volumeCbm ?? null, pieces: cargo.pieces ?? [], dangerousGoods: cargo.dangerousGoods, reefer: cargo.reefer, outOfGauge: cargo.outOfGauge,
        incoterm, customerRole: cargo.customerRole, readyDate: cargo.readyDate ?? null, neededBy: cargo.neededBy ?? null, transshipmentPref: cargo.transshipmentPref, viaHubLocode: viaHub ?? null,
        lane: { mode: b.lane.mode, originText: b.lane.originText ?? null, originLocode: b.lane.originLocode ?? null, destText: b.lane.destText ?? null, destLocode: b.lane.destLocode ?? null, equipment: b.lane.equipment ?? {} },
        secondLane: b.secondLane ? { mode: b.secondLane.mode, originText: b.secondLane.originText ?? null, originLocode: b.secondLane.originLocode ?? null, destText: b.secondLane.destText ?? null, destLocode: b.secondLane.destLocode ?? null, equipment: b.secondLane.equipment ?? {} } : null,
        assignment: { assigneeId: req.session.id, how: null, note: null },
        fieldSource: { how: b.source === 'paste' ? 'confirmed_by_person' : 'typed' },   // a pasted request was read and then submitted by the person; a form was typed
      });
      if (b.possibleSecondLeg?.evidence && !b.secondLane) await raiseCustomerLegReview(tx, id, b.possibleSecondLeg.evidence, req.actor);   // reported by the paste reader: one review, never a lane
      if (b.parties) {   // the consignee, shipper and notify party: the ones the paste reader found (fromMail) are kept as read; the ones a person typed or changed are a person's
        const mine: Record<string, { name: string; country?: string | null; addressText?: string | null } | null> = {};
        const fromMail: Array<{ role: (typeof PARTY_ROLES)[number]; name: string }> = [];
        for (const role of PARTY_ROLES) {
          const p = b.parties[role];
          if (!p || !p.name) continue;
          if (p.fromMail && !p.country && !p.addressText) fromMail.push({ role, name: p.name }); else mine[role] = { name: p.name, country: p.country ?? null, addressText: p.addressText ?? null };
        }
        if (fromMail.length) await storeMailParties(tx, id, fromMail, req.actor);
        if (Object.keys(mine).length) await setRfqParties(tx, req.actor, id, mine).catch((e) => { if (e instanceof SanctionsError) throw new Coded(422, e.code, e.message); throw e; });
      }
      if (b.imageRead) {   // made from the "Read an image" page: flagged until a person confirms the fields
        const fields = Object.entries(b.imageRead.fields).filter(([n]) => (IMAGE_FIELDS as readonly string[]).includes(n)).map(([n, f]) => ({ name: n as ImageField, value: '', evidence: f.evidence.slice(0, IMAGE_EVIDENCE_MAX), attachmentId: f.attachmentId ?? null, filename: f.filename ?? null }));
        await markImageRead(tx, id, fields, req.actor);
      }
      return { id, reference };
    });
  }

  /** The consignee, shipper and notify party named on the shipment (all optional). */
  @Get(':id/parties')
  async parties(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      return { parties: await getRfqParties(tx, id), canEdit: this.editable(req, r) };
    });
  }

  /** Sets, changes or clears the parties given and screens the RFQ again. 404 when the RFQ is not visible, 403 when it is not the person's to change. */
  @Put(':id/parties')
  async putParties(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(partiesBody, body, 'A party needs a name; a country is the two-letter code.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      try {
        const out = await setRfqParties(tx, req.actor, id, b);
        return { parties: out.parties, changed: out.changed, screening: out.screen ? { result: out.screen.result, open: out.screen.open, newHits: out.screen.newHits } : null };
      } catch (e) { if (e instanceof SanctionsError) throw new Coded(e.code === 'not_found' ? 404 : 422, e.code, e.message); throw e; }
    });
  }

  @Get(':id')
  async one(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      const nm = new Map((await tx.query(`SELECT id, display_name FROM app_user WHERE id = ANY($1::uuid[])`, [[r.assignee_id, r.created_by_id, r.customer_email_confirmed_by].filter(Boolean)])).rows.map((u) => [u.id as string, u.display_name as string]));
      const custRow = r.customer_id ? (await tx.query(`SELECT id, name, name_confirmed, name_source FROM customer WHERE id = $1`, [r.customer_id])).rows[0] : null;
      const cust = custRow ? { id: custRow.id, name: custRow.name, nameConfirmed: custRow.name_confirmed, nameSource: custRow.name_source } : null;
      const readiness = await rfqReadiness(tx, id);
      const reviews = await listReviews(tx, id);
      const contact = r.contact_id ? (await tx.query(`SELECT id, name, email FROM customer_contact WHERE id = $1`, [r.contact_id])).rows[0] : null;
      const resolver = await loadPortResolver(tx);
      const placeOf = (written: string | null, code: string | null, mode: string) => {
        if (code) return { text: written, locode: code, name: plainPlaceName(resolver.ref(code)?.name ?? code), status: 'known' as const };
        if (!written) return { text: null, locode: null, name: null, status: 'empty' as const };
        const x = resolver.resolve(written, null, modeOf(mode));
        if (x.status === 'known') return { text: written, locode: null, name: plainPlaceName(x.name), status: 'uncertain' as const, suggestions: [{ code: x.code, name: plainPlaceName(x.name), country: x.country, score: 1, ...(x.assumed ? { assumed: x.assumed } : {}) }] };
        return { text: written, locode: null, name: null, status: 'uncertain' as const, suggestions: x.status === 'uncertain' ? x.suggestions.map((place) => ({ ...place, name: plainPlaceName(place.name) })) : [] };
      };
      const lanes = (await tx.query(`SELECT * FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id])).rows.map((l) => ({
        id: l.id, seq: l.seq, mode: l.mode, origin: placeOf(l.origin_text, l.origin_locode, l.mode), dest: placeOf(l.dest_text, l.dest_locode, l.mode), equipment: l.equipment,
      }));
      // partner requests live in Partner prices, where the no-customer check runs
      const messages = (await tx.query(`SELECT id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, updated_at FROM rfq_message WHERE rfq_id = $1 AND kind NOT LIKE 'partner\\_%' AND kind <> 'colleague_question' ORDER BY created_at DESC`, [id])).rows
        .map((m) => ({ id: m.id, kind: m.kind, status: m.status, recipientBasis: m.recipient_basis, to: m.to_addrs, cc: m.cc_addrs, subject: m.subject, body: m.body, language: m.language, inReplyTo: m.in_reply_to, updatedAt: m.updated_at }));
      // the other RFQ may be one the reader cannot open: its reference and its person's name, nothing else (product owner, 5 Dec 2026)
      const dupRow = r.possible_duplicate_of ? (await tx.query(`SELECT d.reference, u.display_name AS assignee_name FROM rfq d LEFT JOIN app_user u ON u.id = d.assignee_id AND u.tenant_id = d.tenant_id WHERE d.id = $1`, [r.possible_duplicate_of])).rows[0] : null;
      const dup = dupRow ? { reference: dupRow.reference as string, assigneeName: (dupRow.assignee_name as string | null) ?? null } : null;
      const timeline = (await timelineFor(tx, id)).map((t) => ({ id: t.id, at: t.at, actor: t.actor, actorName: t.actor_name ?? null, automatic: t.automatic, kind: t.kind, data: t.data }));
      const replied = await tx.query(`
        SELECT EXISTS (
          SELECT 1 FROM (SELECT max(sent_at) AS sent_at FROM customer_quote WHERE rfq_id = $1) q
          WHERE EXISTS (SELECT 1 FROM customer_answer a WHERE a.rfq_id = $1 AND a.created_at >= q.sent_at)
             OR EXISTS (SELECT 1 FROM rfq_mail_ref m WHERE m.rfq_id = $1 AND m.role = 'customer' AND m.direction = 'in' AND m.received_at >= q.sent_at)
        ) AS replied`, [id]);
      const s = statusOf(r as { stage: string; status: string });
      return {
        rfq: {
          id: r.id, reference: r.reference, stage: r.stage, status: r.status, statusLabel: s.label, statusTone: s.tone, customer: cust, contact, customerPickNeeded: r.customer_pick_needed,
          assignee: r.assignee_id ? { id: r.assignee_id, name: nm.get(r.assignee_id) ?? null } : null, assignedHow: r.assigned_how, assignedNote: r.assigned_note,
          requestedBy: r.requested_by_name || r.requested_by_email ? { name: r.requested_by_name, email: r.requested_by_email } : null, forwardedByEmail: r.forwarded_by_email, source: r.source,
          unverifiedSender: r.unverified_sender, howArrived: arrivedOf({ source: r.source, assigned_how: r.assigned_how, requested_by_name: r.requested_by_name, requested_by_email: r.requested_by_email, forwarded_by_email: r.forwarded_by_email, creator_name: nm.get(r.created_by_id) ?? null }),
          cargo: { goods: r.goods, weightKg: r.weight_kg, volumeCbm: r.volume_cbm, pieces: r.pieces, dangerousGoods: r.dangerous_goods, reefer: r.reefer, outOfGauge: r.out_of_gauge, incoterm: r.incoterm, customerRole: r.customer_role, readyDate: r.ready_date, neededBy: r.needed_by },
          transshipment: { pref: r.transshipment_pref, viaHub: r.via_hub_locode, viaHubName: r.via_hub_locode ? (resolver.ref(r.via_hub_locode)?.name ?? null) : null }, flags: withReeferBoxFlag(r.flags, lanes, r.cargo_facts), assumptions: r.assumptions, openQuestions: r.open_questions, heldReason: r.held_reason,
          customerAddress: customerAddressView(r as never, r.customer_email_confirmed_by ? nm.get(r.customer_email_confirmed_by) ?? null : null),
          possibleDuplicateOf: dup, replyToRequester: r.reply_to_requester, canEdit: this.editable(req, r), canClaim: r.assignee_id === null && can(req.session, 'rfq.work'), canPassOn: canPassOn(viewerOf(req), { assignee_id: r.assignee_id }),
        },
        lanes, messages, timeline, readiness, reviews, customerRepliedAfterQuotation: replied.rows[0]?.replied === true, confirmations: await listAutoConfirmations(tx, id), quotationSent: await quotationSent(tx, id), parties: await getRfqParties(tx, id), imageRead: await this.imageReadFor(tx, req, id, r),
      };
    });
  }

  /** The image-read panel, plus whether the RFQ came from a mail (its attachment can be fetched again) or from an upload (nothing to fetch: Spot kept nothing). */
  private async imageReadFor(tx: Tx, req: AuthedRequest, id: string, r: Record<string, any>) {
    const view = await imageReadView(tx, id, this.editable(req, r));
    if (!view) return null;
    const fromMailbox = !!r.source_ledger_id && !!(await tx.query(`SELECT 1 FROM inbound_ledger WHERE id = $1 AND mailbox_id IS NOT NULL AND provider_ref IS NOT NULL`, [r.source_ledger_id])).rowCount;
    return { ...view, fromMailbox };
  }

  /**
   * One attachment the fields were read from, fetched from its mailbox now and streamed; nothing is stored. The rule of "view the original mail": the RFQ is visible AND the mail
   * arrived in the common mailbox or the person's own. Anything else is 404, the same answer as for an RFQ that is not there. Each view is recorded.
   */
  @Get(':id/image-attachment')
  async imageAttachment(@Req() req: AuthedRequest, @Res() res: Response, @Param('id') id: string, @Query('file') file?: string) {
    const name = typeof file === 'string' ? file : '';
    const src = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      if (!can(req.session, 'rfq.work')) throw notFound();   // the original mail is the coordinator's: a manager reads the RFQ, never its mail
      const named = Object.values((r.image_read_fields ?? {}) as Record<string, { attachmentId?: string | null }>).some((f) => f.attachmentId === name);
      if (!name || !named || !r.source_ledger_id) throw notFound();
      const m = (await tx.query(
        `SELECT l.mailbox_id, l.provider_ref FROM inbound_ledger l JOIN mailbox m ON m.id = l.mailbox_id AND m.tenant_id = l.tenant_id
         WHERE l.id = $1 AND l.provider_ref IS NOT NULL AND (m.kind = 'common' OR m.user_id = $2)`, [r.source_ledger_id, req.session.id])).rows[0];
      if (!m) throw notFound();
      return m as { mailbox_id: string; provider_ref: string };
    });
    const out = await loadMailAttachment(this.deps, src.mailbox_id, src.provider_ref, name);   // outside the transaction: a mailbox can be slow
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'rfq.attachment_viewed', entity: 'rfq', entityId: id, data: { filename: name.slice(0, 200), mailboxId: src.mailbox_id } }));
    res.set({
      'Content-Type': out.mime, 'Content-Length': String(out.bytes.length), 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(Buffer.from(name.slice(0, 200)).toString()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    res.end(Buffer.from(out.bytes));
  }

  @Patch(':id')
  async patch(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(patchSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await this.applyPatch(tx, req, id, r, b);
      return { ok: true };
    });
  }

  /** The RFQ edit itself (also used by "confirm what was read from an image" when the person corrected a field: the same validation, the same record). */
  private async applyPatch(tx: Tx, req: AuthedRequest, id: string, r: Record<string, any>, b: z.infer<typeof patchSchema>): Promise<void> {
    await this.checkPlaces(tx, [b.lane?.originLocode, b.lane?.destLocode]);
    const laneMode = b.lane?.mode ?? ((await tx.query(`SELECT mode FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [id])).rows[0]?.mode as (typeof MODES)[number] | undefined) ?? 'FCL';
    const viaHub = await this.resolveHub(tx, b.viaHub, laneMode);
    this.hubNeeded(b.transshipmentPref ?? r.transshipment_pref, viaHub === undefined ? r.via_hub_locode : viaHub);
    const cols: Record<string, unknown> = {
      goods: b.goods, weight_kg: b.weightKg, volume_cbm: b.volumeCbm, pieces: b.pieces === undefined ? undefined : JSON.stringify(b.pieces), dangerous_goods: b.dangerousGoods, reefer: b.reefer, out_of_gauge: b.outOfGauge,
      incoterm: b.incoterm, ready_date: b.readyDate, needed_by: b.neededBy, transshipment_pref: b.transshipmentPref, via_hub_locode: viaHub,
    };
    if (b.customerRole !== undefined) { cols.customer_role = b.customerRole; cols.customer_role_set_by = b.customerRole ? req.actor : null; }
    const keys = Object.keys(cols).filter((k) => cols[k] !== undefined);
    const before: Record<string, unknown> = {};
    for (const k of keys) before[k] = r[k];
    if (keys.length) await tx.query(`UPDATE rfq SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => cols[k])]);
    if (b.lane) {
      try { await updateLane(tx, req.actor, id, 1, b.lane, { alsoUpdateNext: b.alsoUpdateNext }); } catch (e) { laneHttp(e); }
    }
    const fields = [...keys, ...(b.lane ? ['lane'] : [])];
    const typedFields = [...keys.filter((k) => String(before[k] ?? '') !== String(cols[k] ?? '')), ...(b.lane?.originText !== undefined || b.lane?.originLocode !== undefined ? ['origin'] : []), ...(b.lane?.destText !== undefined || b.lane?.destLocode !== undefined ? ['destination'] : []), ...(b.lane?.mode !== undefined ? ['mode'] : [])];
    await recordFieldSources(tx, { rfqId: id, fields: typedFields, how: 'typed', actor: req.actor });   // who typed what, when (rfq_field_source)
    // asked once (decision 43): an earlier answer stops carrying when the fact it rests on is edited (the lane's own edits are handled in updateLane)
    const edited = keys.filter((k) => String(before[k] ?? '') !== String(cols[k] ?? '') && !(k === 'pieces'));
    if (edited.includes('goods')) await noteGoodsEdit(tx, req.actor, id, b.goods);   // a recommended goods word that is edited later is a correction (decision 46)
    if (edited.length) await invalidateFor(tx, id, factsOf(edited), req.actor, 'edit');
    await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'rfq.edited', data: { fields } });
    await audit(tx, { actor: req.actor, action: 'rfq.edited', entity: 'rfq', entityId: id, data: { before, fields } });
    await upsertQuestionsDraft(tx, id, req.actor);   // what the RFQ still asks may have changed: keep the one open questions draft in step
  }

  /** After the person answered ask-once choice 8 on the questions draft: write it again in the chosen language, unless they have edited it (409). */
  @Post(':id/questions-draft/redo') @HttpCode(200)
  async redoQuestions(@Req() req: AuthedRequest, @Param('id') id: string) {
    const out = await withTenant(this.deps.db, req.tenantId, async (tx) => { const rfq = await this.visible(req, tx, id); this.mustEdit(req, rfq); return redoQuestionsLanguage(tx, id, req.actor); });
    if (out === 'edited') throw new Coded(409, 'draft_edited', 'You have changed this draft, so it was left as it is.');
    return { ok: true, result: out };
  }

  private actorOf = (req: AuthedRequest) => ({ id: req.session.id, role: req.session.role, alsoCoordinator: req.session.alsoCoordinator });
  private rfqHttp(e: unknown): never {
    if (e instanceof RfqError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'taken' || e.code === 'closed' ? 409 : e.code === 'forbidden' ? 403 : 400, e.code, e.message);
    throw e;
  }

  /** "Same as RFQ-n" (decision 44e): the earlier RFQs of THIS customer that this person holds or held. Nobody else's RFQ is ever listed. */
  @Get(':id/repeat-sources')
  async repeatList(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.visible(req, tx, id); this.mustWork(req); return { sources: await repeatSources(tx, req.session.id, id) }; });
  }

  /** Copies the confirmed places, cargo, equipment and Incoterm of one earlier RFQ of this person and this customer, as ONE confirmation. Never a price, a partner, a quote or the customer's name or address. */
  @Post(':id/copy-from') @HttpCode(200)
  async copyFrom(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { fromRfqId } = parse(z.object({ fromRfqId: z.string().uuid() }).strict(), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      try { return { ok: true, ...(await copyFromRfq(tx, req.actor, req.session.id, id, fromRfqId)) }; }
      catch (e) { if (e instanceof RepeatError) throw new Coded(e.code === 'not_found' ? 404 : 409, e.code, e.message, e.extra); throw e; }
    });
  }

  /** "Undo" on an answer that was carried, matched or taken from the customer: it is asked again, and the same words never answer it again. */
  @Post(':id/confirmations/undo') @HttpCode(200)
  async undoAuto(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ field: z.enum(['coverage', 'second_lane', 'place']), target: z.string().trim().min(1).max(80) }).strict(), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);
      if (await quotationSent(tx, id)) throw new Coded(409, 'quotation_sent', 'A quotation was already sent for this RFQ, so this can no longer be asked again.');
      return { ok: true, ...(await undoAutoAnswer(tx, req.actor, id, b.field, b.target)) };
    });
  }

  @Post(':id/claim') @HttpCode(200) @ViaAqeel('claim')
  async claim(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.visible(req, tx, id);
      this.mustWork(req);
      try { await claimRfq(tx, id, req.session.id); } catch (e) { return this.rfqHttp(e); }
      return { ok: true };
    });
  }

  @Post(':id/pass-on') @HttpCode(200) @ViaAqeel('pass_on')
  async passOn(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { toUserId } = parse(z.object({ toUserId: z.string().uuid() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.visible(req, tx, id);
      this.mustWork(req);
      try { await passOnRfq(tx, id, this.actorOf(req), toUserId); } catch (e) { return this.rfqHttp(e); }
      await reconcileApprovals(tx, { rfqId: id, actor: req.actor, now: this.deps.now() });   // what waited on the old assignee's manager is cancelled and asked again of the new one
      return { ok: true };
    });
  }

  /** Picks (or confirms) the customer and contact of a held RFQ. */
  @Post(':id/customer') @HttpCode(200)
  async pickCustomer(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(PICK_CUSTOMER, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      return this.pickStep(tx, req, id, b);
    });
  }

  private async pickStep(tx: Tx, req: AuthedRequest, id: string, b: z.infer<typeof PICK_CUSTOMER>) {
    try { return await pickCustomer(tx, req.actor, id, b); }
    catch (e) { if (e instanceof PickError) throw new Coded(422, e.code, e.message); throw e; }
  }

  /**
   * "Check the request" in ONE request (decision 23, merge 1): the customer pick, the name (confirmed or corrected), the address, the fields read from the customer's image, the duplicate release (with its note) and
   * "Looks right, ask the partners". The existing service function of each answer runs, in this order, in ONE transaction: all or nothing. A refusal is that check's own (its own code) and names the answer (`params.answer`:
   * customer, name, address, image, release, start); nothing posted is kept. Nothing is sent: the drafts wait for a person's Send.
   */
  @Post(':id/check-request') @HttpCode(200)
  async checkRequest(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(CHECK_REQUEST, body, 'That answer is not valid.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      let r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      const answered: string[] = [];
      const accepted: SuggestionItem[] = [];
      const fresh = async () => { r = await this.visible(req, tx, id); return r; };
      const a = (b.accept ? req.actor : null);   // the screen's own button also accepts what was shown as recommended
      const skip = new Set(b.edited ?? []);
      if (b.customer == null && a && r.customer_pick_needed && !skip.has('customer_pick')) {
        const s = await pickSuggestion(tx, a, r, 'accept');
        if (s) { const v = s.value as { customerId: string; contactId?: string | null }; b.customer = { customerId: v.customerId, ...(v.contactId ? { contactId: v.contactId } : {}) }; accepted.push(s); }
      }
      if (b.customer) { await named('customer', () => this.pickStep(tx, req, id, b.customer!)); answered.push('customer'); await fresh(); }
      if (b.name == null && a && !skip.has('customer_name')) {
        const s = await nameSuggestion(tx, a, r, 'accept');
        const owner = s ? ((await tx.query(`SELECT account_owner_id FROM customer WHERE id = $1`, [r.customer_id])).rows[0]?.account_owner_id as string | null | undefined) ?? null : null;
        if (s && canEditCustomer(req.session, owner)) { b.name = { correct: s.value as string }; accepted.push(s); }
      }
      if (b.name) { await named('name', () => this.nameStep(tx, req, id, r, 'correct' in b.name! ? { name: b.name.correct } : {})); answered.push('name'); await fresh(); }
      if (b.address) { await named('address', () => this.addressStep(tx, req, id)); answered.push('address'); await fresh(); }
      if (b.image && a) {
        // the recommended words of the image join the ones the person typed (what the person typed wins); only with the tick that the fields were checked
        const sug = await imageSuggestions(tx, a, r, 'accept');
        const fields = { ...(b.image.fields ?? {}) } as Record<string, string | number | boolean | null>;
        for (const s of sug) if (!(s.field in fields) && !skip.has(s.target)) { fields[s.field] = s.value as string; accepted.push(s); }
        b.image = { confirm: true, ...(Object.keys(fields).length ? { fields } : {}) };
      }
      if (b.image) { await named('image', () => this.imageStep(tx, req, id, r, { fields: b.image!.fields })); answered.push('image'); await fresh(); }
      if (b.release) { await named('release', () => this.releaseStep(tx, req, id, b.release!)); answered.push('release'); await fresh(); }
      if (b.cargo?.dangerousGoods !== undefined) { await named('cargo_dangerous_goods', () => this.cargoFlagStep(tx, req, id, { kind: 'dangerous_goods', yes: b.cargo!.dangerousGoods! })); answered.push('cargo_dangerous_goods'); }
      if (b.cargo?.reefer) {
        const rf = b.cargo.reefer;
        await named('cargo_reefer', () => this.cargoFlagStep(tx, req, id, rf.yes ? { kind: 'reefer', yes: true, temperature: { min: rf.min, max: rf.max, unit: rf.unit } } : { kind: 'reefer', yes: false }));
        answered.push('cargo_reefer');
      }
      if (a) accepted.push(...(await named('places', () => acceptPlaces(tx, a, id, skip))));
      if (accepted.length) await noteAccepted(tx, req.actor, id, accepted);
      // what was shown to this person and could not be applied (the entry changed since, the value no longer fits, the person may not set it): said, not hidden
      const notApplied = a ? await shownCount(tx, id, req.session.id, [...skip]) : 0;
      if (b.confirm) {
        await tx.query('SELECT id FROM rfq WHERE id = $1 FOR UPDATE', [id]);
        const readiness = (await rfqReadiness(tx, id)).partnerRequests;
        if (!readiness.ok) throw new Coded(409, 'not_ready', readiness.missing[0]?.text ?? 'Check the request before asking partners.', { answer: 'start', missing: readiness.missing });
        await fresh();
        if (r.status !== 'open') throw new Coded(409, 'conflict', 'Only an open RFQ can move to partner requests.');
        const recorded = await tx.query("SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.request_confirmed' LIMIT 1", [id]);
        if (!recorded.rowCount) await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'rfq.request_confirmed' });
        answered.push('confirm');
      }
      let started: unknown = null;
      if (b.start) { started = await named('start', () => startSourcing(tx, req.actor, id, { partnerIds: b.start!.partnerIds, now: this.deps.now() })); answered.push('start'); }
      return { ok: true, answered, started, accepted: accepted.length, notApplied };
    });
  }

  /** Round 5.0: the person's answer to an open dangerous-goods or temperature check (answerCargoFlag). 409 not_open when there is none; 422 temperature_needed for a reefer with no usable temperature. */
  private async cargoFlagStep(tx: Tx, req: AuthedRequest, id: string, a: CargoFlagAnswer) {
    try { return await answerCargoFlag(tx, { ...a, rfqId: id, actor: req.actor }); }
    catch (e) { if (e instanceof CargoFlagError) throw new Coded(e.code === 'not_open' ? 409 : 422, e.code, e.message); throw e; }
  }

  /** "This customer name is right" (one click) or a corrected name. A quotation cannot be drafted until a person has done one of them. Recorded. */
  @Post(':id/customer-name') @HttpCode(200)
  async customerName(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(NAME_BODY, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      return this.nameStep(tx, req, id, r, b);
    });
  }

  private async nameStep(tx: Tx, req: AuthedRequest, id: string, r: Record<string, any>, b: z.infer<typeof NAME_BODY>) {
    {
      if (!r.customer_id) throw new Coded(409, 'no_customer', 'Pick the customer first.');
      // confirming the name as it is belongs to the RFQ; changing it is a change to the customer: its account owner and the Owner only (none set: any coordinator)
      const cust = (await tx.query(`SELECT name, account_owner_id FROM customer WHERE id = $1`, [r.customer_id])).rows[0];
      if (cust && b.name && b.name !== cust.name && !canEditCustomer(req.session, cust.account_owner_id)) throw forbidden(READ_ONLY_CUSTOMER);
      try { return await confirmCustomerName(tx, r.customer_id, { name: b.name, actor: req.actor, rfqId: id }); }
      catch (e) { if (e instanceof NameError) throw new Coded(e.code === 'exists' ? 409 : 422, e.code, e.message); throw e; }
    }
  }

  /**
   * "Confirm this address" (one click): the customer address did not come from a verified sender (pasted, typed, a plain request from inside, a forward, an unverified sender), so a quotation
   * or questions cannot be sent to it until a person confirms it. Recorded with who and when (audit and timeline). 404 not visible, 403 not yours to change, 409 no address / already confirmed.
   */
  @Post(':id/customer-address/confirm') @HttpCode(200)
  async confirmAddress(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      return this.addressStep(tx, req, id);
    });
  }

  private async addressStep(tx: Tx, req: AuthedRequest, id: string) {
    try { return await confirmCustomerAddress(tx, id, { userId: req.session.id, actor: req.actor, now: this.deps.now() }); }
    catch (e) { if (e instanceof AddressError) throw new Coded(409, e.code, e.message); throw e; }
  }

  /** A person decides the possible duplicate is not one (or goes ahead anyway): the hold on partner requests is released, with a note. Recorded. */
  @Post(':id/release-hold') @HttpCode(200)
  async release(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(RELEASE_BODY, body, 'Write a short note on why it is released.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      return this.releaseStep(tx, req, id, b);
    });
  }

  private async releaseStep(tx: Tx, req: AuthedRequest, id: string, b: z.infer<typeof RELEASE_BODY>) {
    {
      try { await releaseHold(tx, id, req.actor, b.note); } catch (e) { throw new Coded(409, 'no_hold', e instanceof Error ? e.message : 'Nothing to release.'); }
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'rfq.hold_released', data: { note: b.note } });
      await audit(tx, { actor: req.actor, action: 'rfq.hold_released', entity: 'rfq', entityId: id, data: { note: b.note } });
      return { ok: true };
    }
  }

  /**
   * "Confirm these fields": a person checks what was read from an image against the attachment and confirms it as read, or sends the fields they corrected (name: new value). A correction goes through the same
   * validation as an RFQ edit and marks the field as the person's. Recorded with who and when. 404 not visible, 403 not yours to change, 409 nothing to confirm / already confirmed, 422 invalid.
   */
  @Post(':id/confirm-image') @HttpCode(200)
  async confirmImage(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(confirmImageSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      return this.imageStep(tx, req, id, r, b);
    });
  }

  private async imageStep(tx: Tx, req: AuthedRequest, id: string, r: Record<string, any>, b: z.infer<typeof confirmImageSchema>) {
    {
      const stored = (r.image_read_fields ?? {}) as Record<string, unknown>;
      if (!Object.keys(stored).length) throw new Coded(409, 'nothing_to_confirm', 'Nothing on this RFQ was read from an image.');
      if (r.image_confirmed_at) throw new Coded(409, 'already_confirmed', 'The fields read from the image were already confirmed.');
      const now = await currentImageValues(tx, id);
      const lane1 = (await tx.query(`SELECT equipment FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [id])).rows[0];
      const given = Object.fromEntries(Object.entries(b.fields ?? {}).filter(([n, v]) => String((now as Record<string, unknown>)[n] ?? '') !== String(v ?? '')));   // what really changed
      const e = editFromImageFields(given, (lane1?.equipment ?? {}) as Record<string, unknown>);
      const edit = parse(patchSchema, e.patch);
      if (Object.keys(e.patch).length) await this.applyPatch(tx, req, id, r, edit);
      if (Object.keys(given).length) await invalidateFor(tx, id, factsOf(Object.keys(given)), req.actor, 'edit');   // a field a person corrected from the image: what rested on it stops carrying
      if (Object.keys(e.parties).length) await setRfqParties(tx, req.actor, id, e.parties as never).catch((x) => { if (x instanceof SanctionsError) throw new Coded(422, x.code, x.message); throw x; });
      try {
        const out = await confirmImageRfq(tx, req.actor, id, { edited: e.names });
        await recordFieldSources(tx, { rfqId: id, fields: out.fields, how: 'confirmed_by_person', actor: req.actor });
        await upsertQuestionsDraft(tx, id, req.actor);
        return { ok: true, corrected: out.corrected, readiness: await rfqReadiness(tx, id), imageRead: await this.imageReadFor(tx, req, id, r) };
      } catch (x) {
        if (x instanceof ImageRfqError) throw new Coded(x.code === 'not_found' ? 404 : x.code === 'forbidden' ? 403 : x.code === 'invalid' ? 422 : 409, x.code, x.message);
        throw x;
      }
    }
  }

  /** Rebuilds the comparison after a review answer changed what it says (only when one was built; a refusal such as "a quotation was sent" is not an error here). */
  private async rebuildComparison(tx: Tx, req: AuthedRequest, id: string) {
    if (!(await tx.query(`SELECT 1 FROM quote_option WHERE rfq_id = $1 AND status = 'current' LIMIT 1`, [id])).rowCount) return;
    try { await runComparison(tx, req.actor, id, { now: this.deps.now() }); } catch (e) { if (!(e instanceof QuotingError)) throw e; }
  }

  /** The reviews of the RFQ ("does it need a second lane?") with the partner's words as evidence, who answered and when. */
  @Get(':id/lanes-review')
  async lanesReview(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.visible(req, tx, id); return { reviews: await listReviews(tx, id), quotationSent: await quotationSent(tx, id) }; });
  }

  /** A person adds the second lane (never MARSA). It must join lane 1; two at most; 409 once a quotation was sent. */
  @Post(':id/lanes') @HttpCode(201)
  async addLane(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(addLaneSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      try {
        const done = await addSecondLane(tx, req.actor, id, { ...b, equipment: b.equipment ?? {} });
        await upsertQuestionsDraft(tx, id, req.actor);
        return done;
      } catch (e) { return laneHttp(e); }
    });
  }

  /** One lane's own fields. Changing lane 1's destination while lane 2 exists needs `alsoUpdateNext: true` (else 422 join_next). */
  @Patch(':id/lanes/:laneId')
  async patchLane(@Req() req: AuthedRequest, @Param('id') id: string, @Param('laneId') laneId: string, @Body() body: unknown) {
    const b = parse(patchLaneSchema, body);
    if (!UUID.test(laneId)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      const l = (await tx.query(`SELECT seq FROM rfq_lane WHERE id = $1 AND rfq_id = $2`, [laneId, id])).rows[0];
      if (!l) throw notFound();
      const { alsoUpdateNext, ...patch } = b;
      try { const done = await updateLane(tx, req.actor, id, Number(l.seq), patch, { alsoUpdateNext }); await upsertQuestionsDraft(tx, id, req.actor); return { ok: true, changed: done.changed }; } catch (e) { return laneHttp(e); }
    });
  }

  /** Removes the second lane (the first cannot be removed). Quotes that priced it are superseded; the choice and comparison are cleared. */
  @Delete(':id/lanes/:laneId') @HttpCode(200)
  async removeLane(@Req() req: AuthedRequest, @Param('id') id: string, @Param('laneId') laneId: string) {
    if (!UUID.test(laneId)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      const l = (await tx.query(`SELECT seq FROM rfq_lane WHERE id = $1 AND rfq_id = $2`, [laneId, id])).rows[0];
      if (!l) throw notFound();
      if (Number(l.seq) === 1) throw new Coded(422, 'first_lane', 'The first lane cannot be removed: only the second lane can.');
      try { const done = await removeSecondLane(tx, req.actor, id); await upsertQuestionsDraft(tx, id, req.actor); return { ok: true, ...done }; } catch (e) { return laneHttp(e); }
    });
  }

  /** "No, one lane is enough" or "Yes, add a lane". Recorded with who and when. add_lane creates nothing: it returns the pre-fill for the add-lane form. */
  @Post(':id/reviews/:rid/answer') @HttpCode(200)
  async answer(@Req() req: AuthedRequest, @Param('id') id: string, @Param('rid') rid: string, @Body() body: unknown) {
    const b = parse(z.object({ answer: z.enum(['one_lane_enough', 'add_lane']), note: z.string().trim().max(300).optional() }), body);
    if (!UUID.test(rid)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      let done;
      try { done = await answerReview(tx, req.actor, rid, b, id); } catch (e) { return laneHttp(e); }
      if (b.answer === 'one_lane_enough') await this.rebuildComparison(tx, req, id);
      return done;
    });
  }

  /** Changes the answer: the review is open again. Allowed until a quotation is sent (409 after). */
  @Post(':id/reviews/:rid/reopen') @HttpCode(200)
  async reopen(@Req() req: AuthedRequest, @Param('id') id: string, @Param('rid') rid: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().trim().max(300).optional() }), body ?? {});
    if (!UUID.test(rid)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      await claimIfUnassigned(tx, req, id);   // decision 44d
      let done;
      try { done = await reopenReview(tx, req.actor, rid, b, id); } catch (e) { return laneHttp(e); }
      if (done.previous.answer === 'one_lane_enough') await this.rebuildComparison(tx, req, id);
      return done;
    });
  }

  @Get(':id/readiness')
  async readiness(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.visible(req, tx, id); return rfqReadiness(tx, id); });
  }

  @Post(':id/reply-to') @HttpCode(200)
  async replyTo(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { basis } = parse(z.object({ basis: z.enum(['customer', 'requester']) }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      try { return await setReplyBasis(tx, id, basis, req.actor); } catch (e) { throw new Coded(422, 'no_requester', e instanceof Error ? e.message : 'Cannot do that.'); }
    });
  }

  @Patch(':id/messages/:mid')
  async editMessage(@Req() req: AuthedRequest, @Param('id') id: string, @Param('mid') mid: string, @Body() body: unknown) {
    const b = parse(z.object({ subject: z.string().max(300).optional(), body: z.string().max(20000).optional(), language: z.enum(['en', 'ar', 'both']).optional(), cc: z.array(z.string().trim().toLowerCase().email()).max(10).optional(), to: z.array(z.string().trim().toLowerCase().email()).min(1).max(10).optional() }).strict(), body);
    if (!UUID.test(mid)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      const m = (await tx.query(`SELECT id, status, kind, recipient_basis FROM rfq_message WHERE id = $1 AND rfq_id = $2`, [mid, id])).rows[0];
      if (!m) throw notFound();
      // the recipients of a message made from the inbox (a forward, or a reply the person addressed by hand) are typed by the person; the other kinds keep the customer's or requester's address (one click: reply-to)
      if (b.to && !(m.kind === 'rfq_forward' || (m.kind === 'customer_reply' && m.recipient_basis === 'manual'))) throw new Coded(409, 'to_fixed', 'The recipient of this message is the customer or the requester. Choose one with “send to the requester”.');
      if (String(m.kind).startsWith('partner_')) throw new Coded(409, 'partner_draft', 'A message to a freight partner is edited under Partner prices, where the check that keeps the customer out of it runs.');
      if (m.status !== 'draft') throw new Coded(409, 'not_a_draft', 'Only a draft can be edited.');
      // a question to a colleague stays INSIDE the company (decision 48): a Cc is checked like the address it was drafted to (and Send checks again)
      if (m.kind === 'colleague_question' && b.cc?.length) { try { await mustBeInside(tx, b.cc); } catch (e) { if (e instanceof ColleagueError) throw new Coded(422, e.code, e.message, e.params); throw e; } }
      // a hand-over mail stays INSIDE the company too (decision 66): the same check on a Cc, with its own words (and Send checks again)
      if (m.kind === 'handover' && b.cc?.length) { try { await mustBeInside(tx, b.cc); } catch (e) { if (e instanceof ColleagueError) throw new Coded(422, e.code, e.code === 'outside_address' ? HANDOVER_OUTSIDE : e.message, e.params); throw e; } }
      const set: string[] = []; const vals: unknown[] = [];
      const add = (c: string, v: unknown) => { if (v !== undefined) { set.push(`${c} = $${vals.length + 2}`); vals.push(v); } };
      add('subject', b.subject); add('body', b.body); add('language', b.language); add('cc_addrs', b.cc); add('to_addrs', b.to);
      if (set.length) await tx.query(`UPDATE rfq_message SET ${set.join(', ')}, content_hash = NULL, updated_at = now() WHERE id = $1`, [mid, ...vals]);
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'draft.edited', data: { messageId: mid } });
      return { ok: true };
    });
  }

  @Get(':id/timeline')
  async timeline(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.visible(req, tx, id);
      return { events: await timelineFor(tx, id) };
    });
  }
}
