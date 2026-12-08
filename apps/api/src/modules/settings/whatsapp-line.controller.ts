import { randomBytes, randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { can } from '@spot/access';
import { audit } from '@spot/kernel';
import { applySync, CUSTOMER_TEMPLATES, fetchNumber, fetchTemplates, keyHash, MetaRefused, openWa, sealWa, verifyHash, waBind, type MetaNumber, type MetaTemplate } from '@spot/intake/whatsapp';
import { STAFF_LINE_TEMPLATES } from '@spot/intake/staffline';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { signoffGate } from '../whatsapp/signoff-gate.ts';

/**
 * THE ADMIN'S WHATSAPP CONNECTION SCREEN (round 4.5; WHATSAPP-RECONCILE 4.5 item 3; decisions 33 and 67; role definitions: "mail and WhatsApp integration" is the Admin's). Per line (customer, staff), the
 * Admin enters the phone number id, the WhatsApp Business Account id, the access token, the app secret and the webhook verify token. The token and the app secret are SEALED on the line (WA key ring, bound
 * to the row) and are never shown back: the screen only says "set". The verify token is kept as a hash. The webhook address carries a random key, sealed on the line so the Admin can read the address again;
 * the registry keeps only its hash. Each line ships SWITCHED OFF (N3 interim) and only the Admin turns it on, once its secrets are set and Meta answered a sync, and (round 5.0) once the sign-off gate passed.
 * "Sync with Meta" reads the line's templates and number (GET only, outside the database transaction) and applies the safety switch-off (WHATSAPP-TEMPLATES K1): a template Meta re-classified, paused or
 * rated RED is held until the Admin releases it here; an account restriction stops template sending until the Admin allows it again. The Admin sees no message and no customer here, only the line's state.
 * The retention of WhatsApp text is the Admin's too (decision 33: 7 to 90 days, 30 by default).
 */
const PURPOSES = ['customer', 'staff'] as const;
type Purpose = (typeof PURPOSES)[number];
const NAMES: Record<Purpose, readonly string[]> = { customer: Object.keys(CUSTOMER_TEMPLATES), staff: Object.keys(STAFF_LINE_TEMPLATES) };   // never the sanctions template (NEVER_ON_STAFF_LINE)
const LABEL: Record<Purpose, string> = { customer: 'customer', staff: 'staff' };

const change = z.object({
  line: z.enum(PURPOSES).optional(),
  enabled: z.boolean().optional(),
  allowTemplates: z.literal(true).optional(),
  retentionDays: z.number().int().min(7).max(90).optional(),
  release: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(20).optional(),
}).strict();
const id = z.string().regex(/^[0-9]{5,30}$/);
const connect = z.object({
  line: z.enum(PURPOSES),
  phoneNumberId: id.optional(),
  wabaId: id.optional(),
  accessToken: z.string().regex(/^[A-Za-z0-9_\-.|=+/]{20,2000}$/).optional(),
  appSecret: z.string().regex(/^[A-Za-z0-9]{16,128}$/).optional(),
  verifyToken: z.string().regex(/^[A-Za-z0-9_.~-]{8,200}$/).optional(),
}).strict();

const which = z.object({ line: z.enum(PURPOSES) }).strict();
/** The public address Meta posts to: WA_WEBHOOK_BASE (the API's public https address). Outside production only, API_URL stands in; in production no address is shown unless WA_WEBHOOK_BASE is an https address (W3 4.5). */
export const webhookBase = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const prod = env.NODE_ENV === 'production';
  const base = (env.WA_WEBHOOK_BASE || (prod ? '' : env.API_URL) || '').replace(/\/+$/, '');
  return !base || (prod && !/^https:\/\/[^\s/]+/.test(base)) ? null : base;   // in production only an https address (W3 4.5, 2nd review)
};
/** "No webhook for a day": Meta delivers at least the statuses of what was sent; a line on with nothing for 24 hours is worth a look. */
const QUIET_HOURS = 24;

