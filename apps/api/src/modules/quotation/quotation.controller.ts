import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { can } from '@spot/access';
import { addTimeline } from '@spot/kernel';
import { ackSatisfied, unpricedItems } from '@spot/quoting';
import { approvalContext } from '@spot/quoting/approval';
import { allowedDays, customerCap, draftQuotation, fxWarnings, loadTermsPolicy, getQuotation, getQuotationVersion, listTemplates, marginPreview, previewTemplate, quotationPdf, restoreTemplate, reviseQuotation, saveTemplate, withdrawQuotation } from '@spot/quoting/service';
import { draftView } from '@spot/quoting/send';
import { rfqReadiness } from '@spot/intake/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { requestLang } from '../../common/lang.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { quotingError, runOnRfq } from './rfq-access.ts';
import { storeFor } from '../send/doors.ts';
import { guardedStore } from '../../common/storage.ts';
import { templateWords, TEMPLATE_QUOTATION } from '@spot/intake/whatsapp';

/**
 * Round 4.3 (decision 68): a quotation draft can go on WhatsApp instead of by email: the same draft row, its `channel` a field (the one Send route sends either). Switching to WhatsApp puts the decision-69
 * sentence ("Quotation {number} from {company} is attached.") as its WhatsApp words, beside the email words (kept, so switching back changes nothing else). Only for an RFQ that came on WhatsApp (it has the
 * customer's number). An RFQ that came on WhatsApp with no customer email starts on WhatsApp.
 */
