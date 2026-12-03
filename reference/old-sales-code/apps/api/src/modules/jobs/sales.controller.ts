import { Body, Controller, Delete, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { normaliseAddress } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import {
  jobScopeSql, acceptCustomerQuote, applyAmendment, replyAttachment, rereadReply, draftFollowup, enterQuoteByHand, receivedReplies, cancelDraft, dismissAmendment, closeSourcing, draftCustomerQuote, editDraft, extendSourcing, importPartners, listPartners, parsePartnerCsv, PARTNER_TEMPLATE_CSV,
  deselectQuote, rates, redraftInLanguage, rejectCustomerQuote, removeLane, salesSettings, salesView, selectQuote, startSourcing, updatePartner, WorkflowError,
} from '@marsa/module-workflow';
import { quoteDuties } from './quote-duties.ts';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { sendingInfo } from './mailbox-info.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { assertModuleFor, InAnyModule, InModule } from '../../common/module.guard.ts';
import { mayViewMargin, withoutMargins } from '../../common/margin.ts';

const HandQuoteBody = z.object({
  currency: z.string().trim().length(3), unit_amount: z.number().positive().max(10_000_000), unit: z.enum(['per_container', 'per_cbm', 'lump_sum']),
  transit_days: z.number().int().positive().max(200).nullable().optional(), etd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), carrier: z.string().trim().max(120).nullable().optional(), notes: z.string().trim().max(400).nullable().optional(), unit_said: z.string().trim().max(30).nullable().optional(),
}).strict();
const FollowupBody = z.object({ text: z.string().trim().max(3000).optional() }).strict();
const Import = z.object({ csv: z.string().min(1).max(2_000_000) }).strict();
const PartnerPatch = z.object({
  active: z.boolean().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  emails: z.array(z.string().trim().toLowerCase().max(200)).min(1).max(20).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
}).strict();
const Settings = z.object({
  default_margin_pct: z.number().min(0).lt(100),
  rfq_wait_hours: z.number().int().min(1).max(720),
  quote_currency: z.string().trim().length(3).transform((s) => s.toUpperCase()),
  quote_valid_days: z.number().int().min(1).max(90),
}).strict();
const Extend = z.object({ hours: z.number().int().min(1).max(720) }).strict();
// margin_pct IS Sales' confirmation of the margin for this shipment; omitted, the margin confirmed earlier for the chosen quote is reused (or nothing is drafted).
const Margin = z.object({ margin_pct: z.number().min(0).lt(100).optional(), note: z.string().trim().max(500).optional(), clearance_included: z.boolean().optional() }).strict();
const Draft = z.object({
  to: z.array(z.string().max(200)).max(20).optional(), cc: z.array(z.string().max(200)).max(20).optional(),
  subject: z.string().trim().min(1).max(300).optional(), body: z.string().min(1).max(20_000).optional(),
}).strict();

/**
 * The Sales workflow's routes: the freight-partner database, the sourcing steps of a job, the quotation, and the drafts.
 * Nothing here sends; sending a draft is POST /job-messages/:id/send in the send controller, which only a person can call.
 */