@Controller('settings/whatsapp')
export class WhatsAppLineController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'settings.system')) throw forbidden('Only the Admin changes the WhatsApp line.'); }

  private async view(tx: Tx, purpose: Purpose) {
    const r = (await tx.query(`SELECT * FROM whatsapp_connection WHERE purpose = $1`, [purpose])).rows[0];
    if (!r) return null;
    const key = openWa(r.webhook_key_sealed, waBind('whatsapp_connection', 'webhook_key', r.id));
    const base = webhookBase();
    const rows = (await tx.query(`SELECT name, language, category, status, quality, held, held_reason FROM wa_template WHERE connection_id = $1 AND language = 'en'`, [r.id])).rows;
    const byName = new Map(rows.map((t) => [t.name as string, t]));
    const now = this.deps.now();
    const last = r.last_webhook_at ? new Date(r.last_webhook_at) : null;
    return {
      purpose, status: r.status as string, enabled: r.enabled === true, templatesAllowed: r.templates_allowed !== false,
      phoneNumberId: r.phone_number_id as string, wabaId: (r.account_id ?? null) as string | null, lastFour: r.last_four ?? null, verifiedName: r.verified_name ?? null,
      numberQuality: r.number_quality ?? null, messagingLimit: r.messaging_limit ?? null,
      // the secrets are never shown back: only whether each one is set
      tokenSet: !!r.token_sealed, appSecretSet: !!r.app_secret_sealed, verifyTokenSet: !!r.verify_hash,
      webhookUrl: key && base ? `${base}/webhooks/whatsapp/${key}` : null,
      // why there is no address: the server has no public address set (WA_WEBHOOK_BASE), or the line has no key yet
      webhookMissing: key && !base ? 'no_public_address' : null,
      lastWebhookAt: r.last_webhook_at ?? null, lastAccountUpdateAt: r.last_account_update_at ?? null, syncedAt: r.synced_at ?? null,
      health: !r.enabled ? 'off' : !last ? 'no_webhook_yet' : now.getTime() - last.getTime() > QUIET_HOURS * 3_600_000 ? 'quiet' : 'ok',
      // our templates for this line, each as Meta last reported it (a name Meta has not reported is "missing"); held = not sent until the Admin releases it
      templates: NAMES[purpose].map((name) => {
        const t = byName.get(name);
        const sendable = !!t && t.status === 'approved' && t.category === 'utility' && t.quality !== 'red' && t.held !== true;
        return t ? { name, category: t.category ?? null, status: t.status, quality: t.quality, held: t.held === true, heldReason: t.held_reason ?? null, sendable } : { name, category: null, status: 'missing', quality: null, held: false, heldReason: null, sendable: false };
      }),
    };
  }

  private state(req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const s = (await tx.query(`SELECT whatsapp_retention_days, whatsapp_quiet_minutes FROM company_setting`)).rows[0];
      return {
        lines: { customer: await this.view(tx, 'customer'), staff: await this.view(tx, 'staff') },
        // round 5.0: whether a line may be switched on at all yet (the sign-off gate), and why not
        gate: ((g) => (g.open ? { open: true, code: null, message: null } : { open: false, code: g.code, message: g.message }))(signoffGate()),
        retentionDays: Number(s?.whatsapp_retention_days ?? 30), quietMinutes: Number(s?.whatsapp_quiet_minutes ?? 2),
      };
    });
  }

  @Get()
  async read(@Req() req: AuthedRequest) {
    this.must(req);
    return this.state(req);
  }

  /** Connect a line, or change what was entered. A secret given replaces the stored one; one left out stays. Nothing secret is ever returned. */
  @Put('line')
  async connect(@Req() req: AuthedRequest, @Body() raw: unknown) {
    this.must(req);
    const b = parse(connect, raw, 'Say which line (customer or staff), and give the phone number id and the WhatsApp Business Account id (digits), the access token, the app secret (letters and digits) and a webhook verify token of 8 or more letters, digits, dots, dashes or underscores.');
    const purpose: Purpose = b.line;
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const was = (await tx.query(`SELECT * FROM whatsapp_connection WHERE purpose = $1 FOR UPDATE`, [purpose])).rows[0];
      if (!was && (!b.phoneNumberId || !b.wabaId || !b.accessToken || !b.appSecret || !b.verifyToken)) throw new Coded(422, 'incomplete', 'To connect a line, give all five: the phone number id, the WhatsApp Business Account id, the access token, the app secret and the webhook verify token.');
      // the two lines are two numbers (decision 67): the same number cannot be both
      if (b.phoneNumberId && (await tx.query(`SELECT 1 FROM whatsapp_connection WHERE purpose <> $1 AND phone_number_id = $2`, [purpose, b.phoneNumberId])).rowCount) throw new Coded(409, 'same_number', 'This number is already the other line. The customer line and the staff line are two numbers.');
      const lineId: string = was?.id ?? randomUUID();
      const set: string[] = [];
      if (!was) {
        const key = randomBytes(32).toString('base64url');
        await tx.query(
          `INSERT INTO whatsapp_connection (id, tenant_id, purpose, phone_number_id, account_id, status, enabled, created_by, webhook_key_sealed) VALUES ($1, app_current_tenant(), $2, $3, $4, 'pending', false, $5, $6)`,
          [lineId, purpose, b.phoneNumberId, b.wabaId, req.actor, sealWa(key, waBind('whatsapp_connection', 'webhook_key', lineId))]);
        await tx.query(`INSERT INTO whatsapp_registry (key_hash, tenant_id, connection_id) VALUES ($1, app_current_tenant(), $2)`, [keyHash(key), lineId]);
      } else {
        // another number on the line: it is switched off and must be synced again before it is turned on (the safe direction)
        if (b.phoneNumberId && b.phoneNumberId !== was.phone_number_id) { await tx.query(`UPDATE whatsapp_connection SET phone_number_id = $2, enabled = false, status = 'pending', verified_name = NULL, number_quality = NULL, messaging_limit = NULL, last_four = NULL WHERE id = $1`, [lineId, b.phoneNumberId]); set.push('phone_number_id'); }
        // another WhatsApp Business Account: as another number (W3 4.5): the line is switched off, its templates are 'pending' (they belong to the old account) until the next successful sync
        if (b.wabaId && b.wabaId !== was.account_id) {
          await tx.query(`UPDATE whatsapp_connection SET account_id = $2, enabled = false, status = 'pending' WHERE id = $1`, [lineId, b.wabaId]);
          await tx.query(`UPDATE wa_template SET status = 'pending', updated_at = now() WHERE connection_id = $1`, [lineId]);
          set.push('waba_id');
        }
        if (!was.webhook_key_sealed) {
          // a line made before round 4.5 (by hand) gets its address key now
          const key = randomBytes(32).toString('base64url');
          await tx.query(`UPDATE whatsapp_connection SET webhook_key_sealed = $2 WHERE id = $1`, [lineId, sealWa(key, waBind('whatsapp_connection', 'webhook_key', lineId))]);
          await tx.query(`INSERT INTO whatsapp_registry (key_hash, tenant_id, connection_id) VALUES ($1, app_current_tenant(), $2) ON CONFLICT (connection_id) DO NOTHING`, [keyHash(key), lineId]);
        }
      }
      // a new token is unproven: the line's sync is 'pending' and nothing is sent on it until Meta answers the next sync (W3 4.5); a line that was on stays on, so it keeps receiving
      if (b.accessToken) { await tx.query(`UPDATE whatsapp_connection SET token_sealed = $2, status = CASE WHEN $3 THEN 'pending' ELSE status END WHERE id = $1`, [lineId, sealWa(b.accessToken, waBind('whatsapp_connection', 'token', lineId)), !!was]); set.push('access_token'); }
      if (b.appSecret) { await tx.query(`UPDATE whatsapp_connection SET app_secret_sealed = $2 WHERE id = $1`, [lineId, sealWa(b.appSecret, waBind('whatsapp_connection', 'app_secret', lineId))]); set.push('app_secret'); }
      if (b.verifyToken) { await tx.query(`UPDATE whatsapp_connection SET verify_hash = $2 WHERE id = $1`, [lineId, verifyHash(b.verifyToken)]); set.push('verify_token'); }
      await tx.query(`UPDATE whatsapp_connection SET updated_at = now() WHERE id = $1`, [lineId]);
      // the audit names WHAT was set, never a value
      await audit(tx, { actor: req.actor, action: was ? 'whatsapp.line_changed' : 'whatsapp.line_connected', entity: 'whatsapp_connection', entityId: lineId, data: { line: purpose, set: was ? set : ['phone_number_id', 'waba_id', ...set] } });
    });
    return this.state(req);
  }

  /** "Sync with Meta": the line's templates and number, read from Meta (GET only) and written through the safety switch-off. */
  @Post('sync') @HttpCode(200)
  async sync(@Req() req: AuthedRequest, @Body() raw: unknown) {
    this.must(req);
    const purpose: Purpose = parse(which, raw, 'Say which line: customer or staff.').line;
    const line = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT id, phone_number_id, account_id, token_sealed FROM whatsapp_connection WHERE purpose = $1`, [purpose])).rows[0]);
    if (!line) throw new Coded(409, 'no_line', `No WhatsApp ${LABEL[purpose]} line is connected yet.`);
    const token = openWa(line.token_sealed, waBind('whatsapp_connection', 'token', line.id));
    if (!token || !line.account_id) throw new Coded(409, 'not_connected', 'Enter the WhatsApp Business Account id and the access token first.');
    // Meta is asked outside any database transaction
    let got: { templates: MetaTemplate[]; number: MetaNumber };
    try {
      got = { templates: await fetchTemplates({ wabaId: line.account_id, token }), number: await fetchNumber({ phoneNumberId: line.phone_number_id, token }) };
    } catch (e) {
      if (e instanceof MetaRefused && (e.status === 401 || e.code === 190)) throw new Coded(502, 'meta_token', 'Meta did not accept the access token. Check it and enter it again.');
      throw new Coded(502, 'meta_unreachable', 'Meta did not answer, or refused the request. Check the ids and try again.');
    }
    const r = await withTenant(this.deps.db, req.tenantId, (tx) => applySync(tx, line.id, got, NAMES[purpose], req.actor, this.deps.now()));
    return { ...(await this.state(req)), synced: r };
  }

  @Patch()
  async change(@Req() req: AuthedRequest, @Body() raw: unknown) {
    this.must(req);
    const b = parse(change, raw, 'Switch a line on or off, allow templates again, give the days to keep WhatsApp text (7 to 90), or release a held template.');
    const purpose: Purpose = b.line ?? 'customer';
    await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const line = (b.enabled !== undefined || b.release?.length || b.allowTemplates) ? (await tx.query(`SELECT id, token_sealed, app_secret_sealed, verify_hash, status FROM whatsapp_connection WHERE purpose = $1 FOR UPDATE`, [purpose])).rows[0] : null;
      const needLine = () => { if (!line) throw new Coded(409, 'no_line', `No WhatsApp ${LABEL[purpose]} line is connected yet.`); return line; };
      if (b.enabled !== undefined) {
        const l = needLine();
        // a line goes on only with its secrets set and after Meta answered a sync for it (its token works)
        if (b.enabled && (!l.token_sealed || !l.app_secret_sealed || !l.verify_hash)) throw new Coded(409, 'not_connected', 'Enter the access token, the app secret and the webhook verify token before switching the line on.');
        if (b.enabled && l.status === 'pending') throw new Coded(409, 'not_synced', 'Press "Sync with Meta" first: the line goes on once Meta has answered for its number.');
        // round 5.0 (the owner, 9 Dec 2026): neither line goes on until the sign-off fix has passed (./../whatsapp/signoff-gate.ts); switching off is never refused
        const gate = signoffGate();
        if (b.enabled && !gate.open) throw new Coded(409, gate.code, gate.message);
        await tx.query(`UPDATE whatsapp_connection SET enabled = $2, updated_at = now() WHERE id = $1`, [l.id, b.enabled]);
        await audit(tx, { actor: req.actor, action: 'whatsapp.line_changed', entity: 'whatsapp_connection', entityId: l.id, data: { line: purpose, enabled: b.enabled } });
      }
      if (b.allowTemplates) {
        // the Admin looked at Meta's account restriction: template sending is allowed again (each template still goes only while it is approved, utility, not red and not held)
        const l = needLine();
        await tx.query(`UPDATE whatsapp_connection SET templates_allowed = true, status = CASE WHEN status = 'restricted' THEN 'connected' ELSE status END, updated_at = now() WHERE id = $1`, [l.id]);
        await audit(tx, { actor: req.actor, action: 'whatsapp.line_templates_allowed', entity: 'whatsapp_connection', entityId: l.id, data: { line: purpose } });
      }
      if (b.release?.length) {
        // the Admin looked: the hold is lifted; the template is still sent only while Meta has it approved, utility and not red (templateStateOf)
        const l = needLine();
        const r = await tx.query(`UPDATE wa_template SET held = false, held_reason = NULL, updated_at = now() WHERE connection_id = $1 AND name = ANY($2::text[]) AND held RETURNING name`, [l.id, b.release]);
        for (const x of r.rows) await audit(tx, { actor: req.actor, action: 'whatsapp.line_template_released', entity: 'wa_template', entityId: null, data: { line: purpose, name: x.name } });
      }
      if (b.retentionDays !== undefined) {
        const was = Number((await tx.query(`SELECT whatsapp_retention_days FROM company_setting`)).rows[0]?.whatsapp_retention_days ?? 30);
        await tx.query(`UPDATE company_setting SET whatsapp_retention_days = $1`, [b.retentionDays]);
        await tx.query(`UPDATE wa_message SET expires_at = at + make_interval(days => $1)`, [b.retentionDays]);
        await tx.query(`UPDATE wa_media f SET expires_at = m.at + make_interval(days => $1) FROM wa_message m WHERE m.id = f.message_id AND m.tenant_id = f.tenant_id`, [b.retentionDays]);   // the files go with their messages
        await audit(tx, { actor: req.actor, action: 'whatsapp.retention_changed', entity: 'company_setting', entityId: null, data: { from: was, to: b.retentionDays } });
      }
    });
    return this.state(req);
  }
}
