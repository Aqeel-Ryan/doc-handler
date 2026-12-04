import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { addTimeline, audit, canEditRfq, loadPortResolver, portModeOfLane, rfqVisibleSql, timelineFor, type Viewer } from '@spot/kernel';
import { addSecondLane, answerReview, claimRfq, confirmCustomerName, createRfq, LaneError, listReviews, NameError, passOnRfq, quotationSent, raiseCustomerLegReview, removeSecondLane, reopenReview, updateLane, pasteView, reassignRfq, readerContext, releaseHold, RfqError, rfqReadiness, setReplyBasis, upsertQuestionsDraft } from '@spot/intake/service';
import { readPlainRequest } from '@spot/intake';
import { QuotingError, runComparison } from '@spot/quoting/service';
import { runWithUsage } from '@spot/llm';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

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
const createSchema = z.object({
  possibleSecondLeg: z.object({ evidence: z.string().trim().min(1).max(300) }).nullable().optional(),
  customer: z.object({ id: z.string().uuid().optional(), name: z.string().trim().max(200).optional(), email: z.string().trim().toLowerCase().email().optional(), contactName: z.string().trim().max(120).optional() }).optional(),
  lane: laneSchema, source: z.enum(['form', 'paste']).default('form'), cargo: z.object(cargoShape).partial().optional(), incoterm: cargoShape.incoterm,
});
const patchSchema = z.object({ lane: laneSchema.partial().optional(), alsoUpdateNext: z.boolean().optional(), ...cargoShape }).strict();
const addLaneSchema = z.object({ mode: z.enum(MODES), originText: text(200), originLocode: CODE.nullable().optional(), destText: text(200), destLocode: CODE.nullable().optional(), equipment: z.record(z.string(), z.unknown()).optional(), alsoUpdateFirst: z.boolean().optional() });
const patchLaneSchema = z.object({ mode: z.enum(MODES).optional(), originText: text(200), originLocode: CODE.nullable().optional(), destText: text(200), destLocode: CODE.nullable().optional(), equipment: z.record(z.string(), z.unknown()).optional(), alsoUpdateNext: z.boolean().optional() }).strict();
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

  private async viewer(req: AuthedRequest, tx: Tx): Promise<Viewer> {
    const v = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
    return { userId: req.session.id, role: req.session.role, visibility: v };
  }

  /** One RFQ the person may see, or 404 (never 403). */
  private async visible(req: AuthedRequest, tx: Tx, id: string) {
    if (!UUID.test(id)) throw notFound();
    const v = await this.viewer(req, tx);
    const r = (await tx.query(`SELECT r.* FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0];
    if (!r) throw notFound();
    return r as Record<string, any>;
  }

  private editable(req: AuthedRequest, r: Record<string, any>): boolean {
    return canEditRfq({ userId: req.session.id, role: req.session.role }, { assignee_id: r.assignee_id, created_by_id: r.created_by_id, forwarded_by_id: r.forwarded_by_id, requested_by_id: r.requested_by_id, passed_from_id: r.passed_from_id });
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
  async list(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('tab') tab?: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const vis = rfqVisibleSql(await this.viewer(req, tx), 1);
      const me = req.session.id;
      const where = [vis, `r.status IN ('open', 'paused')`];
      if (scope === 'mine') where.push(`r.assignee_id = $1::uuid`);
      else if (scope === 'unassigned') where.push(`r.assignee_id IS NULL`);
      if (tab !== 'all') where.push(`(r.assignee_id IS NULL OR r.assignee_id = $1::uuid)`);
      const rows = (await tx.query(
        `SELECT r.id, r.reference, r.stage, r.status, r.assignee_id, r.assigned_how, r.source, r.requested_by_name, r.requested_by_email, r.forwarded_by_email, r.updated_at,
                r.customer_name_read, c.name AS customer_name, u.display_name AS assignee_name, cu.display_name AS creator_name,
                (SELECT l.mode FROM rfq_lane l WHERE l.rfq_id = r.id ORDER BY l.seq LIMIT 1) AS mode,
                (EXISTS (SELECT 1 FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AND NOT EXISTS (SELECT 1 FROM customer_quote cq WHERE cq.rfq_id = r.id AND cq.status IN ('sent', 'accepted'))) AS review_open,
                (SELECT string_agg(coalesce(l.origin_locode, l.origin_text || '?', '?') || ' > ' || coalesce(l.dest_locode, l.dest_text || '?', '?'), ', ' ORDER BY l.seq) FROM rfq_lane l WHERE l.rfq_id = r.id) AS lane
         FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id
                    LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id
                    LEFT JOIN app_user cu ON cu.id = r.created_by_id AND cu.tenant_id = r.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT 200`, [me])).rows;
      const n = async (extra: string) => Number((await tx.query(`SELECT count(*)::int AS n FROM rfq r WHERE ${vis} AND r.status IN ('open','paused') ${extra}`, [me])).rows[0].n);
      const items = rows.map((r) => {
        const s = statusOf(r);
        return {
          id: r.id, reference: r.reference, customer: r.customer_name ?? r.customer_name_read, lane: r.lane, mode: r.mode, status: s.label, statusTone: s.tone,
          reviewOpen: r.review_open === true, assignee: r.assignee_name ?? null, assigneeId: r.assignee_id, howArrived: arrivedOf(r), canClaim: r.assignee_id === null, updatedAt: r.updated_at,
        };
      });
      const needPerson = Number((await tx.query(`SELECT count(*)::int AS n FROM triage_item WHERE state = 'open'`)).rows[0].n);
      return {
        items,
        counts: { mine: await n(`AND r.assignee_id = $1::uuid`), unassigned: await n(`AND r.assignee_id IS NULL`), all: await n(''), todo: await n(`AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid)`) },
        banners: { unassigned: await n(`AND r.assignee_id IS NULL`), needPerson, reviewsOpen: await n(`AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid) AND EXISTS (SELECT 1 FROM lane_review v WHERE v.rfq_id = r.id AND v.state = 'open') AND NOT EXISTS (SELECT 1 FROM customer_quote cq WHERE cq.rfq_id = r.id AND cq.status IN ('sent', 'accepted'))`) },
      };
    });
  }

  /** The paste box: reads text pasted from WhatsApp, a phone note or an email. Nothing is stored; the model is asked only for what the rules cannot read. */
  @Post('read-text') @HttpCode(200)
  async readText(@Req() req: AuthedRequest, @Body() body: unknown) {
    const { text } = parse(z.object({ text: z.string().trim().min(3).max(20000) }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const c = await readerContext(tx);
      const pr = await runWithUsage({ tenantId: req.tenantId }, () => readPlainRequest({ from: null, fromName: null, subject: '', body: text }, { reader: this.deps.reader ?? null, resolver: c.resolver, companyCountry: c.companyCountry, volumetricDivisor: c.volumetricDivisor, today: this.deps.now(), isInsideAddress: c.isInside }));
      return { read: pasteView(pr) };
    });
  }

  @Post() @HttpCode(201)
  async create(@Req() req: AuthedRequest, @Body() body: unknown) {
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
        return (k?.id ?? (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [cid, c.contactName || c.email, c.email])).rows[0].id) as string;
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
          await audit(tx, { actor: req.actor, action: 'customer.created', entity: 'customer', entityId: customerId, data: { name: c.name } });
        } else nameRead = c.name;   // several matches, or no email: held until a person picks
        if (customerId) contactId = await contactFor(customerId);
      }
      const incoterm = b.incoterm ?? cargo.incoterm ?? null;
      const { id, reference } = await createRfq(tx, {
        source: b.source, actor: req.actor, createdById: req.session.id, customerId, contactId, customerEmail: c?.email ?? null, customerNameRead: nameRead,
        customerPickNeeded: !customerId && (c?.name || c?.email) ? 'customer' : null,
        goods: cargo.goods ?? null, weightKg: cargo.weightKg ?? null, volumeCbm: cargo.volumeCbm ?? null, pieces: cargo.pieces ?? [], dangerousGoods: cargo.dangerousGoods, reefer: cargo.reefer, outOfGauge: cargo.outOfGauge,
        incoterm, customerRole: cargo.customerRole, readyDate: cargo.readyDate ?? null, neededBy: cargo.neededBy ?? null, transshipmentPref: cargo.transshipmentPref, viaHubLocode: viaHub ?? null,
        lane: { mode: b.lane.mode, originText: b.lane.originText ?? null, originLocode: b.lane.originLocode ?? null, destText: b.lane.destText ?? null, destLocode: b.lane.destLocode ?? null, equipment: b.lane.equipment ?? {} },
        assignment: { assigneeId: req.session.id, how: null, note: null },
      });
      if (b.possibleSecondLeg?.evidence) await raiseCustomerLegReview(tx, id, b.possibleSecondLeg.evidence, req.actor);   // reported by the paste reader: one review, never a lane
      return { id, reference };
    });
  }

  @Get(':id')
  async one(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      const nm = new Map((await tx.query(`SELECT id, display_name FROM app_user WHERE id = ANY($1::uuid[])`, [[r.assignee_id, r.created_by_id].filter(Boolean)])).rows.map((u) => [u.id as string, u.display_name as string]));
      const custRow = r.customer_id ? (await tx.query(`SELECT id, name, name_confirmed, name_source FROM customer WHERE id = $1`, [r.customer_id])).rows[0] : null;
      const cust = custRow ? { id: custRow.id, name: custRow.name, nameConfirmed: custRow.name_confirmed, nameSource: custRow.name_source } : null;
      const readiness = await rfqReadiness(tx, id);
      const reviews = await listReviews(tx, id);
      const contact = r.contact_id ? (await tx.query(`SELECT id, name, email FROM customer_contact WHERE id = $1`, [r.contact_id])).rows[0] : null;
      const resolver = await loadPortResolver(tx);
      const placeOf = (written: string | null, code: string | null, mode: string) => {
        if (code) return { text: written, locode: code, name: resolver.ref(code)?.name ?? code, status: 'known' as const };
        if (!written) return { text: null, locode: null, name: null, status: 'empty' as const };
        const x = resolver.resolve(written, null, modeOf(mode));
        if (x.status === 'known') return { text: written, locode: null, name: x.name, status: 'uncertain' as const, suggestions: [{ code: x.code, name: x.name, country: x.country, score: 1, ...(x.assumed ? { assumed: x.assumed } : {}) }] };
        return { text: written, locode: null, name: null, status: 'uncertain' as const, suggestions: x.status === 'uncertain' ? x.suggestions : [] };
      };
      const lanes = (await tx.query(`SELECT * FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id])).rows.map((l) => ({
        id: l.id, seq: l.seq, mode: l.mode, origin: placeOf(l.origin_text, l.origin_locode, l.mode), dest: placeOf(l.dest_text, l.dest_locode, l.mode), equipment: l.equipment,
      }));
      // partner requests live in Partner prices, where the no-customer check runs
      const messages = (await tx.query(`SELECT id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, updated_at FROM rfq_message WHERE rfq_id = $1 AND kind NOT LIKE 'partner\\_%' ORDER BY created_at DESC`, [id])).rows
        .map((m) => ({ id: m.id, kind: m.kind, status: m.status, recipientBasis: m.recipient_basis, to: m.to_addrs, cc: m.cc_addrs, subject: m.subject, body: m.body, language: m.language, inReplyTo: m.in_reply_to, updatedAt: m.updated_at }));
      const dup = r.possible_duplicate_of ? (await tx.query(`SELECT id, reference FROM rfq WHERE id = $1`, [r.possible_duplicate_of])).rows[0] : null;
      const timeline = (await timelineFor(tx, id)).map((t) => ({ id: t.id, at: t.at, actor: t.actor, actorName: t.actor_name ?? null, automatic: t.automatic, kind: t.kind, data: t.data }));
      const s = statusOf(r as { stage: string; status: string });
      return {
        rfq: {
          id: r.id, reference: r.reference, stage: r.stage, status: r.status, statusLabel: s.label, statusTone: s.tone, customer: cust, contact, customerPickNeeded: r.customer_pick_needed,
          assignee: r.assignee_id ? { id: r.assignee_id, name: nm.get(r.assignee_id) ?? null } : null, assignedHow: r.assigned_how, assignedNote: r.assigned_note,
          requestedBy: r.requested_by_name || r.requested_by_email ? { name: r.requested_by_name, email: r.requested_by_email } : null, forwardedByEmail: r.forwarded_by_email, source: r.source,
          unverifiedSender: r.unverified_sender, howArrived: arrivedOf({ source: r.source, assigned_how: r.assigned_how, requested_by_name: r.requested_by_name, requested_by_email: r.requested_by_email, forwarded_by_email: r.forwarded_by_email, creator_name: nm.get(r.created_by_id) ?? null }),
          cargo: { goods: r.goods, weightKg: r.weight_kg, volumeCbm: r.volume_cbm, pieces: r.pieces, dangerousGoods: r.dangerous_goods, reefer: r.reefer, outOfGauge: r.out_of_gauge, incoterm: r.incoterm, customerRole: r.customer_role, readyDate: r.ready_date, neededBy: r.needed_by },
          transshipment: { pref: r.transshipment_pref, viaHub: r.via_hub_locode, viaHubName: r.via_hub_locode ? (resolver.ref(r.via_hub_locode)?.name ?? null) : null }, flags: r.flags, assumptions: r.assumptions, openQuestions: r.open_questions, heldReason: r.held_reason,
          possibleDuplicateOf: dup, replyToRequester: r.reply_to_requester, canEdit: this.editable(req, r), canClaim: r.assignee_id === null, canPassOn: req.session.role === 'owner' || r.assignee_id === req.session.id,
        },
        lanes, messages, timeline, readiness, reviews, quotationSent: await quotationSent(tx, id),
      };
    });
  }

  @Patch(':id')
  async patch(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(patchSchema, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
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
        try { await updateLane(tx, req.actor, id, 1, b.lane, { alsoUpdateNext: b.alsoUpdateNext }); } catch (e) { return laneHttp(e); }
      }
      const fields = [...keys, ...(b.lane ? ['lane'] : [])];
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'rfq.edited', data: { fields } });
      await audit(tx, { actor: req.actor, action: 'rfq.edited', entity: 'rfq', entityId: id, data: { before, fields } });
      await upsertQuestionsDraft(tx, id, req.actor);   // what the RFQ still asks may have changed: keep the one open questions draft in step
      return { ok: true };
    });
  }

  private actorOf = (req: AuthedRequest) => ({ id: req.session.id, role: req.session.role });
  private rfqHttp(e: unknown): never {
    if (e instanceof RfqError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'taken' ? 409 : e.code === 'forbidden' ? 403 : 400, e.code, e.message);
    throw e;
  }

  @Post(':id/claim') @HttpCode(200)
  async claim(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.visible(req, tx, id);
      try { await claimRfq(tx, id, req.session.id); } catch (e) { return this.rfqHttp(e); }
      return { ok: true };
    });
  }

  @Post(':id/pass-on') @HttpCode(200)
  async passOn(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { toUserId } = parse(z.object({ toUserId: z.string().uuid() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.visible(req, tx, id);
      try { await passOnRfq(tx, id, this.actorOf(req), toUserId); } catch (e) { return this.rfqHttp(e); }
      return { ok: true };
    });
  }

  @Post(':id/reassign') @HttpCode(200)
  async reassign(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { toUserId } = parse(z.object({ toUserId: z.string().uuid() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.visible(req, tx, id);
      try { await reassignRfq(tx, id, this.actorOf(req), toUserId); } catch (e) { return this.rfqHttp(e); }
      return { ok: true };
    });
  }

  /** Picks (or confirms) the customer and contact of a held RFQ. */
  @Post(':id/customer') @HttpCode(200)
  async pickCustomer(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ customerId: z.string().uuid(), contactId: z.string().uuid().optional() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      const c = (await tx.query(`SELECT id FROM customer WHERE id = $1`, [b.customerId])).rows[0];
      if (!c) throw new Coded(422, 'unknown_customer', 'That customer could not be found.');
      let contactId: string | null = null;
      if (b.contactId) {
        const k = (await tx.query(`SELECT id FROM customer_contact WHERE id = $1 AND customer_id = $2`, [b.contactId, b.customerId])).rows[0];
        if (!k) throw new Coded(422, 'unknown_contact', 'That contact does not belong to that customer.');
        contactId = k.id;
      }
      // still held when the customer has contacts with an email and none was chosen
      const hasContacts = (await tx.query(`SELECT 1 FROM customer_contact WHERE customer_id = $1 AND email IS NOT NULL`, [b.customerId])).rowCount! > 0;
      const stillPick = contactId || !hasContacts ? null : 'contact';
      await tx.query(`UPDATE rfq SET customer_id = $2, contact_id = $3, customer_pick_needed = $4, held_reason = CASE WHEN $4::text IS NULL THEN NULL ELSE held_reason END, updated_at = now() WHERE id = $1`, [id, b.customerId, contactId, stillPick]);
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'rfq.customer_picked', data: { customerId: b.customerId, contactId } });
      await audit(tx, { actor: req.actor, action: 'rfq.customer_picked', entity: 'rfq', entityId: id, data: { customerId: b.customerId, contactId } });
      await upsertQuestionsDraft(tx, id, req.actor);
      return { ok: true };
    });
  }

  /** "This customer name is right" (one click) or a corrected name. A quotation cannot be drafted until a person has done one of them. Recorded. */
  @Post(':id/customer-name') @HttpCode(200)
  async customerName(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(1).max(200).optional() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      if (!r.customer_id) throw new Coded(409, 'no_customer', 'Pick the customer first.');
      try { return await confirmCustomerName(tx, r.customer_id, { name: b.name, actor: req.actor, rfqId: id }); }
      catch (e) { if (e instanceof NameError) throw new Coded(e.code === 'exists' ? 409 : 422, e.code, e.message); throw e; }
    });
  }

  /** A person decides the possible duplicate is not one (or goes ahead anyway): the hold on partner requests is released, with a note. Recorded. */
  @Post(':id/release-hold') @HttpCode(200)
  async release(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().trim().min(3).max(300) }), body, 'Write a short note on why it is released.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      try { await releaseHold(tx, id, req.actor, b.note); } catch (e) { throw new Coded(409, 'no_hold', e instanceof Error ? e.message : 'Nothing to release.'); }
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'rfq.hold_released', data: { note: b.note } });
      await audit(tx, { actor: req.actor, action: 'rfq.hold_released', entity: 'rfq', entityId: id, data: { note: b.note } });
      return { ok: true };
    });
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
    const b = parse(z.object({ subject: z.string().max(300).optional(), body: z.string().max(20000).optional(), language: z.enum(['en', 'ar', 'both']).optional(), cc: z.array(z.string().trim().toLowerCase().email()).max(10).optional() }).strict(), body);
    if (!UUID.test(mid)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await this.visible(req, tx, id);
      this.mustEdit(req, r);
      const m = (await tx.query(`SELECT id, status, kind FROM rfq_message WHERE id = $1 AND rfq_id = $2`, [mid, id])).rows[0];
      if (!m) throw notFound();
      if (String(m.kind).startsWith('partner_')) throw new Coded(409, 'partner_draft', 'A message to a freight partner is edited under Partner prices, where the check that keeps the customer out of it runs.');
      if (m.status !== 'draft') throw new Coded(409, 'not_a_draft', 'Only a draft can be edited.');
      const set: string[] = []; const vals: unknown[] = [];
      const add = (c: string, v: unknown) => { if (v !== undefined) { set.push(`${c} = $${vals.length + 2}`); vals.push(v); } };
      add('subject', b.subject); add('body', b.body); add('language', b.language); add('cc_addrs', b.cc);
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
