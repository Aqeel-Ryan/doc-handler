import { bookingStageFromMilestone } from '@marsa/module-tracking';
import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Patch, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { ApprovalError, ApprovalGate, pgApprovalStore, audit } from '@marsa/kernel';
import { findMail, googleConfig, microsoftConfig } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { bookings, hashId, sanctions, inboundMailKey, type MailText } from '@marsa/module-workflow';
import { jsonReaderFromEnv } from '@marsa/platform';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Core, InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';

const B = bookings;
const Fields = z.object({
  client_name: z.string().max(200).nullable(), shipper_name: z.string().max(200).nullable(), consignee_name: z.string().max(200).nullable(), notify_name: z.string().max(200).nullable(),
  direction: z.enum(['import', 'export', 'transit']).nullable(), mode: z.enum(['FCL', 'LCL']).nullable(),
  origin_country: z.string().length(2).nullable(), origin_port: z.string().max(100).nullable(), destination_country: z.string().length(2).nullable(), destination_port: z.string().max(100).nullable(),
  incoterm: z.string().max(10).nullable(), commodity: z.string().max(300).nullable(), container_type: z.string().max(10).nullable(), container_count: z.number().int().positive().nullable(),
  packages: z.number().int().positive().nullable(), weight_kg: z.number().positive().nullable(), volume_cbm: z.number().positive().nullable(), ready_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
}).partial().strict();
const Choose = z.union([z.object({ client_id: z.string().uuid() }).strict(), z.object({ create: z.object({ name: z.string().min(2).max(200), cr_no: z.string().max(30).nullish(), tax_no: z.string().max(30).nullish(), domain: z.string().max(100).nullish() }).strict() }).strict()]);
const Cancel = z.object({ reason: z.string().min(2).max(300) }).strict();
const MappingZ = z.object({ name: z.number().int().min(0).max(39), cr_no: z.number().int().min(0).max(39), tax_no: z.number().int().min(0).max(39), email: z.number().int().min(0).max(39), domain: z.number().int().min(0).max(39), alias: z.number().int().min(0).max(39) }).partial().strict();
const NoticePref = z.object({ channel: z.enum(['email', 'whatsapp', 'both']), whatsapp: z.string().max(30).nullish() }).strict();
const Merge = z.object({ winner_id: z.string().uuid(), loser_id: z.string().uuid() }).strict();
const Settings = z.object({ adapter: z.enum(['native', 'file', 'rest', 'cargowise']), settings: z.object({ url: z.string().max(300), secret_env: z.string().max(60), header: z.string().max(60), template: z.string().max(20000), username_env: z.string().max(60), password_env: z.string().max(60), enterprise: z.string().max(60), server: z.string().max(60), company: z.string().max(60) }).partial().strict() }).strict();

/**
 * The Bookings module: an email (or a person) becomes a booking, the client is matched against the client master, what is missing becomes a list and a drafted
 * email, and a ready booking is pushed to the company's TMS (or a file) after a person approves it. Reads run as the person (a booking on a shipment follows the
 * shipment's scope); changes first look the booking up as the person (404, never 403), then work company-wide. Nothing here sends mail.
 */