export async function setChannel(tx: Tx, rfqId: string, messageId: string, channel: 'email' | 'whatsapp', actor: string): Promise<void> {
  if (channel === 'whatsapp') {
    const ok = (await tx.query(`SELECT wa_party_id FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.wa_party_id;
    if (!ok) throw new Coded(409, 'no_whatsapp_number', 'This RFQ has no customer number on WhatsApp. Send it by email.');
    // K2 (WHATSAPP-TEMPLATES): decision 69's sentence or nothing; no other words are ever made up for it
    const words = await templateWords(tx, { rfq_id: rfqId, id: messageId, wa_template: TEMPLATE_QUOTATION });
    if (!words) throw new Coded(409, 'no_whatsapp_words', 'The WhatsApp words of this quotation could not be made. Send it by email.');
    await tx.query(`UPDATE rfq_message SET channel = 'whatsapp', wa_template = $2, wa_body = coalesce(wa_body, $3), updated_at = now() WHERE id = $1 AND status = 'draft'`, [messageId, TEMPLATE_QUOTATION, words.text]);
  } else await tx.query(`UPDATE rfq_message SET channel = 'email', updated_at = now() WHERE id = $1 AND status = 'draft'`, [messageId]);
  await addTimeline(tx, { rfqId, actor, kind: 'draft.channel', data: { kind: 'quotation', channel } });
}

export const quoteBody = z.object({
  marginPct: z.number().min(0).max(99.99), language: z.enum(['en', 'ar', 'both']),
  /** The last day the quotation is valid (decision 56): required; MARSA supplies none. The partner's earliest validity is only where the screen starts. */
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), showRouting: z.boolean().default(false), note: z.string().trim().max(500).nullable().optional(),
  /** Payment terms (decision 55): while the company switch is on the key must be present (null = "No payment terms", an explicit choice; absent = nothing chosen, refused). Refused while the switch is off unless null. */
  terms: z.object({ kind: z.enum(['advance', 'on_delivery', 'credit']), days: z.number().optional() }).strict().nullable().optional(),
}).strict();
const email = z.string().trim().toLowerCase().email();

/**
 * Makes the quotation draft inside a transaction already open (the one route here, and "Review the price" which runs it after its other answers). THE SERVER'S OWN CHECK (docs/records/CHECKS-INVENTORY.md): a quotation
 * needs a customer and a CONFIRMED customer name.
 */
export async function makeQuotationDraft(tx: Tx, deps: Deps, req: AuthedRequest, id: string, b: z.infer<typeof quoteBody>, revise: boolean, store: ReturnType<typeof guardedStore>) {
  const notReady = (await rfqReadiness(tx, id)).quotation.missing.filter((m) => m.field === 'customer' || m.field === 'customer_name');
  if (notReady.length) throw new Coded(409, 'not_ready', notReady.map((m) => m.text).join(' '), { missing: notReady });
  const fn = revise ? reviseQuotation : draftQuotation;
  const made = await fn(tx, req.actor, id, { marginPct: b.marginPct, language: b.language, showRouting: b.showRouting, note: b.note ?? null, validUntil: b.validUntil, terms: b.terms }, { store, now: deps.now() });
  // an RFQ that came on WhatsApp and has no customer email: its quotation starts on WhatsApp (decision 68); the person can switch it to email
  const came = (await tx.query(`SELECT wa_party_id, customer_email FROM rfq WHERE id = $1`, [id])).rows[0];
  if (came?.wa_party_id && !came.customer_email) await setChannel(tx, id, made.messageId, 'whatsapp', req.actor);
  const { creditWarnings: _creditWarnings, ...rest } = made;   // the same warnings are on quotation.warnings (present only while terms are switched on)
  return { ...rest, draft: await draftView(tx, id, made.messageId, deps.now()), fxWarnings: await fxWarnings(tx, made.quotation.optionId, { now: deps.now() }) };
}

/** The customer quotation of an RFQ (step 3): the margin the person confirms, the PDF, and the draft mail. Nothing here sends: the one Send route is in the send module. */
@Controller('rfqs/:id/quotation')
export class QuotationController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private store() { const s = storeFor(this.deps); if (!s) throw new Coded(503, 'no_storage', 'File storage is not available right now, so the quotation PDF cannot be kept.'); return guardedStore(s); }

  /** The chosen option, the suggested margin (shown, never applied), the quotation, and its draft as the person reads it. Cost and markup are for the coordinator and, read only, their manager; the PDF has neither. */
  @Get()
  one(@Req() req: AuthedRequest, @Param('id') id: string) {
    return runOnRfq(this.deps, req, id, false, async (tx, r) => {
      const q = await getQuotation(tx, id);
      const preview = r.chosen_option_id ? await marginPreview(tx, id) : null;
      const opt = r.chosen_option_id ? (await tx.query(`SELECT id, price, trim(currency) AS currency, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, routing, transit_days, components, complete, eligible, status, incomplete_reasons FROM quote_option WHERE id = $1`, [r.chosen_option_id])).rows[0] : null;
      // an incomplete option is usable when every component it leaves unpriced was acknowledged when it was chosen (and none of its reasons can never be acknowledged)
      const u = opt && !opt.complete ? unpricedItems(opt.incomplete_reasons) : null;
      const incompleteUsable = !!u && u.blocking.length === 0 && ackSatisfied(u.items, (r.chosen_ack?.components ?? []) as string[]).ok;
      const unpriced = u?.items ?? [];
      const draft = q.current?.messageId ? await draftView(tx, id, q.current.messageId, this.deps.now()) : null;
      const policy = await loadTermsPolicy(tx, id);
      const ap = await approvalContext(tx, id);   // who would be asked to approve, and when (the Owner's policy): the form says so before the draft is made
      return {
        stage: r.stage, status: r.status, chosen: opt ? { unpriced, optionId: opt.id, cost: opt.price, currency: opt.currency, validUntil: opt.valid_until, routing: opt.routing, transitDays: opt.transit_days, through: opt.components?.through === true, legs: opt.components?.legs ?? [], usable: opt.eligible && opt.status === 'current' && opt.price != null && (opt.complete || incompleteUsable), acknowledgement: r.chosen_ack ?? null } : null,
        margin: preview ? { suggestedPct: preview.suggestion.pct, source: preview.suggestion.source, note: preview.suggestion.note ?? null, minimumPct: preview.minimum, mode: preview.suggestion.mode, result: preview.result } : null,
        quotation: q.current, history: q.history, revision: q.revision, draft, paymentTerms: policy.enabled,
        /** Only while the coordinator has a manager and Managers is on: the Owner's markup policy and the manager's name (null = nobody is asked: today's rules). */
        approval: ap?.manager ? { markupPolicy: ap.markupPolicy, manager: ap.manager.name } : null,
        /** Only while the company switch is on (null otherwise): what the coordinator may choose for this customer. The Owner sets the days on the customer record. */
        termsPolicy: policy.enabled ? { standardDays: policy.standardDays, allowedDays: allowedDays(policy), approvalDays: ap?.manager ? policy.standardDays.filter((d) => d >= 1 && d > customerCap(policy)) : [], customerHasTerms: policy.customer.kind != null, standing: policy.customer.kind ? (policy.customer.kind === 'credit' ? { kind: 'credit' as const, days: policy.customer.days } : { kind: policy.customer.kind }) : null, hasLimit: policy.customer.limit != null } : null,
        /** Exchange-rate warnings of the chosen option (a rate older than the company's limit): shown here, never a block, never on the PDF or in the mail. */
        fxWarnings: await fxWarnings(tx, r.chosen_option_id ?? null, { now: this.deps.now(), lang: requestLang(req) }),
      };
    });
  }

  /** Makes the draft: the margin must be confirmed in the body (there is no default). Returns the quotation, its draft, and the minimum-margin warning when it applies. */
  @Post() @HttpCode(200)
  async make(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(quoteBody, body, 'Confirm the margin on cost (0 to 99.99 percent), give the date the quotation is valid until, and choose the language of the quotation.');
    return this.draft(req, id, b, false);
  }

  /** A new version over one that was already sent. */
  @Post('revise') @HttpCode(200)
  async revise(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(quoteBody, body, 'Confirm the margin on cost (0 to 99.99 percent), give the date the quotation is valid until, and choose the language of the quotation.');
    return this.draft(req, id, b, true);
  }

  private draft(req: AuthedRequest, id: string, b: z.infer<typeof quoteBody>, revise: boolean) {
    if (!can(req.session, 'rfq.work')) throw forbidden('You cannot make a quotation.');
    const store = this.store();
    return runOnRfq(this.deps, req, id, true, (tx) => makeQuotationDraft(tx, this.deps, req, id, b, revise, store));
  }

  @Delete()
  async withdraw(@Req() req: AuthedRequest, @Param('id') id: string) {
    await runOnRfq(this.deps, req, id, true, (tx) => withdrawQuotation(tx, req.actor, id));
    return { ok: true };
  }

  /** The draft mail is editable until it is sent. Any edit changes its hash, so the next Send must carry the new one. `waBody`: the words it carries on WhatsApp (round 4.3). */
  @Patch('message')
  edit(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ to: z.array(email).min(1).max(10).optional(), cc: z.array(email).max(10).optional(), subject: z.string().trim().min(1).max(300).optional(), body: z.string().min(1).max(20000).optional(), waBody: z.string().trim().min(1).max(1024).optional() }).strict(), body, 'That edit is not valid.');
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      const q = (await tx.query(`SELECT message_id FROM customer_quote WHERE rfq_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [id])).rows[0];
      if (!q?.message_id) throw new Coded(409, 'conflict', 'There is no draft quotation to edit.');
      const done = await tx.query(
        `UPDATE rfq_message SET to_addrs = coalesce($2, to_addrs), cc_addrs = coalesce($3, cc_addrs), subject = coalesce($4, subject), body = coalesce($5, body), recipient_basis = CASE WHEN $2::text[] IS NOT NULL THEN 'manual' ELSE recipient_basis END,
                wa_body = CASE WHEN $6::text IS NOT NULL AND channel = 'whatsapp' THEN $6 ELSE wa_body END, updated_at = now()
         WHERE id = $1 AND status = 'draft'`, [q.message_id, b.to ?? null, b.cc ?? null, b.subject ?? null, b.body ?? null, b.waBody ?? null]);
      if (!done.rowCount) throw new Coded(409, 'conflict', 'This message can no longer be edited.');
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'draft.edited', data: { kind: 'quotation' } });
      return draftView(tx, id, q.message_id, this.deps.now());
    });
  }

  /** Round 4.3: send this quotation by email or on WhatsApp (the same draft; the one Send route sends either). Only the person who may send for the RFQ. */
  @Patch('channel')
  channel(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ channel: z.enum(['email', 'whatsapp']) }).strict(), body, 'Choose email or WhatsApp.');
    if (!can(req.session, 'rfq.send')) throw forbidden('You cannot send mail.');
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      const q = (await tx.query(`SELECT message_id FROM customer_quote WHERE rfq_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [id])).rows[0];
      if (!q?.message_id) throw new Coded(409, 'conflict', 'There is no draft quotation to send.');
      await setChannel(tx, id, q.message_id, b.channel, req.actor);
      return draftView(tx, id, q.message_id, this.deps.now(), req.session.id);
    });
  }

  /**
   * One version of the quotation opened READ-ONLY (decision 53): the earlier versions of a revised quotation stay on record, marked as replaced. Its summary, the mail that carried it and its PDF
   * (`GET pdf?version=`). Nothing can be changed or sent from it.
   */
  @Get('version')
  async version(@Req() req: AuthedRequest, @Param('id') id: string, @Query('version') version: string | undefined) {
    const v = Number(version);
    if (!Number.isInteger(v) || v < 1) throw notFound();
    const found = await runOnRfq(this.deps, req, id, false, async (tx) => {
      const q = await getQuotationVersion(tx, id, v);
      if (!q) return null;
      return { quotation: q, draft: q.messageId ? await draftView(tx, id, q.messageId, this.deps.now()) : null };
    });
    if (!found) throw notFound('There is no such version of this quotation.');
    return found;
  }

  /** The PDF of the quotation (the newest, or ?version=): a streamed file, for an RFQ the person may see. */
  @Get('pdf')
  async pdf(@Req() req: AuthedRequest, @Param('id') id: string, @Query('version') version: string | undefined, @Res() res: Response) {
    const store = this.store();
    const v = version === undefined ? undefined : Number(version);
    if (v !== undefined && !(Number.isInteger(v) && v >= 1)) throw notFound();
    const f = await runOnRfq(this.deps, req, id, false, (tx) => quotationPdf(tx, store, id, v));
    if (!f) throw notFound('There is no PDF for this quotation.');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${f.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(f.bytes));
  }
}

/** The company's wording of the mail it writes (Policy > Email templates). The Owner only (templates.manage). */
@Controller('email-templates')
export class EmailTemplatesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'templates.manage')) throw forbidden('Only the Owner changes the wording of emails.'); }
  private key(kind: string, lang: string) { if (!/^[a-z_]+$/.test(kind) || !/^(en|ar)$/.test(lang)) throw notFound(); }

  @Get() list(@Req() req: AuthedRequest) { this.must(req); return withTenant(this.deps.db, req.tenantId, async (tx) => ({ items: await listTemplates(tx) })); }

  @Post('preview') @HttpCode(200)
  preview(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const b = parse(z.object({ kind: z.string(), language: z.string(), subject: z.string().max(400), body: z.string().max(9000) }), body, 'Give the kind, the language, the subject and the text.');
    try { return previewTemplate(b.kind, b.language, { subject: b.subject, body: b.body }); } catch (e) { return quotingError(e); }
  }

  @Patch(':kind/:lang')
  async save(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string, @Body() body: unknown) {
    this.must(req); this.key(kind, lang);
    const b = parse(z.object({ subject: z.string().max(400), body: z.string().max(9000) }).strict(), body, 'Give the subject and the text.');
    await withTenant(this.deps.db, req.tenantId, (tx) => saveTemplate(tx, req.actor, kind, lang, b)).catch(quotingError);
    return { ok: true };
  }

  /** "Restore the built-in wording". */
  @Delete(':kind/:lang')
  async restore(@Req() req: AuthedRequest, @Param('kind') kind: string, @Param('lang') lang: string) {
    this.must(req); this.key(kind, lang);
    await withTenant(this.deps.db, req.tenantId, (tx) => restoreTemplate(tx, req.actor, kind, lang)).catch(quotingError);
    return { ok: true };
  }
}
