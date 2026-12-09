import { createHash, randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { addTimeline, audit, viewerWorks } from '@spot/kernel';
import { can } from '@spot/access';
import { runWithUsage } from '@spot/llm';
import { makeReadEnquiryImages } from '@spot/vision';
import { fakeVisionEnabled, fakeVisionReader } from '../rfqs/fake-vision.ts';
import { requestLang } from '../../common/lang.ts';
import {
  chatThread, customerLine, mediaContentType, openMedia, digitsOf, draftCheck, lineAccess, listChats, mayOpenChat, needDetailsSentence, NOT_FOR_US_UNDO_HOURS, OPT_IN_SOURCES, CONSENT_TEXT_VERSION, claimOutgoing, replyCheck,
  rfqFromChat, sendTarget, seesChats, TEMPLATE_NEED_DETAILS, waHourlyCheck, type SendRefusal,
} from '@spot/intake/whatsapp';
import { draftView, sanctionsLines } from '@spot/quoting/send';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { claimIfUnassigned, mustEdit, UUID, viewerOf, visibleRfq } from '../quotation/rfq-access.ts';
import { waDoor } from '../send/wa-door.ts';

/**
 * THE CUSTOMER LINE IN THE INBOX (round 4.3; decisions 27, 30, 33, 67 to 70). Chats are read from the database (their text sealed, decision 33); every change here is one person's press.
 *  - GET  /inbox/whatsapp/chats                       the chat rows of the one list (RFQ chats as their RFQ's visibility, ordinary chats for people who work RFQs; decision 12)
 *  - GET  /inbox/whatsapp/chats/:party?rfq=<id|none>  one chat, its window, opt-in, STOP, and what may be sent now
 *  - POST /inbox/whatsapp/chats/:party/reply          A PERSON'S OWN WORDS (the WhatsApp equivalent of an inbox reply, decision 42): only inside the 24-hour window, never as an answer to a STOP. On an unassigned
 *                                                     RFQ chat the reply claims the RFQ (decision 44d). Outside the window nothing but an approved template goes, and only an RFQ draft (the one Send route).
 *  - POST /inbox/whatsapp/parties/:party/opt-in       a person records the customer's opt-in (how, the consent text's version); it never lifts a STOP
 *  - POST /inbox/whatsapp/parties/:party/contact      a person confirms which customer contact the number is (once; never from the profile name)
 *  - POST /inbox/whatsapp/parties/:party/not-for-us   on a Possible RFQ chat, for everyone on the line (decision 40), undo within 12 hours
 *  - POST /inbox/whatsapp/parties/:party/make-rfq     "Make an RFQ from it": the chat is read now (the person asked), the RFQ is theirs
 *  - GET  /inbox/whatsapp/media/:id[?view=1]          a kept file (the owner's ruling, 8 Dec 2026): opened from its sealed copy, as the chat's own visibility allows. A real image or PDF (by its bytes) is shown
 *                                                     inline with view=1, a voice note is played, anything else is a download; a file the scan refused was never kept
 *  - POST /inbox/whatsapp/media/:id/read              "Read": a photo or a document, ONLY on a person's press, through the vision readers of round 4.1 (the local step runs inside the gateway), with the rights of
 *                                                     "Read an image" (rfq.work) and the chat's visibility. A voice note is never read or transcribed (409, no reader is reached)
 *  - POST /inbox/whatsapp/rfqs/:rfq/need-details      prepares the decision-69 "we need a few details" message as an RFQ draft; a person sends it through the one Send route
 * Nothing is ever marked read on Meta, and no typing indicator is sent (decisions 5 and 31).
 */
const partyQuery = z.object({ rfq: z.string().regex(/^(none|[0-9a-f-]{36})$/i).optional() }).strict();
const replyBody = z.object({ text: z.string().transform((s) => s.trim()).pipe(z.string().min(1).max(4096)), rfq: z.string().regex(UUID).nullable().optional() }).strict();
// round 5.4 (P2): on an RFQ chat every message joined the RFQ, so the opt-in and the contact press must name the RFQ the chat is opened under (as the reply does); without it the chat "could not be found"
const optInBody = z.object({ source: z.enum(OPT_IN_SOURCES), rfq: z.string().regex(UUID).nullable().optional() }).strict();
const contactBody = z.object({ contactId: z.string().regex(UUID), rfq: z.string().regex(UUID).nullable().optional() }).strict();

export const REPLY_REFUSAL: Record<SendRefusal, string> = {
  line_off: 'The WhatsApp customer line is switched off.',
  window_closed: 'The customer last wrote more than 24 hours ago, so only an approved template can be sent now.',
  stopped: 'The customer asked to stop WhatsApp messages. You can answer only if they write again.',
  no_opt_in: 'No opt-in is recorded for this number, so no template can be sent.',
  template_not_approved: 'This template is not approved by Meta yet.',
  template_held: 'Meta re-classified, paused or rated this template low, so it is not sent until the Admin looks at it.',
  templates_off: 'Templates are switched off on this line until the Admin looks at it.',
};

/** The claimed reply after Meta answered: 'sent' with Meta's id, or 'failed' with a short reason (only this route, a person's press, settles a reply it claimed). */
const settleOutgoing = (tx: Tx, id: string, r: { wamid: string } | { error: string }) => ('wamid' in r
  ? tx.query(`UPDATE wa_message SET status = 'sent', wamid = $2 WHERE id = $1 AND status = 'sending'`, [id, r.wamid])
  : tx.query(`UPDATE wa_message SET status = 'failed', error = $2 WHERE id = $1 AND status = 'sending'`, [id, r.error.slice(0, 200)]));

@Controller('inbox/whatsapp')
export class ChatsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private works(req: AuthedRequest) { if (!viewerWorks(viewerOf(req))) throw notFound(); }
  private party(id: string) { if (!UUID.test(id)) throw notFound(); }
  /** Opens the chat for a press that changes the party: the ordinary chat, or the chat under an RFQ the person may edit (404 otherwise). */
  private async openFor(req: AuthedRequest, tx: Tx, partyId: string, rfqId: string | null) {
    const id = rfqId ? rfqId.toLowerCase() : null;
    if (!(await mayOpenChat(tx, viewerOf(req), partyId, id))) throw notFound();
    if (id) { const r = await visibleRfq(req, tx, id); mustEdit(req, r, 'This RFQ is not yours to answer for.'); }
  }
  private rfqOf = (q: { rfq?: string }): string | null => (q.rfq && q.rfq !== 'none' ? q.rfq.toLowerCase() : null);

  @Get('chats')
  async chats(@Req() req: AuthedRequest) {
    const v = viewerOf(req);
    if (!seesChats(v)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const line = await customerLine(tx);
      if (!line?.enabled) return { enabled: false, items: [] };
      return { enabled: true, items: await listChats(tx, v, this.deps.now()) };
    });
  }

  @Get('chats/:party')
  async chat(@Req() req: AuthedRequest, @Param('party') partyId: string, @Query() query: unknown) {
    this.party(partyId);
    const q = parse(partyQuery, query, 'That chat address is not valid.');
    const rfqId = this.rfqOf(q);
    const v = viewerOf(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const line = await customerLine(tx);
      if (!line?.enabled) throw notFound();
      const t = await chatThread(tx, v, partyId, rfqId, this.deps.now());
      if (!t) throw notFound();
      const target = await sendTarget(tx, partyId);
      const reply = target ? replyCheck(target, this.deps.now()) : { ok: false as const, code: 'line_off' as const };
      // the decision-69 "need details" template is offered on an RFQ chat whose window is closed (inside it the person writes the questions in their own words)
      const needDetails = t.rfq && target && !t.window.open ? await draftCheck(tx, target, TEMPLATE_NEED_DETAILS, this.deps.now()) : null;
      // a person confirms the number's contact once; MARSA only suggests contacts whose phone has the same digits (never the profile name)
      const suggest = !t.party.contact && t.party.number ? (await tx.query(`SELECT k.id, k.name, k.phone, c.name AS customer FROM customer_contact k JOIN customer c ON c.id = k.customer_id AND c.tenant_id = k.tenant_id WHERE k.phone IS NOT NULL`)).rows
        .filter((k) => digitsOf(String(k.phone ?? '')).length >= 6 && digitsOf(t.party.number!).endsWith(digitsOf(String(k.phone ?? '')).slice(-9))).slice(0, 3).map((k) => ({ id: k.id as string, name: k.name as string | null, customer: k.customer as string })) : [];
      const canAct = viewerWorks(v) && (!t.rfq || t.rfq.assigneeId === null || t.rfq.assigneeId === v.userId);
      // round 5.0 (the owner; decision 42): a free-text reply on an RFQ chat shows the same notice as a mail reply when the party has an open sanctions match. A line of words; the reply is not blocked
      const openMatch = t.rfq ? await openMatchOf(tx, t.rfq.id, partyId, this.deps.now()) : [];
      return {
        ...t,
        reply: { allowed: canAct && reply.ok, refusal: reply.ok ? null : reply.code, refusalText: reply.ok ? null : REPLY_REFUSAL[reply.code] },
        needDetails: needDetails ? { allowed: canAct && needDetails.ok, refusal: needDetails.ok ? null : needDetails.code, refusalText: needDetails.ok ? null : REPLY_REFUSAL[needDetails.code], words: needDetailsSentence(t.rfq!.reference) } : null,
        canAct, contactSuggestions: suggest,
        // a photo or a document is read only on a person's press (POST media/:id/read); a voice note never is
        canRead: viewerWorks(v) && can(req.session, 'rfq.work'),
        notices: { openMatch },
      };
    });
  }

  /** A person's own words, inside the window. The hash of what they wrote is kept with who pressed Send; nothing is sent by any other way. */
  @Post('chats/:party/reply') @HttpCode(200)
  async reply(@Req() req: AuthedRequest, @Param('party') partyId: string, @Body() body: unknown) {
    this.works(req);
    this.party(partyId);
    const b = parse(replyBody, body, 'Write the message (at most 4096 characters).');
    const rfqId = b.rfq ?? null;
    const now = this.deps.now();
    const hash = createHash('sha256').update(JSON.stringify(['whatsapp-reply', b.text])).digest('hex');
    // the checks and the CLAIM in one transaction (as mail's Send route): the outgoing row is written as 'sending' while the hourly limit is held, so two presses at the limit cannot both go
    const { target, rowId, toPartyWithOpenMatch } = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await mayOpenChat(tx, viewerOf(req), partyId, rfqId))) throw notFound();
      if (rfqId) { const r = await visibleRfq(req, tx, rfqId); mustEdit(req, r, 'This RFQ is not yours to answer for.'); await claimIfUnassigned(tx, req, rfqId); }
      const t = await sendTarget(tx, partyId);
      if (!t) throw notFound();
      const ok = replyCheck(t, now);
      if (!ok.ok) throw new Coded(409, `whatsapp_${ok.code}`, REPLY_REFUSAL[ok.code]);
      const hour = await waHourlyCheck(tx, req.session.id, now);   // the same hourly limit as mail (the owner's ruling, 8 Dec 2026)
      if (!hour.ok) throw new Coded(429, 'hourly_cap', 'You already sent {cap} WhatsApp messages in the last hour. Try again later.', { cap: hour.cap });
      if (!lineAccess(t)) throw new Coded(503, 'not_configured', 'The WhatsApp line cannot send right now (it is not connected on this server). Nothing was sent.');
      // decision 42: the person's own words go even when the party has an open sanctions match (it is their own reply); the record shows that it did
      const toPartyWithOpenMatch = rfqId ? (await openMatchOf(tx, rfqId, partyId, now)).length > 0 : false;
      return { target: t, toPartyWithOpenMatch, rowId: await claimOutgoing(tx, { partyId, text: b.text, userId: req.session.id, contentHash: hash, rfqId, now }) };
    });
    let wamid: string;
    try { wamid = (await waDoor(this.deps).send(lineAccess(target)!, { kind: 'text', to: target.number, text: b.text })).wamid; }
    catch {
      await withTenant(this.deps.db, req.tenantId, (tx) => settleOutgoing(tx, rowId, { error: 'WhatsApp did not take the message.' }));
      throw new Coded(502, 'send_failed', 'WhatsApp did not take the message. Nothing was recorded as sent.');
    }
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await settleOutgoing(tx, rowId, { wamid });
      if (rfqId) await addTimeline(tx, { rfqId, actor: req.actor, kind: 'whatsapp.replied', data: { hash } });
      await audit(tx, { actor: req.actor, action: 'whatsapp.reply_sent', entity: 'wa_message', entityId: rowId, data: { hash, rfq: !!rfqId, writtenBy: 'user', toPartyWithOpenMatch } });
    });
    return { ok: true, sentAt: now };
  }

  @Post('parties/:party/opt-in') @HttpCode(200)
  async optIn(@Req() req: AuthedRequest, @Param('party') partyId: string, @Body() body: unknown) {
    this.works(req);
    this.party(partyId);
    const b = parse(optInBody, body, 'Say how the customer agreed.');
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.openFor(req, tx, partyId, b.rfq ?? null);
      // the opt-in never lifts a STOP: "never after the customer said stop" (the order). How a stop could ever end is for the owner (round 4.3 report)
      const r = await tx.query(`UPDATE wa_party SET opt_in_source = $2, opt_in_at = $3, opt_in_text_version = $4, opt_in_by = $5 WHERE id = $1 RETURNING id`, [partyId, b.source, this.deps.now(), CONSENT_TEXT_VERSION, req.session.id]);
      if (!r.rowCount) throw notFound();
      await audit(tx, { actor: req.actor, action: 'whatsapp.opt_in', entity: 'wa_party', entityId: partyId, data: { source: b.source, version: CONSENT_TEXT_VERSION } });
    });
    return { ok: true };
  }

  @Post('parties/:party/contact') @HttpCode(200)
  async contact(@Req() req: AuthedRequest, @Param('party') partyId: string, @Body() body: unknown) {
    this.works(req);
    this.party(partyId);
    const b = parse(contactBody, body, 'Choose the contact.');
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      await this.openFor(req, tx, partyId, b.rfq ?? null);
      if (!(await tx.query(`SELECT 1 FROM customer_contact WHERE id = $1`, [b.contactId])).rowCount) throw notFound('That contact could not be found.');
      const r = await tx.query(`UPDATE wa_party SET contact_id = $2, contact_confirmed_by = $3, contact_confirmed_at = $4 WHERE id = $1 RETURNING id`, [partyId, b.contactId, req.session.id, this.deps.now()]);
      if (!r.rowCount) throw notFound();
      await audit(tx, { actor: req.actor, action: 'whatsapp.contact_linked', entity: 'wa_party', entityId: partyId, data: { contact: b.contactId } });
    });
    return { ok: true };
  }

  @Post('parties/:party/not-for-us') @HttpCode(200)
  async notForUs(@Req() req: AuthedRequest, @Param('party') partyId: string) {
    this.works(req);
    this.party(partyId);
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await mayOpenChat(tx, viewerOf(req), partyId, null))) throw notFound();   // another company's number, or no such number: 404 before anything is said about it
      const r = await tx.query(`UPDATE wa_party SET not_for_us_by = $2, not_for_us_at = $3 WHERE id = $1 AND not_for_us_at IS NULL RETURNING id`, [partyId, req.session.id, this.deps.now()]);
      if (!r.rowCount) throw new Coded(409, 'conflict', 'This chat was already marked "Not for us".');
      await tx.query(`UPDATE wa_message SET sorted = 'ordinary' WHERE party_id = $1 AND rfq_id IS NULL AND sorted = 'possible'`, [partyId]);
      await audit(tx, { actor: req.actor, action: 'whatsapp.not_for_us', entity: 'wa_party', entityId: partyId });
    });
    return { ok: true };
  }

  @Post('parties/:party/not-for-us/undo') @HttpCode(200)
  async notForUsUndo(@Req() req: AuthedRequest, @Param('party') partyId: string) {
    this.works(req);
    this.party(partyId);
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await mayOpenChat(tx, viewerOf(req), partyId, null))) throw notFound();
      const r = await tx.query(`UPDATE wa_party SET not_for_us_by = NULL, not_for_us_at = NULL WHERE id = $1 AND not_for_us_at > $2::timestamptz - make_interval(hours => $3) RETURNING id`, [partyId, this.deps.now(), NOT_FOR_US_UNDO_HOURS]);
      if (!r.rowCount) throw new Coded(409, 'too_late', '"Not for us" can be undone for 12 hours only.');
      await tx.query(`UPDATE wa_message SET sorted = 'possible' WHERE party_id = $1 AND rfq_id IS NULL AND sorted = 'ordinary' AND direction = 'in'`, [partyId]);
      await audit(tx, { actor: req.actor, action: 'whatsapp.not_for_us_undone', entity: 'wa_party', entityId: partyId });
    });
    return { ok: true };
  }

  /** "Make an RFQ from it": the person asked, so the chat's own words (not the number, not the profile name) are read now, and the RFQ is theirs. */
  @Post('parties/:party/make-rfq') @HttpCode(200)
  async makeRfq(@Req() req: AuthedRequest, @Param('party') partyId: string) {
    this.works(req);
    this.party(partyId);
    const now = this.deps.now();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (!(await mayOpenChat(tx, viewerOf(req), partyId, null))) throw notFound();
      // the click rule (decision 40): "Make an RFQ from it" is for a Possible RFQ chat only, as the screen shows it only there (W3 review 4.3)
      if (!(await tx.query(`SELECT 1 FROM wa_message WHERE party_id = $1 AND rfq_id IS NULL AND sorted = 'possible' LIMIT 1`, [partyId])).rowCount) throw new Coded(409, 'not_possible', 'Only a chat marked "Possible RFQ" can be made into an RFQ here.');
      const rows = (await tx.query(`SELECT id FROM wa_message WHERE party_id = $1 AND rfq_id IS NULL AND direction = 'in' ORDER BY at`, [partyId])).rows.map((r) => r.id as string);
      const t = await chatThread(tx, viewerOf(req), partyId, null, now);
      const text = (t?.messages ?? []).filter((m) => m.direction === 'in' && m.text).map((m) => m.text).join('\n');
      if (!rows.length || !text) throw new Coded(409, 'nothing_to_read', 'This chat has no words to make an RFQ from.');
      const contact = (await tx.query(`SELECT k.id, k.customer_id FROM wa_party p JOIN customer_contact k ON k.id = p.contact_id AND k.tenant_id = p.tenant_id WHERE p.id = $1`, [partyId])).rows[0] ?? null;
      const made = await rfqFromChat(tx, { partyId, text, reader: this.deps.reader ?? null, now, contact, by: req.session.id });
      if (!made) throw new Coded(409, 'nothing_to_read', 'This chat has no words to make an RFQ from.');
      await tx.query(`UPDATE wa_message SET rfq_id = $2, sorted = 'rfq', sorted_at = $3 WHERE id = ANY($1::uuid[])`, [rows, made.id, now]);
      return { rfqId: made.id, reference: made.reference };
    });
  }

  /** Who may open a file: the same person who may open its chat. Null (404) for anyone else. */
  private async mediaOf(req: AuthedRequest, tx: Tx, id: string): Promise<{ partyId: string; rfqId: string | null; status: string; kind: string; messageKind: string; reason: string | null } | null> {
    if (!UUID.test(id)) return null;
    const r = (await tx.query(`SELECT w.status, w.kind, w.reason, m.kind AS message_kind, m.party_id, m.rfq_id FROM wa_media w JOIN wa_message m ON m.id = w.message_id AND m.tenant_id = w.tenant_id WHERE w.id = $1`, [id])).rows[0];
    if (!r || !(await mayOpenChat(tx, viewerOf(req), r.party_id, r.rfq_id ?? null))) return null;
    return { partyId: r.party_id, rfqId: r.rfq_id ?? null, status: r.status, kind: r.kind, messageKind: r.message_kind, reason: r.reason ?? null };
  }

  @Get('media/:id')
  async media(@Req() req: AuthedRequest, @Res() res: Response, @Param('id') id: string, @Query('view') view?: string) {
    const store = this.deps.files?.store ?? null;
    const file = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const m = await this.mediaOf(req, tx, id);
      if (!m) throw notFound();
      if (m.status !== 'stored') throw new Coded(m.status === 'refused_malware' ? 422 : 409, m.status === 'refused_malware' ? 'refused_malware' : 'not_kept', m.reason ?? 'This file is not kept.');
      if (!store) throw new Coded(503, 'no_storage', 'File storage is not available right now.');
      return openMedia(tx, store, id);
    });
    if (!file) throw new Coded(409, 'not_kept', 'This file is not kept.');
    const type = mediaContentType(file.bytes);
    // inline only what its BYTES are: a picture or a PDF to look at, a voice note to play; never HTML or SVG; anything else is a download
    const inline = view === '1' && !!type && (type.startsWith('image/') || type === 'application/pdf' || type.startsWith('audio/'));
    const name = `whatsapp-${id.slice(0, 8)}${type === 'application/pdf' ? '.pdf' : type?.startsWith('image/') ? `.${type.slice(6)}` : type?.startsWith('audio/') ? '.audio' : ''}`;
    res.set({
      'Content-Type': inline ? type! : 'application/octet-stream', 'Content-Length': String(file.bytes.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    res.end(Buffer.from(file.bytes));
  }

  @Post('media/:id/read') @HttpCode(200)
  async readMedia(@Req() req: AuthedRequest, @Param('id') id: string) {
    this.works(req);
    if (!can(req.session, 'rfq.work')) throw notFound();
    const store = this.deps.files?.store ?? null;
    const reader = fakeVisionEnabled() ? fakeVisionReader() : this.deps.reader ?? null;
    const lang = requestLang(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const m = await this.mediaOf(req, tx, id);
      if (!m) throw notFound();
      // a file that is not kept (refused by the scan, too large, ...) is never read; a voice note is played, never transcribed: no reader is reached for either
      if (m.status !== 'stored') throw new Coded(409, 'not_kept', m.reason ?? 'This file is not kept.');
      if (m.kind !== 'image' && m.kind !== 'pdf') throw new Coded(409, 'not_readable', 'Only a photo or a document can be read. A voice note is played, never transcribed.');
      if (!store) throw new Coded(503, 'no_storage', 'File storage is not available right now.');
      const file = await openMedia(tx, store, id);
      if (!file) throw new Coded(409, 'not_kept', 'This file is not kept.');
      const now = this.deps.now();
      const out = await runWithUsage({ tenantId: req.tenantId }, () => makeReadEnquiryImages(reader, lang)(tx, [{ id, filename: `whatsapp-${id.slice(0, 8)}${m.kind === 'pdf' ? '.pdf' : '.jpg'}`, mime: mediaContentType(file.bytes) ?? '', bytes: file.bytes }], { today: now }, { now }));
      await audit(tx, { actor: req.actor, action: 'whatsapp.media_read', entity: 'wa_media', entityId: id, data: { result: out.kind } });
      if (out.kind === 'capped') return { status: 'capped' as const, message: out.message, fields: [] };
      if (out.kind === 'unreadable') return { status: 'unreadable' as const, message: out.reason, fields: [] };
      if (out.kind === 'none') return { status: 'none' as const, message: 'There is no image or scanned page to read.', fields: [] };
      return { status: 'read' as const, message: null, fields: out.read.fields.map((f) => ({ name: f.name, value: f.value, evidence: f.evidence })) };
    });
  }

  /** The decision-69 "need details" message, prepared as an RFQ draft; a person reads it and presses Send (the one Send route checks the window, the template, the opt-in and STOP again). */
  @Post('rfqs/:rfq/need-details') @HttpCode(200)
  async needDetails(@Req() req: AuthedRequest, @Param('rfq') rfqId: string) {
    this.works(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await visibleRfq(req, tx, rfqId);
      mustEdit(req, r, 'This RFQ is not yours to answer for.');
      if (!r.wa_party_id) throw new Coded(409, 'no_whatsapp_number', 'This RFQ has no customer number on WhatsApp.');
      const mid = await needDetailsDraft(tx, rfqId, r.reference as string, req.actor);
      return { rfqId, messageId: mid, draft: await draftView(tx, rfqId, mid, this.deps.now(), req.session.id) };
    });
  }
}

