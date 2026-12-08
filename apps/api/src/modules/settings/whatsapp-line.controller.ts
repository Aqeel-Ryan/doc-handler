import { Body, Controller, Get, Inject, Patch, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { audit } from '@spot/kernel';
import { customerLine } from '@spot/intake/whatsapp';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

/**
 * The Admin's settings of the WhatsApp CUSTOMER LINE (round 4.3; decision 33; role definitions: "mail and WhatsApp integration" is the Admin's). The line ships SWITCHED OFF (N3 interim): it is turned on here,
 * by the Admin only, once a line is connected (the connection screen is round 4.5). The retention of message text is the Admin's: 7 to 90 days, 30 by default (decision 33); a change applies to the messages
 * already kept as well (their expiry is counted again from when each was written). The Admin sees no messages here, only the line's state.
 */
const body = z.object({ enabled: z.boolean().optional(), retentionDays: z.number().int().min(7).max(90).optional(), release: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(10).optional() }).strict();

@Controller('settings/whatsapp')
export class WhatsAppLineController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'settings.system')) throw forbidden('Only the Admin changes the WhatsApp line.'); }

  @Get()
  async read(@Req() req: AuthedRequest) {
    this.must(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const line = await customerLine(tx);
      const s = (await tx.query(`SELECT whatsapp_retention_days, whatsapp_quiet_minutes FROM company_setting`)).rows[0];
      const extra = line ? (await tx.query(`SELECT last_four, last_webhook_at FROM whatsapp_connection WHERE id = $1`, [line.id])).rows[0] : null;
      return {
        line: line ? { status: line.status, enabled: line.enabled, templatesAllowed: line.templatesAllowed, lastFour: extra?.last_four ?? null, lastWebhookAt: extra?.last_webhook_at ?? null } : null,
        retentionDays: Number(s?.whatsapp_retention_days ?? 30), quietMinutes: Number(s?.whatsapp_quiet_minutes ?? 2),
        // K1: each template's state at Meta; a held one (re-classified, paused, rated red) is not sent until the Admin looks and releases it
        templates: line ? (await tx.query(`SELECT name, language, category, status, quality, held, held_reason FROM wa_template WHERE connection_id = $1 ORDER BY name`, [line.id])).rows : [],
      };
    });
  }

  @Patch()
  async change(@Req() req: AuthedRequest, @Body() raw: unknown) {
    this.must(req);
    const b = parse(body, raw, 'Switch the line on or off, give the days to keep WhatsApp text (7 to 90), or release a held template.');
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (b.enabled !== undefined) {
        const line = await customerLine(tx);
        if (!line) throw new Coded(409, 'no_line', 'No WhatsApp customer line is connected yet.');
        await tx.query(`UPDATE whatsapp_connection SET enabled = $2, updated_at = now() WHERE id = $1`, [line.id, b.enabled]);
        await audit(tx, { actor: req.actor, action: 'whatsapp.line_changed', entity: 'whatsapp_connection', entityId: line.id, data: { enabled: b.enabled } });
      }
      if (b.release?.length) {
        // the Admin looked: the hold is lifted; the template is still sent only while Meta has it approved, utility and not red (templateStateOf)
        const line = await customerLine(tx);
        if (!line) throw new Coded(409, 'no_line', 'No WhatsApp customer line is connected yet.');
        const r = await tx.query(`UPDATE wa_template SET held = false, held_reason = NULL, updated_at = now() WHERE connection_id = $1 AND name = ANY($2::text[]) AND held RETURNING name`, [line.id, b.release]);
        for (const x of r.rows) await audit(tx, { actor: req.actor, action: 'whatsapp.line_template_released', entity: 'wa_template', entityId: null, data: { name: x.name } });
      }
      if (b.retentionDays !== undefined) {
        const was = Number((await tx.query(`SELECT whatsapp_retention_days FROM company_setting`)).rows[0]?.whatsapp_retention_days ?? 30);
        await tx.query(`UPDATE company_setting SET whatsapp_retention_days = $1`, [b.retentionDays]);
        await tx.query(`UPDATE wa_message SET expires_at = at + make_interval(days => $1)`, [b.retentionDays]);
        await tx.query(`UPDATE wa_media f SET expires_at = m.at + make_interval(days => $1) FROM wa_message m WHERE m.id = f.message_id AND m.tenant_id = f.tenant_id`, [b.retentionDays]);   // the files go with their messages
        await audit(tx, { actor: req.actor, action: 'whatsapp.retention_changed', entity: 'company_setting', entityId: null, data: { from: was, to: b.retentionDays } });
      }
    });
    return this.read(req);
  }
}
