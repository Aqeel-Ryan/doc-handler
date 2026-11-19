import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { getPolicies } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { findMail, googleConfig, microsoftConfig } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { hashId, inbox, inboundMailKey } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';

const HandOver = z.object({ to_user_id: z.string().uuid().optional(), team_id: z.string().uuid().optional(), note: z.string().max(500).optional() }).strict();
const Back = z.object({ note: z.string().max(500).optional() }).strict();
const Close = z.object({ reason: z.enum(inbox.CLOSE_REASONS), category: z.enum(inbox.UNMET_CATEGORIES).nullish(), note: z.string().max(500).optional() }).strict();

/**
 * The Inbox module: mail that needs a person, as items with exactly one owner (inbox/items.ts). Reading needs job.view; acting needs job.work.
 * Nothing here sends anything. The text of an item's mail is kept only as the company's mail_body_storage policy says.
 */
@InModule('inbox')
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
