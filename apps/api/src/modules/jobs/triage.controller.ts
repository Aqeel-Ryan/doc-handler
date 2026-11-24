import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, ServiceUnavailableException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { fileOnShipment, findMail, googleConfig, microsoftConfig, ReconnectNeeded, type FoundMail } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { getJob, hashId, inboundMailKey, listTriage, loadOpenTriage, mergeTargets, mergeTriage, resolveTriage, type MailText } from '@marsa/module-workflow';
import { attachmentsToText, jsonReaderFromEnv } from '@marsa/platform';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { InModule } from '../../common/module.guard.ts';

const Action = z.object({}).strict();
const Merge = z.object({ job_id: z.string().uuid() }).strict();
const BODY_LIMIT = 30_000;
const ACTIONS = { dismiss: 'dismiss', 'make-job': 'make_job', 'as-new': 'as_new', 'as-change': 'as_change' } as const;

/**
 * Mail MARSA could not safely act on, in front of a person (Sales): an enquiry the rules could not read, a staff forward, a mail that could be a new
 * shipment or a change of route. A person decides; nothing is guessed and nothing is dropped.
 */
@InModule('inbox')
@Controller()
export class TriageController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('job.view')
  @Get('inbound-triage')
  async list(@Req() req: AuthedRequest) {
    const actor = workflowActor(req);
    return withTenant(this.deps.db, req.tenantId, (tx) => listTriage(tx, actor));
  }

  /**
   * The mail itself, fetched from the mailbox now, for the person deciding. Never stored: it is read for this request and forgotten, so the
   * rule that MARSA keeps no mail text still holds. Attachments are listed, not sent.
   */
  @Need('job.work')
  @Get('inbound-triage/:id/mail')
  async mail(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.present(await this.fetchLive(req, id));
  }

  /**
   * The customer's original enquiry for a job, fetched from the mailbox now (never stored), so Sales can check what was asked without going back to mail.
   * Only jobs opened from now on remember where their mail lives; for older ones the answer says so.
   */
  @Need('job.work')
  @Get('jobs/:id/enquiry-mail')
  async enquiryMail(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    const t = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const job = await getJob(tx, actor, id).catch((e) => workflowHttpError(e));
      if (!job) throw new NotFoundException('Not found.');
      const row = (await tx.query(`SELECT message_id_hash FROM job_mail WHERE job_id = $1 AND role = 'enquiry' ORDER BY created_at LIMIT 1`, [id])).rows[0];
      const w = ((job.details ?? {}) as { mail_where?: { message_id?: string | null; mailbox_id?: string | null; provider_id?: string | null; mailbox?: string | null; received_at?: string | null } }).mail_where;
      return row && w ? { hash: String(row.message_id_hash).trim(), where: w } : null;
    }));
    if (!t) return { found: false, remembered: false, message: 'This job was not opened from an email MARSA can fetch again (it was made by hand, or before MARSA kept where the mail lives).' };
    const found = await this.locate(req, t.hash, t.where.received_at ? new Date(t.where.received_at) : null, t.where.mailbox ?? null,
      { messageId: t.where.message_id ?? null, mailboxId: t.where.mailbox_id ?? null, providerId: t.where.provider_id ?? null });
    return { remembered: true, ...this.present(found) };
  }

  private present(found: FoundMail | null) {
    if (!found) return { found: false, message: 'MARSA could not find this mail in the connected mailbox any more (it may have been deleted, moved to junk, or the mailbox is disconnected). Find it by sender, subject and date.' };
    const m = found.mail;
    const body = m.bodyText.trim();
    return {
      found: true, found_by: found.via, mailbox: found.mailbox.address, from: m.from, to: m.to, cc: m.cc, date: m.date, subject: m.subject,
      body: body.slice(0, BODY_LIMIT), truncated: body.length > BODY_LIMIT,
      attachments: m.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, mime_type: a.mimeType, size: a.bytes.length })),
    };
  }

  /** An item the person may not see (row-level security: its shipment is not theirs) is 404, never 403, and none of its mail is fetched. */
  private async seen(req: AuthedRequest, id: string): Promise<void> {
    const r = await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`SELECT 1 FROM inbound_triage WHERE id = $1`, [id]));
    if (!r.rows[0]) throw new NotFoundException('Not found.');
  }

  /** The open jobs this mail most likely belongs to (with the reasons), and every open job to pick from. */
  @Need('job.work')
  @Get('inbound-triage/:id/merge-targets')
  async targets(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const actor = workflowActor(req);
    await this.seen(req, id);
    const found = await this.fetchLive(req, id).catch(() => null);
    const mail = found ? this.toMailText(found) : null;
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => mergeTargets(tx, actor, id, mail, jsonReaderFromEnv())));
    } catch (e) {
      workflowHttpError(e);
    }
  }

  /** Merge the mail into a job a person chose: read against what that job already holds, acted on like any mail from its customer. */
  @Need('job.work')
  @Post('inbound-triage/:id/merge')
  @HttpCode(200)
  async merge(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { job_id } = parse(Merge, body, messagesOnly);
    const actor = workflowActor(req);
    const found = await this.fetchLive(req, id);
    if (!found) throw new NotFoundException('The mail could not be found in the mailbox any more, so it cannot be read into the job. Make a new job from it instead, or ignore it.');
    let out;
    try {
      out = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => mergeTriage(tx, actor, id, job_id, this.toMailText(found), {
        reader: jsonReaderFromEnv(), now: this.deps.now(), mailbox: { address: found.mailbox.address, userId: found.mailbox.userId }, files: { store: this.deps.store, scanner: this.deps.scanner },
      })));
    } catch (e) {
      workflowHttpError(e);
    }
    // The shipment file exists: the attachments are filed on it and read, exactly as a mail linked to a shipment is.
    let filed: number | null = null;
    if (out!.shipmentId && found.mail.attachments.some((a) => !a.inline)) {
      try {
        const r = await fileOnShipment(this.deps, { google: googleConfig(), microsoft: microsoftConfig() }, req.tenantId, found, out!.shipmentId, actor.label);
        filed = r ? r.attachments.filter((a) => a.outcome === 'added').length : null;
      } catch { filed = null; }
    }
    return { ...out, filed };
  }

  private toMailText(f: FoundMail): MailText {
    const m = f.mail;
    return {
      messageId: m.messageId, from: m.from, fromName: m.fromName ?? null, to: m.to, cc: m.cc, subject: m.subject, body: m.bodyText, date: m.date, inReplyTo: m.inReplyTo, references: m.references,
      attachmentsText: () => attachmentsToText(this.deps.ocr, m.attachments),
      attachmentNames: m.attachments.map((a) => a.filename),
      attachmentFiles: () => m.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, mimeType: a.mimeType, bytes: a.bytes })),
    };
  }

  /**
   * Fetches the mail using what was kept about where it lives (provider id, Message-ID), falling back to a search for older records. Whatever way it
   * was found, the record is refreshed with the mail's CURRENT provider id (Outlook's changes when a mail is moved), so the next read is direct.
   */
  private async fetchLive(req: AuthedRequest, id: string): Promise<FoundMail | null> {
    await this.seen(req, id);
    const actor = workflowActor(req);
    const t = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const row = await loadOpenTriage(tx, actor, id).catch((e) => workflowHttpError(e));
      const mb = (await tx.query(`SELECT mailbox FROM inbound_mail WHERE mail_hash = $1 LIMIT 1`, [row.mail_hash])).rows[0]?.mailbox as string | undefined;
      const d = row.data as { message_id?: string; mailbox_id?: string; provider_id?: string | null };
      return { hash: String(row.mail_hash).trim(), receivedAt: row.received_at ? new Date(row.received_at) : null, address: mb ?? null, hint: { messageId: d.message_id ?? null, mailboxId: d.mailbox_id ?? null, providerId: d.provider_id ?? null } };
    }));
    const found = await this.locate(req, t.hash, t.receivedAt, t.address, t.hint);
    if (found && (found.via !== 'provider_id' || found.providerId !== t.hint.providerId)) {
      const where = { ...(found.mail.messageId ? { message_id: found.mail.messageId } : {}), mailbox_id: found.mailbox.id, provider_id: found.providerId };
      await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE inbound_triage SET data = data || $2::jsonb WHERE id = $1`, [id, JSON.stringify(where)]))).catch(() => undefined);
    }
    return found;
  }

  private async locate(req: AuthedRequest, hash: string, receivedAt: Date | null, address: string | null, hint: { messageId: string | null; mailboxId: string | null; providerId: string | null }): Promise<FoundMail | null> {
    try {
      return await findMail(this.deps, { google: googleConfig(), microsoft: microsoftConfig() }, req.tenantId, receivedAt,
        (m) => hashId(inboundMailKey({ messageId: m.messageId, from: m.from, date: m.date, subject: m.subject })) === hash, { ...hint, preferAddress: address });
    } catch (e) {
      if (e instanceof ReconnectNeeded) throw new ServiceUnavailableException('The mailbox needs to be reconnected (its sign-in has lapsed). Reconnect it in Settings, then try again.');
      throw e;
    }
  }

  // Registered LAST: ':action' would otherwise swallow 'merge'.
  @Need('job.work')
  @Post('inbound-triage/:id/:action')
  @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('action') action: string, @Body() body: unknown) {
    parse(Action, body, messagesOnly);
    const a = ACTIONS[action as keyof typeof ACTIONS];
    if (!a) throw new BadRequestException('Unknown action.');
    await this.seen(req, id);
    const actor = workflowActor(req);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => resolveTriage(tx, actor, id, a, this.deps.now())));
    } catch (e) {
      workflowHttpError(e);
    }
  }
}