@InModule('sales')
@Controller()
export class SalesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** The partner database belongs to Sales (and the Owner and Managers, who see every department). */
  private async salesOnly(req: AuthedRequest) {
    const s = req.session;
    if (!s || !(s.functions.includes('sales') || s.role === 'owner' || s.role === 'manager')) {
      await recordDenial(this.deps, req, 'partner.manage', { reason: 'not_sales' });
      throw new ForbiddenException('The freight partners are managed by Sales.');
    }
  }

  /** A reply belongs to the module of what it answers: a freight partner's to Sales, a haulier's to Transport. */
  private async assertReplyModule(req: AuthedRequest, jobId: string, replyId: string) {
    const purpose = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT purpose FROM partner_reply WHERE id = $1 AND job_id = $2`, [replyId, jobId])).rows[0]?.purpose as string | undefined);
    if (!purpose) throw new NotFoundException('Not found.');
    await assertModuleFor(this.deps, req, purpose === 'haulage' ? 'transport' : 'sales');
  }

  private run<T>(req: AuthedRequest, fn: Parameters<typeof withTenant<T>>[2]) {
    return withTenant(this.deps.db, req.tenantId, fn).catch(workflowHttpError);
  }

  // ── freight partners ──

  @Need('partner.manage')
  @Get('partners')
  async partners(@Req() req: AuthedRequest) {
    await this.salesOnly(req);
    return withTenant(this.deps.db, req.tenantId, listPartners);
  }

  @Need('partner.manage')
  @Get('partners/template.csv')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="freight-partners-template.csv"')
  async template(@Req() req: AuthedRequest) {
    await this.salesOnly(req);
    return PARTNER_TEMPLATE_CSV;
  }

  /** The company's partners and the lanes they serve, as CSV text. Bad rows are reported by line and skipped; the rest load. */
  @Need('partner.manage')
  @Post('partners/import')
  @HttpCode(200)
  async import(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.salesOnly(req);
    const b = parse(Import, body, messagesOnly);
    const { rows, problems } = parsePartnerCsv(b.csv);
    if (!rows.length) return { imported: null, problems };
    const skipped = new Set(problems.map((p) => p.line)).size;
    const imported = await withTenant(this.deps.db, req.tenantId, (tx) => importPartners(tx, rows, req.actor, skipped));
    return { imported, problems };
  }

  @Need('partner.manage')
  @Patch('partners/:id')
  async patchPartner(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.salesOnly(req);
    const b = parse(PartnerPatch, body, messagesOnly);
    const row = await this.run(req, (tx) => updatePartner(tx, id, b, req.actor));
    if (!row) throw new NotFoundException();
    return row;
  }

  @Need('partner.manage')
  @Delete('partners/lanes/:id')
  @HttpCode(200)
  async deleteLane(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.salesOnly(req);
    if (!(await withTenant(this.deps.db, req.tenantId, (tx) => removeLane(tx, id, req.actor)))) throw new NotFoundException();
    return { ok: true };
  }

  /**
   * The Quotes screen in one read: a row per quote request (a job) with where it stands for the customer (to check, price known, quote sent, accepted, lost), who has it, the four
   * numbers above the list, and the latest sales activity. Read as the person, so only the jobs they may see.
   */
  @Need('job.view')
  @Get('sales/quotes-board')
  async quotesBoard(@Req() req: AuthedRequest) {
    const actor = workflowActor(req);
    const scope = jobScopeSql(actor, 'j', 1);   // only the jobs this person may see (MARSA-SEC-002): their departments, and a Sales manager's own jobs
    return this.run(req, async (tx) => {
      const rows = (await tx.query(
        `SELECT j.id, j.reference, j.customer_name, j.mode, j.direction, j.container_type, j.container_count, j.origin_country, j.origin_port, j.destination_country, j.destination_port,
                j.stage, j.status, j.current_department, j.created_at, u.display_name AS who, j.assignee_user_id, j.allocated_to_user_id, al.display_name AS allocated_to,
                q.status AS quote_status, q.created_at AS quote_at, q.valid_until,
                (SELECT count(*)::int FROM job_message m WHERE m.job_id = j.id AND m.status = 'draft') AS drafts,
                (SELECT count(*)::int FROM partner_quote pq WHERE pq.job_id = j.id AND pq.purpose = 'freight' AND pq.status <> 'stale') AS prices
         FROM job j
         LEFT JOIN app_user u ON u.id = j.assignee_user_id
         LEFT JOIN app_user al ON al.id = j.allocated_to_user_id
         LEFT JOIN LATERAL (SELECT status, created_at, valid_until FROM customer_quote WHERE job_id = j.id AND status <> 'superseded' ORDER BY version DESC LIMIT 1) q ON true
         WHERE ${scope.sql}
         ORDER BY CASE WHEN j.current_department = 'sales' AND j.stage IN ('enquiry', 'sourcing') THEN 0 ELSE 1 END, j.created_at DESC`, scope.params)).rows;
      const board = rows.map((r) => {
        const inSales = r.current_department === 'sales';
        let status: 'to_check' | 'price_known' | 'sent' | 'accepted' | 'lost';
        if (['lost', 'cancelled'].includes(r.status)) status = 'lost';
        else if (!inSales || r.stage === 'booked' || r.status === 'won' || r.quote_status === 'accepted') status = 'accepted';
        else if (r.stage === 'awaiting' || r.quote_status === 'sent') status = 'sent';
        else if (r.stage === 'compare' || r.stage === 'quote') status = 'price_known';
        else status = 'to_check';
        const stage = !inSales ? 'booked' : r.stage;
        return {
          id: r.id, reference: r.reference, client_name: r.customer_name, mode: r.mode, direction: r.direction, container_type: r.container_type, container_count: r.container_count,
          origin: { country: r.origin_country, port: r.origin_port }, destination: { country: r.destination_country, port: r.destination_port },
          stage, status, todo: status === 'to_check' || status === 'price_known' || (status === 'accepted' && inSales && r.status === 'open'),
          who: r.who, who_id: r.assignee_user_id, allocated_to: r.allocated_to, allocated_to_id: r.allocated_to_user_id, drafts: r.drafts, prices: r.prices, stage_key: r.stage, in_sales: inSales, valid_until: r.valid_until, sent_at: r.quote_status === 'sent' ? r.quote_at : null,
          department: r.current_department, created_at: r.created_at,
        };
      });
      const week = new Date(Date.now() - 7 * 86_400_000);
      const scope2 = jobScopeSql(actor, 'j', 2);
      const hours = (await tx.query(
        `SELECT EXTRACT(EPOCH FROM (q.created_at - j.created_at)) / 3600 AS h FROM customer_quote q JOIN job j ON j.id = q.job_id WHERE q.status IN ('sent', 'accepted') AND q.created_at >= $1 AND ${scope2.sql}`, [week, ...scope2.params])).rows.map((r) => Number(r.h)).filter((h) => h >= 0).sort((a, b) => a - b);
      const median = hours.length ? (hours.length % 2 ? hours[(hours.length - 1) / 2]! : (hours[hours.length / 2 - 1]! + hours[hours.length / 2]!) / 2) : null;
      const activity = (await tx.query(
        `SELECT e.created_at AS at, e.summary, e.kind, j.id AS job_id, j.reference FROM job_event e JOIN job j ON j.id = e.job_id WHERE (e.department = 'sales' OR e.department IS NULL) AND ${scope.sql} ORDER BY e.created_at DESC LIMIT 14`, scope.params)).rows;
      return {
        rows: board, activity,
        kpis: { to_handle: board.filter((b) => b.status === 'to_check').length, waiting: board.filter((b) => b.status === 'sent').length, accepted: board.filter((b) => b.status === 'accepted').length, median_hours: median },
      };
    });
  }

  @Need('partner.manage')
  @Get('sales/settings')
  async getSettings(@Req() req: AuthedRequest) {
    await this.salesOnly(req);
    return withTenant(this.deps.db, req.tenantId, salesSettings);
  }

  @Need('partner.manage')
  @Post('sales/settings')
  @HttpCode(200)
  async setSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.salesOnly(req);
    const b = parse(Settings, body, messagesOnly);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM ref_currency WHERE code = $1`, [b.quote_currency])).rowCount) throw new WorkflowError('invalid', 'That is not a currency code.');
      // A company created before these settings existed has no row yet: insert, or update the one it has.
      await tx.query(
        `INSERT INTO company_setting (tenant_id, default_margin_pct, rfq_wait_hours, quote_currency, quote_valid_days, updated_by)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id) DO UPDATE SET default_margin_pct = EXCLUDED.default_margin_pct, rfq_wait_hours = EXCLUDED.rfq_wait_hours,
           quote_currency = EXCLUDED.quote_currency, quote_valid_days = EXCLUDED.quote_valid_days, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [b.default_margin_pct, b.rfq_wait_hours, b.quote_currency, b.quote_valid_days, req.actor]);
      await audit(tx, { actor: req.actor, action: 'sales.settings_changed', entity: 'tenant', entityId: null, data: b });
      return salesSettings(tx);
    }).catch(workflowHttpError);
  }

  // ── a job's Sales panel ──

  @Need('job.view')
  @Get('jobs/:id/sales')
  async sales(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const view = await this.run(req, (tx) => salesView(tx, actor, id, this.deps.now()));
    // What the person's mailbox can do: sending is a person's one click.
    const { mailbox } = await sendingInfo(this.deps.db, req.tenantId, actor.userId);
    const mayMargin = await mayViewMargin(this.deps, req);
    // The margin a rule suggests for the chosen quote's line: only for people who may see margins; Sales still confirms it.
    const suggestion = mayMargin ? await this.run(req, async (tx) => {
      const job = (await tx.query(`SELECT * FROM job WHERE id = $1`, [id])).rows[0];
      const pq = job?.selected_quote_id ? (await tx.query(`SELECT partner_id FROM partner_quote WHERE id = $1`, [job.selected_quote_id])).rows[0] : null;
      return job ? rates.suggestMargin(tx, job, pq?.partner_id ?? null) : null;
    }) : null;
    return { ...(mayMargin ? { ...view, margin_suggestion: suggestion } : withoutMargins(view)), mailbox };
  }

  @Need('job.work')
  @Post('jobs/:id/sourcing/start')
  @HttpCode(200)
  async start(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return this.run(req, (tx) => startSourcing(tx, actor, id, this.deps.now()));
  }

  @Need('job.work')
  @Post('jobs/:id/sourcing/extend')
  @HttpCode(200)
  async extend(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Extend, body, messagesOnly);
    return { deadline: await this.run(req, (tx) => extendSourcing(tx, actor, id, b.hours, this.deps.now())) };
  }

  @Need('job.work')
  @Post('jobs/:id/sourcing/compare')
  @HttpCode(200)
  async compare(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const r = await this.run(req, (tx) => closeSourcing(tx, actor, id, 'manual', this.deps.now()));
    return { received: r.received, best: r.best?.quote.id ?? null, no_reply: r.noReply };
  }

  /** The partners' replies on this job: what was extracted, their own words, and what we have drafted back. */
  @InAnyModule('sales', 'transport') // the replies of freight partners are Sales', those of hauliers Transport's: the handler checks which
  @Need('job.view')
  @Get('jobs/:id/received-quotes')
  async received(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Query('purpose') purpose?: string) {
    await assertModuleFor(this.deps, req, purpose === 'haulage' ? 'transport' : 'sales');
    const actor = workflowActor(req);
    return this.run(req, (tx) => receivedReplies(tx, actor, id, purpose === 'haulage' ? 'haulage' : 'freight'));
  }

  /** The partner's own file (their rate sheet), as they sent it. Downloaded, never shown inline: it is a file from outside. */
  @InAnyModule('sales', 'transport') // the replies of freight partners are Sales', those of hauliers Transport's: the handler checks which
  @Need('job.view')
  @Get('jobs/:id/replies/:replyId/attachments/:attachmentId')
  async attachment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('replyId', ParseUUIDPipe) replyId: string, @Param('attachmentId', ParseUUIDPipe) attachmentId: string, @Res() res: Response) {
    await this.assertReplyModule(req, id, replyId);
    const actor = workflowActor(req);
    const a = await this.run(req, (tx) => replyAttachment(tx, actor, id, replyId, attachmentId));
    let bytes: Uint8Array;
    try {
      bytes = await this.deps.store.get(a.object_key);
    } catch {
      throw new NotFoundException('stored file not found');
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(a.filename)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.from(bytes));
  }

  /** The price from a reply that could not be read, entered by a person who read the email. */
  @InAnyModule('sales', 'transport') // the replies of freight partners are Sales', those of hauliers Transport's: the handler checks which
  @Need('job.work')
  @Post('jobs/:id/replies/:replyId/quote')
  @HttpCode(200)
  async handQuote(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('replyId', ParseUUIDPipe) replyId: string, @Body() body: unknown) {
    await this.assertReplyModule(req, id, replyId);
    const actor = workflowActor(req);
    const b = parse(HandQuoteBody, body, messagesOnly);
    await this.run(req, (tx) => enterQuoteByHand(tx, actor, id, replyId, b));
    return { ok: true };
  }

  /** Reads the stored reply again with today's rules: adds the quote if none was read, or corrects one the rules read wrongly. */
  @InAnyModule('sales', 'transport') // the replies of freight partners are Sales', those of hauliers Transport's: the handler checks which
  @Need('job.work')
  @Post('jobs/:id/replies/:replyId/reread')
  @HttpCode(200)
  async reread(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('replyId', ParseUUIDPipe) replyId: string) {
    await this.assertReplyModule(req, id, replyId);
    const actor = workflowActor(req);
    return this.run(req, (tx) => rereadReply(tx, actor, id, replyId, this.deps.now()));
  }

  /** A draft answer to the partner (a person edits and sends it). Their next reply is read like the first. */
  @InAnyModule('sales', 'transport') // the replies of freight partners are Sales', those of hauliers Transport's: the handler checks which
  @Need('job.work')
  @Post('jobs/:id/replies/:replyId/followup')
  @HttpCode(200)
  async followup(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('replyId', ParseUUIDPipe) replyId: string, @Body() body: unknown) {
    await this.assertReplyModule(req, id, replyId);
    const actor = workflowActor(req);
    const b = parse(FollowupBody, body ?? {}, messagesOnly);
    return this.run(req, (tx) => draftFollowup(tx, actor, id, replyId, b.text));
  }

  /** Takes back the choice of a partner quote ("Choose another"). Refused once a customer quote exists from it. */
  @Need('job.work')
  @Post('jobs/:id/quotes/unselect')
  @HttpCode(200)
  async unselect(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    await this.run(req, (tx) => deselectQuote(tx, actor, id));
    return { ok: true };
  }

  @Need('job.work')
  @Post('jobs/:id/quotes/:quoteId/select')
  @HttpCode(200)
  async select(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('quoteId', ParseUUIDPipe) quoteId: string) {
    const actor = workflowActor(req);
    await this.run(req, (tx) => selectQuote(tx, actor, id, quoteId));
    return { ok: true };
  }

  /** Write ONE draft again in English, Arabic or both before it is approved (D-64). The text is replaced; a kind with no template in that language is refused and says which. */
  @Need('job.work')
  @Post('jobs/:id/messages/:messageId/language')
  @HttpCode(200)
  async draftLanguage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('messageId', ParseUUIDPipe) messageId: string, @Body() body: { language?: unknown }) {
    const actor = workflowActor(req);
    return this.run(req, (tx) => redraftInLanguage(tx, actor, id, messageId, body?.language));
  }

  @Need('job.work')
  @Post('jobs/:id/customer-quote')
  @HttpCode(200)
  async customerQuote(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Margin, body, messagesOnly);
    // Duties and taxes appear only where the company pays customs for the customer (DDP, or "clearance included"); never with margin, never added to the price.
    return this.run(req, async (tx) => draftCustomerQuote(tx, actor, id, { marginPct: b.margin_pct, marginNote: b.note, now: this.deps.now(), duties: await quoteDuties(tx, id, !!b.clearance_included, this.deps.now()) }));
  }

  /** The customer said yes some other way (a phone call): record it. The booking confirmation is then drafted. */
  @Need('job.work')
  @Post('jobs/:id/customer-accepted')
  @HttpCode(200)
  async accepted(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    return this.run(req, (tx) => acceptCustomerQuote(tx, actor, id, 'person'));
  }

  /** The changes a customer's email asked for are applied (only while the job is in Sales) or dismissed. Never automatic. */
  @Need('job.work')
  @Post('jobs/:id/amendment/apply')
  @HttpCode(200)
  async applyAmendment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    await this.run(req, (tx) => applyAmendment(tx, actor, id));
    return { ok: true };
  }

  @Need('job.work')
  @Post('jobs/:id/amendment/dismiss')
  @HttpCode(200)
  async dismissAmendment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    await this.run(req, (tx) => dismissAmendment(tx, actor, id));
    return { ok: true };
  }

  @Need('job.work')
  @Post('jobs/:id/customer-declined')
  @HttpCode(200)
  async declined(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(z.object({ reason: z.string().trim().max(300).optional() }).strict(), body ?? {}, messagesOnly);
    await this.run(req, (tx) => rejectCustomerQuote(tx, actor, id, b.reason));
    return { ok: true };
  }

  // ── drafts ──

  @Need('job.work')
  @Patch('job-messages/:id')
  async editMessage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const actor = workflowActor(req);
    const b = parse(Draft, body, messagesOnly);
    const addr = (l?: string[]) => l?.map((a) => normaliseAddress(a) ?? a.trim().toLowerCase()).filter(Boolean);
    return this.run(req, (tx) => editDraft(tx, actor, id, { to: addr(b.to), cc: addr(b.cc), subject: b.subject, body: b.body }));
  }

  @Need('job.work')
  @Post('job-messages/:id/discard')
  @HttpCode(200)
  async discard(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    await this.run(req, (tx) => cancelDraft(tx, actor, id));
    return { ok: true };
  }
}