@InModule('ops_docs')
@Controller()
export class BookingsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private actor(req: AuthedRequest) {
    if (!req.session) throw new NotFoundException();
    return { label: req.actor, userId: req.session.userId, role: req.session.role };
  }
  private run<T>(req: AuthedRequest, fn: (tx: Parameters<Parameters<typeof withTenant<T>>[2]>[0]) => Promise<T>) {
    return withTenant(this.deps.db, req.tenantId, fn).catch((e) => workflowHttpError(e));
  }
  private async change<T>(req: AuthedRequest, id: string, fn: (tx: Parameters<Parameters<typeof withTenant<T>>[2]>[0]) => Promise<T>) {
    if (!(await this.run(req, async (tx) => (await tx.query(`SELECT 1 FROM booking WHERE id = $1`, [id])).rows[0]))) throw new NotFoundException('Not found.');
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)).catch((e) => workflowHttpError(e));
  }

  @Need('shipment.view')
  @Get('bookings')
  list(@Req() req: AuthedRequest, @Query('tab') tab?: string) {
    return this.run(req, (tx) => B.listBookings(tx, (['to_review', 'waiting_client', 'ready'] as const).find((t) => t === tab) ?? 'all'));
  }

  /**
   * Everything the Bookings screen needs in one read: a row per booking with its stage (received, checked, booked, in transit, arrived, delivered), what is wrong or waited
   * for, who has it, the four numbers above the list, and the latest activity. Stages after "booked" come from the shipment's milestones. Read as the person.
   */
  @Need('shipment.view')
  @Get('bookings/board')
  async board(@Req() req: AuthedRequest) {
    return this.run(req, async (tx) => {
      const rows = (await tx.query(
        `SELECT b.id, b.reference, b.status, b.mode, b.direction, b.container_type, b.container_count, b.origin_country, b.origin_port, b.destination_country, b.destination_port,
                b.missing, b.missing_message, b.external_ref, b.pushed_at, b.created_at, b.shipment_id, COALESCE(c.name, b.client_name) AS client_name,
                u.display_name AS who, b.assignee_user_id,
                m.kind AS last_kind, m.occurred_at AS last_at,
                (b.shipment_id IS NOT NULL AND (EXISTS (SELECT 1 FROM tracking_flag f WHERE f.shipment_id = b.shipment_id AND f.status = 'open') OR EXISTS (SELECT 1 FROM port_event e WHERE e.shipment_id = b.shipment_id AND e.status = 'proposed'))) AS changed
         FROM booking b
         LEFT JOIN client c ON c.id = b.client_id
         LEFT JOIN app_user u ON u.id = b.assignee_user_id
         LEFT JOIN LATERAL (SELECT kind, occurred_at FROM shipment_milestone WHERE shipment_id = b.shipment_id ORDER BY occurred_at DESC LIMIT 1) m ON true
         WHERE b.status <> 'cancelled' ORDER BY b.created_at DESC`)).rows;
      const missingOf = (r: { missing: Array<{ label?: string; who?: string }> | null }) => (Array.isArray(r.missing) ? r.missing : []);
      const board = rows.map((r) => {
        const missing = missingOf(r);
        const waiting = r.status === 'needs_info' && missing.length > 0 && missing.every((m) => m.who === 'client') && !!r.missing_message?.asked_at;
        let stage: 'received' | 'checked' | 'booked' | 'in_transit' | 'arrived' | 'delivered' = r.status === 'pushed' ? 'booked' : r.status === 'ready' ? 'checked' : 'received';
        if (stage === 'booked') {
          stage = bookingStageFromMilestone(r.last_kind) ?? stage;
        }
        const status = stage === 'received' ? (waiting ? 'waiting' : 'to_check') : stage;
        return {
          id: r.id, reference: r.reference, client_name: r.client_name, mode: r.mode, direction: r.direction, container_type: r.container_type, container_count: r.container_count,
          origin: { country: r.origin_country, port: r.origin_port }, destination: { country: r.destination_country, port: r.destination_port },
          stage, status, todo: stage === 'received' || stage === 'checked',
          missing: missing.map((m) => m.label).filter(Boolean).slice(0, 4), missing_count: missing.length, asked_at: r.missing_message?.asked_at ?? null,
          external_ref: r.external_ref, last_at: r.last_at, changed: !!r.changed, who: r.who, who_id: r.assignee_user_id, created_at: r.created_at,
        };
      });
      const week = new Date(Date.now() - 7 * 86_400_000);
      const kpi = (await tx.query(
        `SELECT (SELECT count(*)::int FROM booking b WHERE b.status <> 'cancelled' AND b.shipment_id IS NOT NULL AND (
                   EXISTS (SELECT 1 FROM tracking_flag f WHERE f.shipment_id = b.shipment_id AND f.status = 'open')
                   OR EXISTS (SELECT 1 FROM port_event e WHERE e.shipment_id = b.shipment_id AND e.status = 'proposed'))) AS with_change,
                (SELECT count(*)::int FROM port_event WHERE received_at >= $1) AS changes_week,
                (SELECT count(*)::int FROM booking b JOIN shipment_milestone m ON m.shipment_id = b.shipment_id AND m.kind = 'delivered' AND m.occurred_at >= $1 WHERE b.status <> 'cancelled') AS delivered_week`, [week])).rows[0];
      const activity = (await tx.query(
        `SELECT e.at, e.summary, e.kind, b.id AS booking_id, b.reference FROM booking_event e JOIN booking b ON b.id = e.booking_id WHERE b.status <> 'cancelled' ORDER BY e.at DESC LIMIT 14`)).rows;
      return {
        rows: board, activity,
        kpis: { with_change: kpi.with_change as number, in_transit: board.filter((b) => b.stage === 'in_transit').length, delivered_week: kpi.delivered_week as number, changes_week: kpi.changes_week as number },
      };
    });
  }

  @Need('shipment.view')
  @Get('bookings/counts')
  async counts(@Req() req: AuthedRequest) {
    const all = await this.run(req, (tx) => B.listBookings(tx));
    return { to_review: all.filter((b) => b.tab === 'to_review').length, waiting_client: all.filter((b) => b.tab === 'waiting_client').length, ready: all.filter((b) => b.tab === 'ready').length };
  }

  @Need('shipment.view')
  @Get('bookings/tms-settings')
  async settings(@Req() req: AuthedRequest) { return this.run(req, (tx) => B.tmsSettings(tx)); }

  @Need('booking.push')
  @Post('bookings/tms-settings')
  @HttpCode(200)
  async setSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Settings, body, messagesOnly);
    const a = this.actor(req);
    await withoutViewer(() => this.run(req, (tx) => B.setTmsSettings(tx, a.label, b.adapter, b.settings)));
    return { ok: true };
  }

  @Core()
  @Need('shipment.view')
  @Get('clients')
  clients(@Req() req: AuthedRequest, @Query('q') q?: string) {
    return this.run(req, async (tx) => (await tx.query(`SELECT id, name, cr_no, tax_no, domains, notice_channel, notice_whatsapp, language, timezone FROM client WHERE merged_into IS NULL AND ($1::text IS NULL OR name ILIKE '%' || $1 || '%') ORDER BY name LIMIT 100`, [q?.slice(0, 100) ?? null])).rows);
  }
  /** How this customer wants shipment notices: email, WhatsApp or both (Telegram is never a customer channel). Drafts follow it; sending is still a person's approval. */
  @Core()
  @Need('client.manage')
  @Get('clients/:id/notice-preference')
  async noticePref(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = (await this.run(req, (tx) => tx.query(`SELECT notice_channel AS channel, notice_whatsapp AS whatsapp FROM client WHERE id = $1`, [id]))).rows[0];
    if (!r) throw new NotFoundException('Not found.');
    return r;
  }
  @Core()
  @Need('client.manage')
  @Post('clients/:id/notice-preference')
  @HttpCode(200)
  async setNoticePref(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(NoticePref, body, messagesOnly);
    try { return await this.run(req, (tx) => B.setNoticePreference(tx, this.actor(req).label, id, { channel: b.channel, whatsapp: b.whatsapp })); } catch (e) { return workflowHttpError(e); }
  }
  /** The language drafts to this customer are written in: English (the default), Arabic or both (D-64). */
  @Core()
  @Need('client.manage')
  @Get('clients/:id/language')
  async clientLanguage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = (await this.run(req, (tx) => tx.query(`SELECT language FROM client WHERE id = $1`, [id]))).rows[0];
    if (!r) throw new NotFoundException('Not found.');
    return r;
  }
  @Core()
  @Need('client.manage')
  @Post('clients/:id/language')
  @HttpCode(200)
  async setClientLanguage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ language: z.enum(['en', 'ar', 'both']) }).strict(), body, messagesOnly);
    return this.run(req, async (tx) => {
      const r = await tx.query(`UPDATE client SET language = $2 WHERE id = $1 RETURNING language`, [id, b.language]);
      if (!r.rowCount) throw new NotFoundException('Not found.');
      await audit(tx, { actor: this.actor(req).label, action: 'client.language_set', entity: 'client', entityId: id, data: { language: b.language } });
      return r.rows[0];
    });
  }
  /** The customer's own time zone, for when their reminders are due (empty = the company's). */
  @Core()
  @Need('client.manage')
  @Post('clients/:id/timezone')
  @HttpCode(200)
  async setClientTimezone(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ timezone: z.string().max(64).nullable() }).strict(), body, messagesOnly);
    if (b.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); } catch { throw new BadRequestException('That is not a time zone.'); } }
    return this.run(req, async (tx) => {
      const r = await tx.query(`UPDATE client SET timezone = $2 WHERE id = $1 RETURNING timezone`, [id, b.timezone]);
      if (!r.rowCount) throw new NotFoundException('Not found.');
      await audit(tx, { actor: this.actor(req).label, action: 'client.timezone_set', entity: 'client', entityId: id, data: { timezone: b.timezone } });
      return r.rows[0];
    });
  }
  @Core()
  @Need('client.manage')
  @Get('clients/duplicates')
  async duplicates(@Req() req: AuthedRequest) {
    return { groups: await this.run(req, (tx) => B.duplicateGroups(tx)), log: await this.run(req, (tx) => B.mergeLog(tx)) };
  }
  /** A person confirms each merge: the screen sends the pair it showed. Audited, and undoable. */
  @Core()
  @Need('client.manage')
  @Post('clients/merge')
  @HttpCode(200)
  async merge(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Merge, body, messagesOnly);
    const a = this.actor(req);
    return { merge_id: await withoutViewer(() => this.run(req, (tx) => B.mergeClients(tx, a.label, b.winner_id, b.loser_id))) };
  }
  @Core()
  @Need('client.manage')
  @Post('clients/merge/:id/undo')
  @HttpCode(200)
  async undo(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const a = this.actor(req);
    await withoutViewer(() => this.run(req, (tx) => B.undoMerge(tx, a.label, id)));
    return { ok: true };
  }

  /** The import wizard, three calls with the same file (nothing is kept on the server between them): preview (columns and a guess), validate (the report), commit (save). */
  private async table(file: { buffer: Buffer; originalname: string } | undefined) {
    if (!file) throw new BadRequestException('Choose a file.');
    return B.parseTable(new Uint8Array(file.buffer), file.originalname).catch((e) => workflowHttpError(e));
  }
  private mapping(raw: unknown) {
    try { return parse(MappingZ, typeof raw === 'string' ? JSON.parse(raw) : raw, messagesOnly); } catch (e) { if (e instanceof BadRequestException) throw e; throw new BadRequestException('The column choices are not readable.'); }
  }
  @Core()
  @Need('client.manage')
  @Post('clients/import/preview')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async importPreview(@UploadedFile() file: { buffer: Buffer; originalname: string } | undefined) {
    const t = await this.table(file);
    return { headers: t.headers, sample: t.rows.slice(0, 5), rows: t.rows.length, suggested: B.suggestMapping(t.headers), fields: B.IMPORT_FIELDS };
  }
  @Core()
  @Need('client.manage')
  @Post('clients/import/validate')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async importValidate(@Req() req: AuthedRequest, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined, @Body('mapping') mapping: unknown) {
    const t = await this.table(file);
    return this.run(req, (tx) => B.validateImport(tx, t, this.mapping(mapping)));
  }
  @Core()
  @Need('client.manage')
  @Post('clients/import/commit')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  async importCommit(@Req() req: AuthedRequest, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined, @Body('mapping') mapping: unknown) {
    const t = await this.table(file);
    const a = this.actor(req);
    const m = this.mapping(mapping);
    return withoutViewer(() => this.run(req, (tx) => B.commitImport(tx, a.label, t, m, file!.originalname)));
  }

  @Need('shipment.view')
  @Get('bookings/:id')
  async one(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.run(req, (tx) => B.getBooking(tx, id));
    if (!r) throw new NotFoundException();
    return { ...r, content_hash: B.payloadHash(B.payloadOf(r.booking, r.lines.map((l) => ({ line_no: l.line_no, description: l.description, hs_code: l.hs_code, packages: l.packages, gross_kg: l.gross_kg == null ? null : Number(l.gross_kg), net_kg: l.net_kg == null ? null : Number(l.net_kg), volume_cbm: l.volume_cbm == null ? null : Number(l.volume_cbm) })))) };
  }

  @Need('shipment.create')
  @Post('bookings')
  @HttpCode(201)
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const f = parse(Fields, body ?? {}, messagesOnly);
    const a = this.actor(req);
    return withoutViewer(() => this.run(req, (tx) => B.createManual(tx, a, f, this.deps.now())));
  }

  /** From an Inbox item: the text kept with the item (company policy), else fetched from the mailbox now. Never stored by this route. */
  @Need('shipment.create')
  @Post('bookings/from-item/:itemId')
  @HttpCode(201)
  async fromItem(@Req() req: AuthedRequest, @Param('itemId', ParseUUIDPipe) itemId: string) {
    const a = this.actor(req);
    const item = await this.run(req, async (tx) => (await tx.query(`SELECT id, subject, from_addr, received_at, body_text, mail_hash, data, (SELECT mailbox FROM inbound_mail m WHERE m.mail_hash = inbound_triage.mail_hash LIMIT 1) AS mailbox FROM inbound_triage WHERE id = $1`, [itemId])).rows[0]);
    if (!item) throw new NotFoundException('Not found.');
    let text: MailText | null = item.body_text ? { messageId: null, from: item.from_addr, to: [], subject: item.subject ?? '', body: item.body_text, date: item.received_at ? new Date(item.received_at) : null, inReplyTo: [], references: [] } : null;
    if (!text) {
      const d = item.data as { message_id?: string; mailbox_id?: string; provider_id?: string | null };
      const found = await findMail(this.deps, { google: googleConfig(), microsoft: microsoftConfig() }, req.tenantId, item.received_at ? new Date(item.received_at) : null,
        (m) => hashId(inboundMailKey({ messageId: m.messageId, from: m.from, date: m.date, subject: m.subject })) === String(item.mail_hash).trim(),
        { messageId: d.message_id ?? null, mailboxId: d.mailbox_id ?? null, providerId: d.provider_id ?? null, preferAddress: item.mailbox ?? null }).catch(() => null);
      if (!found) throw new BadRequestException('The text of this mail is not kept (company setting) and it could not be fetched from the mailbox. Open the mail, then start the booking by hand.');
      const m = found.mail;
      text = { messageId: m.messageId, from: m.from, fromName: m.fromName ?? null, to: m.to, cc: m.cc, subject: m.subject, body: m.bodyText, date: m.date, inReplyTo: m.inReplyTo, references: m.references, attachmentNames: m.attachments.map((x) => x.filename) };
    }
    return withoutViewer(() => this.run(req, (tx) => B.createFromMail(tx, a, { text: text!, reader: jsonReaderFromEnv(), now: this.deps.now(), itemId })));
  }

  @Need('shipment.create')
  @Patch('bookings/:id')
  update(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const f = parse(Fields, body, messagesOnly);
    const a = this.actor(req);
    return this.change(req, id, (tx) => B.update(tx, a, id, f, this.deps.now()));
  }
  @Need('shipment.create')
  @Post('bookings/:id/client')
  @HttpCode(200)
  client(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const c = parse(Choose, body, messagesOnly);
    const a = this.actor(req);
    return this.change(req, id, (tx) => B.chooseClient(tx, a, id, 'client_id' in c ? { clientId: c.client_id } : { create: { name: c.create.name, cr_no: c.create.cr_no, tax_no: c.create.tax_no, domain: c.create.domain } }, this.deps.now()));
  }
  @Need('shipment.create')
  @Post('bookings/:id/asked')
  @HttpCode(200)
  asked(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const a = this.actor(req);
    return this.change(req, id, (tx) => B.markAsked(tx, a, id));
  }
  @Need('shipment.create')
  @Post('bookings/:id/packing-list')
  @HttpCode(200)
  async packing(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const a = this.actor(req);
    return { lines: await this.change(req, id, (tx) => B.linesFromPackingList(tx, a, id, this.deps.now())) };
  }
  @Need('shipment.create')
  @Post('bookings/:id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Cancel, body, messagesOnly);
    const a = this.actor(req);
    await this.change(req, id, (tx) => B.cancel(tx, a, id, b.reason));
    return { ok: true };
  }

  /**
   * Push (or retry a push that failed) to the company's TMS or file. The person pressing it is the approval, recorded against the exact content they saw
   * (`content_hash` from GET /bookings/:id); a booking that changed since is refused and must be read again.
   */
  @Need('booking.push')
  @Post('bookings/:id/push')
  @HttpCode(200)
  async push(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { content_hash } = parse(z.object({ content_hash: z.string().length(64) }).strict(), body, messagesOnly);
    const a = this.actor(req);
    const res = await this.change(req, id, async (tx) => {
      const got = await B.getBooking(tx, id);
      if (!got) throw new NotFoundException();
      const hash = B.payloadHash(B.payloadOf(got.booking, got.lines.map((l) => ({ line_no: l.line_no, description: l.description, hs_code: l.hs_code, packages: l.packages, gross_kg: l.gross_kg == null ? null : Number(l.gross_kg), net_kg: l.net_kg == null ? null : Number(l.net_kg), volume_cbm: l.volume_cbm == null ? null : Number(l.volume_cbm) }))));
      if (hash !== content_hash) throw new BadRequestException('The booking changed after you opened it. Read it again before booking.');
      const cfg = await B.tmsSettings(tx);
      let grant;
      try { grant = await new ApprovalGate(pgApprovalStore(tx), this.deps.now, undefined, sanctions.sanctionsGuard(tx)).approveAndConsume({ kind: 'tms_push', subjectType: 'booking', subjectId: id, contentHash: hash, actor: req.actor }); }
      catch (e) { if (e instanceof ApprovalError) throw new BadRequestException(e.message); throw e; }
      return B.pushApprovedBooking(tx, a, id, B.adapterFor(cfg.adapter, cfg.settings), grant);
    });
    return res;
  }
}
