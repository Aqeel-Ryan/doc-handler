import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { can, getPolicies } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { findMail, googleConfig, listMailboxes, liveAttachment, liveList, liveMessage, microsoftConfig } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { hashId, inbox, inboundMailKey } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Core } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { jobMessageView } from '../jobs/message-view.ts';

/** A job reference as it appears in mail: JOB-2026-0001. */
const JOB_REF = /\b[A-Z]{2,4}-\d{4}-\d{3,5}\b/g;
const HandOver = z.object({ to_user_id: z.string().uuid().optional(), team_id: z.string().uuid().optional(), note: z.string().max(500).optional() }).strict();
const Back = z.object({ note: z.string().max(500).optional() }).strict();
const Close = z.object({ reason: z.enum(inbox.CLOSE_REASONS), category: z.enum(inbox.UNMET_CATEGORIES).nullish(), note: z.string().max(500).optional() }).strict();

/**
 * The Inbox module: mail that needs a person, as items with exactly one owner (inbox/items.ts). Reading needs job.view; acting needs job.work.
 * Nothing here sends anything. The text of an item's mail is kept only as the company's mail_body_storage policy says.
 */
@Core()
@Controller()
export class InboxController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private actor(req: AuthedRequest) {
    if (!req.session) throw new NotFoundException();
    return { userId: req.session.userId, label: req.actor, role: req.session.role };
  }
  /** Reads run AS the person: row-level security hides items on shipments they cannot see, and unmatched items unless they are Owner, Manager or Operations. */
  private run<T>(req: AuthedRequest, fn: (tx: Parameters<Parameters<typeof withTenant<T>>[2]>[0]) => Promise<T>) {
    return withTenant(this.deps.db, req.tenantId, fn).catch((e) => workflowHttpError(e));
  }
  /** Changes: look the item up as the person first (one they cannot see is 404, never 403), then do the work company-wide, like every other changing route. */
  private async change<T>(req: AuthedRequest, id: string, fn: (tx: Parameters<Parameters<typeof withTenant<T>>[2]>[0]) => Promise<T>) {
    if (!(await this.run(req, (tx) => inbox.getItem(tx, id)))) throw new NotFoundException('Not found.');
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)).catch((e) => workflowHttpError(e));
  }

  @Need('job.view')
  @Get('inbox/items')
  items(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('status') status?: string, @Query('q') q?: string) {
    const a = this.actor(req);
    return this.run(req, (tx) => inbox.listItems(tx, a, { scope: scope === 'mine' ? 'mine' : 'all', status: status === 'closed' ? 'closed' : 'open', q }));
  }

  /** The mailboxes this person may read: their own, or every connected one for someone who manages the team (the rule of GET /mailboxes). */
  private async readable(req: AuthedRequest) {
    const all = can(req.principal, 'team.manage');
    return (await this.run(req, (tx) => listMailboxes(tx, all, req.session?.userId ?? null))).filter((m) => m.status === 'connected') as Array<{ id: string; address: string; provider: string; display_name: string }>;
  }

  /** Every recent mail of a connected mailbox, newest first, read live from the provider and never stored. The provider's list is held in this process's memory for a few seconds (D-68); `refresh=1` reads it again. */
  @Need('job.view')
  @Get('inbox/mail')
  async mail(@Req() req: AuthedRequest, @Query('mailbox') mailboxId?: string, @Query('skip') skip?: string, @Query('q') q?: string, @Query('refresh') refresh?: string) {
    const boxes = await this.readable(req);
    const mailboxes = boxes.map((b) => ({ id: b.id, address: b.address, provider: b.provider, owner: b.display_name }));
    // "all" (the default) merges every mailbox the person may read; a search always covers all of them (like the mailbox chooser says).
    const ids = (mailboxId ?? '').split(',').filter((x) => boxes.some((b) => b.id === x));
    const chosen = q?.trim() || !ids.length ? boxes : boxes.filter((b) => ids.includes(b.id));
    if (!chosen.length) return { mailboxes, mailbox: null, rows: [], error: 'not_connected' as const, unread: 0 };
    const cfgs = { google: googleConfig(), microsoft: microsoftConfig() };
    const parts = await Promise.all(chosen.map(async (b) => ({ b, r: await liveList(this.deps, cfgs, req.tenantId, b.id, { limit: 40, skip: Math.max(0, Number(skip) || 0), q: q?.trim() || undefined }, { fresh: refresh === '1' }) })));
    const ok = parts.filter((p) => p.r.ok);
    if (!ok.length) return { mailboxes, mailbox: chosen[0]!.id, rows: [], error: (parts[0]!.r as { reason: string }).reason, unread: 0 };
    const all = ok.flatMap((p) => (p.r as { rows: Array<{ id: string; from: string | null; subject: string; preview: string; receivedAt: string; isRead: boolean }> }).rows.map((x) => ({ ...x, mailbox: p.b.id })))
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 40);
    // Tag each row with its job (reference in the subject or preview, else the sender's address) so the list can show where a mail belongs.
    const refs = [...new Set(all.flatMap((x) => `${x.subject} ${x.preview}`.toUpperCase().match(JOB_REF) ?? []))];
    const senders = [...new Set(all.map((x) => (x.from ?? '').toLowerCase()).filter(Boolean))];
    const jobs = refs.length || senders.length ? await this.run(req, async (tx) => (await tx.query(
      `SELECT j.id, j.reference, lower(j.customer_email) AS email, j.status,
              (SELECT count(*)::int FROM job_message m WHERE m.job_id = j.id AND m.status = 'draft') AS drafts
       FROM job j WHERE upper(j.reference) = ANY($1) OR lower(j.customer_email) = ANY($2) ORDER BY j.created_at DESC`, [refs, senders])).rows) : [];
    const rows = all.map((x) => {
      const text = `${x.subject} ${x.preview}`.toUpperCase();
      const j = jobs.find((y) => text.includes(String(y.reference).toUpperCase())) ?? jobs.find((y) => y.email && y.email === (x.from ?? '').toLowerCase());
      return { ...x, job: j ? { reference: j.reference as string, state: (j.drafts > 0 ? 'needs_you' : j.status === 'open' ? 'waiting' : 'done') as 'needs_you' | 'waiting' | 'done' } : null };
    });
    return { mailboxes, mailbox: ids.length ? ids.join(',') : 'all', rows, error: null, unread: rows.filter((r) => !r.isRead).length };
  }

  /** One attachment of a mail, shown in the viewer (PDF and pictures inline, anything else as a download). Read live (from the mail held in memory for a minute, D-68); sealed so it cannot run anything in the page. */
  @Need('job.view')
  @Get('inbox/mail/attachment')
  async mailAttachment(@Req() req: AuthedRequest, @Res() res: Response, @Query('mailbox', ParseUUIDPipe) mailboxId: string, @Query('id') id: string, @Query('n') n: string, @Query('download') download?: string) {
    if (!id || id.length > 600 || !/^\d{1,2}$/.test(n ?? '')) throw new NotFoundException();
    if (!(await this.readable(req)).some((b) => b.id === mailboxId)) throw new NotFoundException();
    const a = await liveAttachment(this.deps, { google: googleConfig(), microsoft: microsoftConfig() }, req.tenantId, mailboxId, id, Number(n));
    if (!a) throw new NotFoundException('That file could not be read from the mailbox.');
    const inline = !download && (a.mimeType === 'application/pdf' || /^image\/(png|jpe?g|gif|webp)$/.test(a.mimeType));
    res.setHeader('Content-Type', inline ? a.mimeType : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // A PDF is inert and Chrome's viewer refuses to open inside a sandbox; everything else (pictures, downloads) is sealed.
    if (a.mimeType !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(Buffer.from(a.bytes));
  }

  /** A draft as the person would send it: the text and the hash Send must present (read as the person, so only a job they may see). */
  @Need('job.view')
  @Get('inbox/draft/:id')
  async draft(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.run(req, async (tx) => (await tx.query(`SELECT * FROM job_message WHERE id = $1 AND status IN ('draft', 'failed')`, [id])).rows[0] ?? null);
    if (!row) throw new NotFoundException();
    return jobMessageView(row);
  }

  /** One mail, with the job it belongs to (by the reference in its subject or text, else the sender's latest open job) when the person may see that job. */
  @Need('job.view')
  @Get('inbox/mail/message')
  async mailMessage(@Req() req: AuthedRequest, @Query('mailbox', ParseUUIDPipe) mailboxId: string, @Query('id') id: string) {
    if (!id || id.length > 600) throw new NotFoundException();
    if (!(await this.readable(req)).some((b) => b.id === mailboxId)) throw new NotFoundException();
    const m = await liveMessage(this.deps, { google: googleConfig(), microsoft: microsoftConfig() }, req.tenantId, mailboxId, id);
    if (!m) throw new NotFoundException('That mail could not be read from the mailbox.');
    const refs = [...new Set(`${m.subject}\n${m.bodyText}`.toUpperCase().match(JOB_REF) ?? [])].slice(0, 5);
    const sender = (m.from ?? '').toLowerCase();
    // Every job the mail names, then the sender's latest job. Read as the person, so a job they may not see never appears.
    const jobs = await this.run(req, async (tx) => {
      const rows = (await tx.query(
        `SELECT id, reference, customer_name, customer_email, origin_country, origin_port, destination_country, destination_port, direction, mode, commodity, container_type, container_count,
                weight_kg, volume_cbm, incoterm, ready_date, required_by, stage, status, current_department, details, allocated_to_user_id,
                (SELECT display_name FROM app_user a WHERE a.id = job.allocated_to_user_id) AS allocated_to_name
         FROM job WHERE upper(reference) = ANY($1) OR ($2 <> '' AND lower(customer_email) = $2)
         ORDER BY (upper(reference) = ANY($1)) DESC, created_at DESC LIMIT 5`, [refs, sender])).rows;
      const named = rows.filter((r) => refs.includes(String(r.reference).toUpperCase()));
      const picked = named.length ? named : rows.slice(0, 1);
      for (const j of picked) {
        const d = (await tx.query(`SELECT * FROM job_message WHERE job_id = $1 AND status = 'draft' AND channel = 'email' ORDER BY created_at DESC LIMIT 1`, [j.id])).rows[0];
        j.draft = d ? jobMessageView(d) : null;
        j.drafts = (await tx.query(`SELECT count(*)::int AS n FROM job_message WHERE job_id = $1 AND status = 'draft'`, [j.id])).rows[0].n;
        const t = (await tx.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'open')::int AS open FROM user_task WHERE link = $1 OR link LIKE $2`, [`/jobs/${j.id}`, `/jobs/${j.id}/%`])).rows[0];
        j.tasks = { total: t.total, open: t.open };
        // Freight prices received for the job: only for people who work with partners (the rule of the Freight partners screen).
        j.quotes = can(req.principal, 'partner.manage')
          ? (await tx.query(`SELECT currency, unit_amount, unit, unit_said, total_amount, transit_days, etd, valid_until, carrier, status, confidence FROM partner_quote WHERE job_id = $1 AND purpose = 'freight' AND status <> 'stale' ORDER BY received_at DESC LIMIT 3`, [j.id])).rows
          : [];
      }
      return picked;
    });
    return { message: m, jobs };
  }

  @Need('job.view')
  @Get('inbox/counts')
  counts(@Req() req: AuthedRequest) {
    const a = this.actor(req);
    return this.run(req, (tx) => inbox.countItems(tx, a));
  }

  @Need('job.view')
  @Get('inbox/items/:id')
  async item(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.run(req, async (tx) => {
      const item = await inbox.getItem(tx, id);
      if (!item) return null;
      const body = item.owner?.user_id === req.session?.userId || ['owner', 'manager'].includes(req.session?.role ?? '')
        ? (await tx.query(`SELECT body_text FROM inbound_triage WHERE id = $1`, [id])).rows[0]?.body_text ?? null : null;
      return { item, history: await inbox.itemHistory(tx, id), body };
    });
    if (!r) throw new NotFoundException();
    return r;
  }

  @Need('job.work')
  @Post('inbox/items/:id/take')
  @HttpCode(200)
  take(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const a = this.actor(req);
    return this.change(req, id, (tx) => inbox.takeItem(tx, a, id));
  }

  @Need('job.work')
  @Post('inbox/items/:id/hand-over')
  @HttpCode(200)
  async handOver(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(HandOver, body, messagesOnly);
    const a = this.actor(req);
    const item = await this.change(req, id, (tx) => inbox.handOver(tx, a, id, { userId: b.to_user_id, teamId: b.team_id }, b.note ?? null));
    // Policy "keep the mail's text only when an item is handed over": fetch it from the mailbox now and keep it. If the mail cannot be found, nothing is kept.
    const policy = await this.run(req, (tx) => getPolicies(tx));
    if (policy.mail_body_storage === 'on_handover_only') await this.keepBody(req, id).catch(() => undefined);
    return item;
  }

  @Need('job.work')
  @Post('inbox/items/:id/hand-back')
  @HttpCode(200)
  handBack(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Back, body, messagesOnly);
    const a = this.actor(req);
    return this.change(req, id, (tx) => inbox.handBack(tx, a, id, b.note ?? null));
  }

  @Need('job.work')
  @Post('inbox/items/:id/close')
  @HttpCode(200)
  close(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Close, body, messagesOnly);
    const a = this.actor(req);
    return this.change(req, id, (tx) => inbox.closeItem(tx, a, id, { reason: b.reason, category: b.category ?? null, note: b.note ?? null }));
  }

  /** What people closed as "Not something MARSA does" in a month, by kind: the product's unmet requests. */
  @Need('job.view')
  @Get('inbox/unmet-requests')
  unmet(@Req() req: AuthedRequest, @Query('month') month?: string) {
    const m = month ?? this.deps.now().toISOString().slice(0, 7);
    return this.run(req, (tx) => inbox.unmetRequests(tx, m));
  }

  /** How often a model and the rules chose the same kind of mail (shadow mode). */
  @Need('audit.view')
  @Get('inbox/agreement')
  agreement(@Req() req: AuthedRequest, @Query('days') days?: string) {
    return this.run(req, (tx) => inbox.agreementReport(tx, Math.min(365, Math.max(1, Number(days) || 30))));
  }

  private async keepBody(req: AuthedRequest, id: string): Promise<void> {
    const row = await this.run(req, async (tx) => (await tx.query(
      `SELECT t.mail_hash, t.received_at, t.data, (SELECT mailbox FROM inbound_mail m WHERE m.mail_hash = t.mail_hash LIMIT 1) AS mailbox FROM inbound_triage t WHERE t.id = $1`, [id])).rows[0]);
    if (!row) return;
    const d = row.data as { message_id?: string; mailbox_id?: string; provider_id?: string | null };
    const found = await findMail(this.deps, { google: googleConfig(), microsoft: microsoftConfig() }, req.tenantId, row.received_at ? new Date(row.received_at) : null,
      (m) => hashId(inboundMailKey({ messageId: m.messageId, from: m.from, date: m.date, subject: m.subject })) === String(row.mail_hash).trim(),
      { messageId: d.message_id ?? null, mailboxId: d.mailbox_id ?? null, providerId: d.provider_id ?? null, preferAddress: row.mailbox ?? null });
    if (!found) return;
    await this.change(req, id, (tx) => tx.query(`UPDATE inbound_triage SET body_text = $2 WHERE id = $1 AND status = 'open'`, [id, found.mail.bodyText.trim().slice(0, 20000)]));
  }
}
