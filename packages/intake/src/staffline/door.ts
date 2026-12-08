import type { Tx } from '@spot/db';
import { openWa, waBind } from '../whatsapp/keys.ts';
import type { WaOutgoing, WaTransport } from '../whatsapp/transport.ts';
import { identityOfUser, staffLine } from './identity.ts';
import { windowOpen } from './rules.ts';
import { isStaffTemplate, staffParams, STAFF_TEMPLATES, StaffParamRefused, type StaffTemplateName } from './templates.ts';

/**
 * THE STAFF LINE'S DOOR (decision 67; WHATSAPP-TEMPLATES K5). The ONE place a message goes out on the staff line, to ONE person's own linked number (whatsapp_identity), never to a customer number (wa_party
 * is not read here) and never on the customer line (the line is the company's purpose = 'staff' connection). Inside the person's 24-hour window: text or reply buttons; outside it: only a STAFF template
 * (STAFF_TEMPLATES, never a customer one), approved by Meta as utility, with parameters that are only a reference, hours, a date or a count. Every message is recorded in wa_staff_out (no text).
 * apps/api/test/no-auto-send.unit.test.ts ("the staff line") holds who may call it: the alert dispatcher and the staff line's answers to the person's own message.
 */
export type StaffMessage =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; text: string; buttons: Array<{ id: string; title: string }> }
  | { kind: 'template'; name: StaffTemplateName; params: string[]; buttonPayloads?: string[] };
export type StaffRefusal = 'line_off' | 'not_linked' | 'window_closed' | 'not_staff_template' | 'bad_params' | 'template_not_approved' | 'templates_off' | 'no_token' | 'not_synced' | 'meta_refused';
export type StaffSent = { ok: true; wamid: string } | { ok: false; code: StaffRefusal };

/** The staff line's template state on Meta: sendable only when approved, utility (as Meta reported it), not RED and not held (WHATSAPP-TEMPLATES K1). */
async function templateOk(tx: Tx, connectionId: string, name: string): Promise<boolean> {
  const r = (await tx.query(`SELECT status, category, quality, held FROM wa_template WHERE connection_id = $1 AND name = $2 AND language = 'en'`, [connectionId, name])).rows[0];
  return !!r && r.status === 'approved' && r.category === 'utility' && r.quality !== 'red' && r.held !== true;
}

export async function sendStaff(tx: Tx, transport: WaTransport, a: { userId: string; message: StaffMessage; now: Date; out: { kind: 'alert' | 'more' | 'reply'; rowId?: string | null }; env?: NodeJS.ProcessEnv }): Promise<StaffSent> {
  const env = a.env ?? process.env;
  const template = a.message.kind === 'template' ? a.message.name : null;
  const done = async (r: StaffSent): Promise<StaffSent> => {
    const status = r.ok ? 'sent' : 'failed';
    if (a.out.rowId) await tx.query(`UPDATE wa_staff_out SET status = $2, wamid = $3, sent_at = $4, template_name = $5, reason = $6 WHERE id = $1`, [a.out.rowId, status, r.ok ? r.wamid : null, r.ok ? a.now : null, template, r.ok ? null : r.code]);
    else await tx.query(`INSERT INTO wa_staff_out (tenant_id, user_id, kind, template_name, status, wamid, reason, created_at, sent_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)`,
      [a.userId, a.out.kind, template, status, r.ok ? r.wamid : null, r.ok ? null : r.code, a.now, r.ok ? a.now : null]);
    return r;
  };
  const line = await staffLine(tx);
  if (!line?.enabled) return done({ ok: false, code: 'line_off' });
  const me = await identityOfUser(tx, a.userId, a.now);
  if (!me || me.connectionId !== line.id) return done({ ok: false, code: 'not_linked' });
  let out: WaOutgoing;
  if (a.message.kind === 'template') {
    if (!isStaffTemplate(a.message.name)) return done({ ok: false, code: 'not_staff_template' });
    let params: string[];
    try { params = staffParams(a.message.name, a.message.params); } catch (e) { if (e instanceof StaffParamRefused) return done({ ok: false, code: 'bad_params' }); throw e; }
    const payloads = a.message.buttonPayloads ?? [];
    // the one quick reply of the approval templates only ever names a request to SHOW (approval:<id>:show), never terms or a decision
    if (payloads.length !== (STAFF_TEMPLATES[a.message.name].button ? 1 : 0) || payloads.some((p) => !/^approval:[0-9a-f-]{36}:show$/.test(p))) return done({ ok: false, code: 'bad_params' });
    if (!line.templatesAllowed) return done({ ok: false, code: 'templates_off' });
    if (!(await templateOk(tx, line.id, a.message.name))) return done({ ok: false, code: 'template_not_approved' });
    out = { kind: 'template', to: me.number, name: a.message.name, language: 'en', params, document: null, buttonPayloads: payloads };
  } else {
    if (!windowOpen(me.lastInboundAt, a.now)) return done({ ok: false, code: 'window_closed' });
    out = a.message.kind === 'text' ? { kind: 'text', to: me.number, text: a.message.text.slice(0, 4096) }
      : { kind: 'buttons', to: me.number, text: a.message.text.slice(0, 1024), document: null, buttons: a.message.buttons.slice(0, 3).map((b) => ({ id: b.id, title: b.title.slice(0, 20) })) };
  }
  const token = openWa(line.tokenSealed, waBind('whatsapp_connection', 'token', line.id), env);   // the token the Admin set on the connection screen (round 4.5: no server setting stands in for it)
  if (!token) return done({ ok: false, code: 'no_token' });
  if (!line.synced) return done({ ok: false, code: 'not_synced' });   // the token, number or account changed: nothing goes before Meta answered the next sync (W3 4.5)
  try {
    const { wamid } = await transport.send({ phoneNumberId: line.phoneNumberId, token }, out);
    return done({ ok: true, wamid });
  } catch {
    return done({ ok: false, code: 'meta_refused' });
  }
}
