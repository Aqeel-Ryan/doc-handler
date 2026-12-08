import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { withTenant } from '@spot/db';
import { appSecretOf, applyStopsWhileOff, lineOfKey, loadLine, parseWebhook, sameVerify, saveEvents, validSignature, waKeysReady } from '@spot/intake/whatsapp';
import { saveStaffEvents } from '@spot/intake/staffline';
import { Public } from '../../common/auth.guard.ts';
import { StaffLineService } from '../staff-line/staff-line.service.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';

/**
 * META'S WEBHOOK FOR THE CUSTOMER LINE (round 4.3; WHATSAPP-RECONCILE 4.3 step 2). The address carries the line's unguessable key (the registry keeps only its hash), so the right secret is known before
 * the body is read. POST: the RAW body is checked against X-Hub-Signature-256 with the line's app secret, in constant time; a missing or wrong signature is 401 and nothing in the body is read or kept.
 * The events are saved in ONE transaction (messages sealed, deduplicated by Meta's id, a STOP applied at once), and only then is 200 answered: anything else Meta retries. The rest (sorting, reading, answers)
 * is the worker's, from the saved rows (the queue). On the customer line this route never sends anything and writes no outgoing message (decision 5): no auto-reply, no read receipt. On the STAFF line, the staff line's answers to a linked person
 * (never to a customer) are sent before the 200, after the save, each one logged in wa_staff_out.
 * A line switched off (the Admin's switch, off until turned on: N3 interim) answers 200 and keeps no customer message; template and account events are still applied.
 * Round 4.4: the SAME path serves the staff line; the line's purpose decides (whatsapp_connection.purpose). For the staff line this route only RECORDS (wa_staff_event: deduplicated by Meta's id, the text
 * and number sealed); after the save is committed, the staff line answers what was recorded (../staff-line, outside this folder): an unlinked number is never answered.
 */
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  constructor(@Inject(DEPS) private readonly deps: Deps, @Inject(StaffLineService) private readonly staff: StaffLineService) {}

  /** The handshake Meta makes when the webhook is set up: the verify value must match the line's (its hash), else 403. */
  @Get(':key') @Public()
  async handshake(@Param('key') key: string, @Query() q: Record<string, string | undefined>, @Res() res: Response) {
    const found = await lineOfKey(this.deps.db, key);
    if (!found) throw notFound();
    const hash = await withTenant(this.deps.db, found.tenantId, async (tx) => (await tx.query(`SELECT verify_hash FROM whatsapp_connection WHERE id = $1`, [found.connectionId])).rows[0]?.verify_hash as string | null);
    const challenge = String(q['hub.challenge'] ?? '');
    if (q['hub.mode'] !== 'subscribe' || !sameVerify(String(q['hub.verify_token'] ?? ''), hash ?? null) || !/^[A-Za-z0-9_-]{1,200}$/.test(challenge)) throw new Coded(403, 'forbidden', 'Not allowed.');
    res.setHeader('content-type', 'text/plain');
    res.send(challenge);
  }

  @Post(':key') @Public() @HttpCode(200)
  async receive(@Param('key') key: string, @Req() req: Request & { rawBody?: Buffer }) {   // req.body is not used: the raw bytes are parsed after the signature check
    const found = await lineOfKey(this.deps.db, key);
    if (!found) throw notFound();
    if (!waKeysReady()) throw new Coded(503, 'not_configured', 'The WhatsApp line is not set up on this server.');
    const now = this.deps.now();
    const out = await withTenant(this.deps.db, found.tenantId, async (tx) => {
      const line = await loadLine(tx, found.connectionId);
      if (!line) throw notFound();
      const secret = appSecretOf(line);
      if (!secret) throw new Coded(503, 'not_configured', 'The WhatsApp line is not set up on this server.');
      // the signature first: nothing of an unsigned body is read
      if (!req.rawBody || !validSignature(req.rawBody, req.headers['x-hub-signature-256'], secret)) throw new Coded(401, 'bad_signature', 'The signature does not match.');
      // the body is read only now, after the signature passed
      let body: unknown = null;
      try { body = JSON.parse(req.rawBody.toString('utf8')); } catch { throw new Coded(400, 'invalid', 'Not valid JSON.'); }
      const parsed = parseWebhook(body, line.phoneNumberId);
      if (line.purpose === 'staff') {
        // the staff line: Meta's word on its templates and account is applied as for the customer line; a message is only recorded (nothing of a switched-off line is kept)
        await saveEvents(tx, line, parsed.events.filter((e) => e.type === 'template' || e.type === 'account'), now);
        const kept = line.enabled ? await saveStaffEvents(tx, line.id, parsed.events) : { saved: 0, duplicates: 0 };
        return { staff: kept.saved > 0, body: { ok: true, kept: kept.saved, duplicates: kept.duplicates } };
      }
      // switched off by the Admin: no customer message is kept and no number is made. Still applied (no customer text in any of them): Meta's word on the line's templates and account, the delivery
      // statuses of our own sent messages, and a STOP from a number we already hold (W3 review 4.3), so a template can never go after it
      if (!line.enabled) await applyStopsWhileOff(tx, line, parsed.events);
      const events = line.enabled ? parsed.events : parsed.events.filter((e) => e.type === 'template' || e.type === 'account' || e.type === 'status');
      const saved = await saveEvents(tx, line, events, now);
      return { staff: false, body: { ok: true, kept: saved.saved, duplicates: saved.duplicates } };
    });
    if (out.staff) await this.staff.answer(found.tenantId, found.connectionId);   // after the commit: what was recorded is answered (or, for an unlinked number, left unanswered)
    return out.body;
  }
}