/**
 * The names of the RFQ's parties with a sanctions match nobody has cleared, when this chat's number IS that party (the RFQ's own WhatsApp number, or the number a person confirmed as the RFQ's contact),
 * as the mail compose route works them out (compose.controller.ts rfqFacts: sanctionsLines, blocked). Empty otherwise. The caller has already checked the person may see the RFQ (the chat's visibility).
 */
async function openMatchOf(tx: Tx, rfqId: string, partyId: string, now: Date): Promise<string[]> {
  const r = (await tx.query(`SELECT r.wa_party_id, r.contact_id, p.contact_id AS party_contact FROM rfq r LEFT JOIN wa_party p ON p.id = $2 AND p.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId, partyId])).rows[0];
  if (!r || !(r.wa_party_id === partyId || (r.party_contact && r.party_contact === r.contact_id))) return [];
  const lines = await sanctionsLines(tx, rfqId, now);
  return lines.blocked ? lines.hits.map((h) => h.partyName) : [];
}

/** The one "need details" draft of an RFQ (made once, kept while it is a draft). */
async function needDetailsDraft(tx: Tx, rfqId: string, reference: string, actor: string): Promise<string> {
  const have = (await tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_questions' AND channel = 'whatsapp' AND wa_template = $2 AND status = 'draft'`, [rfqId, TEMPLATE_NEED_DETAILS])).rows[0];
  if (have) return have.id as string;
  const id = randomUUID();
  await tx.query(
    `INSERT INTO rfq_message (id, tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, channel, wa_template, wa_body, created_by)
     VALUES ($1, app_current_tenant(), $2, 'customer_questions', 'draft', 'customer', '{}', '{}', $3, $4, 'en', 'whatsapp', $5, $4, $6)`,
    [id, rfqId, `About your request ${reference}`, needDetailsSentence(reference), TEMPLATE_NEED_DETAILS, actor]);
  await addTimeline(tx, { rfqId, actor, kind: 'draft.made', data: { kind: 'customer_questions', channel: 'whatsapp' } });
  return id;
}
