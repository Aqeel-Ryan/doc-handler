import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { applyTemplate } from './store.ts';
import { graphBase } from './transport.ts';

/**
 * "SYNC WITH META" (round 4.5; WHATSAPP-RECONCILE 4.5 items 1 and 3; WHATSAPP-TEMPLATES K1). The Admin's press reads, from Meta's Graph API, the line's message templates (name, language, status, category,
 * quality) and its number (the approved display name, the quality rating, the messaging limit). GET only: nothing is sent to anyone, and nothing here can send. The network calls run OUTSIDE any database
 * transaction; what came back is then written by `applySync` in the company's transaction, through the same rule as Meta's webhooks (`applyTemplate`): a template Meta re-classified away from utility, paused,
 * disabled or rated RED is HELD until the Admin looks. Only the names the line sends are kept (the customer line's three; the staff line's sixteen: its seventeen less the sanctions template, which never goes on the staff line); a name of ours that Meta does not list is kept as
 * "pending" (never sent).
 */
export interface MetaTemplate { name: string; language: string; status: 'approved' | 'pending' | 'rejected' | 'paused' | 'disabled'; category: 'utility' | 'marketing' | 'authentication' | null; quality: 'green' | 'yellow' | 'red' | 'unknown' }
export interface MetaNumber { displayPhone: string | null; verifiedName: string | null; quality: 'green' | 'yellow' | 'red' | 'unknown'; limit: string | null }
export class MetaRefused extends Error { constructor(readonly status: number, readonly code: number | null) { super(`Meta refused (${status}${code ? `, code ${code}` : ''})`); this.name = 'MetaRefused'; } }

const STATUS: Record<string, MetaTemplate['status']> = {
  APPROVED: 'approved', PENDING: 'pending', IN_APPEAL: 'pending', LIMIT_EXCEEDED: 'pending', REJECTED: 'rejected',
  PAUSED: 'paused', FLAGGED: 'paused', DISABLED: 'disabled', PENDING_DELETION: 'disabled', DELETED: 'disabled', ARCHIVED: 'disabled',
};
const lower = (v: unknown) => String(v ?? '').toLowerCase();
const categoryOf = (v: unknown): MetaTemplate['category'] => { const c = lower(v); return c === 'utility' || c === 'marketing' || c === 'authentication' ? c : null; };
const qualityOf = (v: unknown): MetaTemplate['quality'] => { const q = lower(v); return q === 'green' || q === 'yellow' || q === 'red' ? q : 'unknown'; };
const MAX_PAGES = 20;

interface Opts { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch }
async function getJson(url: string, token: string, o: Opts): Promise<Record<string, unknown>> {
  const r = await (o.fetchImpl ?? fetch)(url, { headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new MetaRefused(r.status, Number((body.error as { code?: unknown } | undefined)?.code) || null);
  return body;
}

/** The templates of the WhatsApp Business Account, every page (at most 20 pages of 100). */
export async function fetchTemplates(a: { wabaId: string; token: string }, o: Opts = {}): Promise<MetaTemplate[]> {
  if (!/^[0-9]{5,30}$/.test(a.wabaId)) throw new Error('not a WhatsApp Business Account id');
  const out: MetaTemplate[] = [];
  const base = graphBase(o.env);
  let url: string | null = `${base}/${a.wabaId}/message_templates?fields=name,language,status,category,quality_score&limit=100`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const body = await getJson(url, a.token, o);
    for (const t of Array.isArray(body.data) ? body.data as Array<Record<string, unknown>> : []) {
      const name = typeof t.name === 'string' && /^[a-z0-9_]{1,64}$/.test(t.name) ? t.name : null;
      const language = typeof t.language === 'string' && /^[a-z]{2}(_[A-Z]{2})?$/.test(t.language) ? t.language : null;
      const status = STATUS[String(t.status ?? '').toUpperCase()];
      if (!name || !language || !status) continue;
      out.push({ name, language, status, category: categoryOf(t.category), quality: qualityOf((t.quality_score as { score?: unknown } | undefined)?.score) });
    }
    // the next page: only an address on the same Graph host (a cursor), never one Meta's answer could point elsewhere
    const after = (body.paging as { cursors?: { after?: unknown }; next?: unknown } | undefined);
    url = typeof after?.next === 'string' && typeof after.cursors?.after === 'string' && /^[A-Za-z0-9=_-]{1,400}$/.test(after.cursors.after)
      ? `${base}/${a.wabaId}/message_templates?fields=name,language,status,category,quality_score&limit=100&after=${encodeURIComponent(after.cursors.after)}` : null;
  }
  return out;
}

/** The line's number as Meta holds it: its approved display name, quality rating and messaging limit tier. */
export async function fetchNumber(a: { phoneNumberId: string; token: string }, o: Opts = {}): Promise<MetaNumber> {
  if (!/^[0-9]{5,30}$/.test(a.phoneNumberId)) throw new Error('not a phone number id');
  const b = await getJson(`${graphBase(o.env)}/${a.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier`, a.token, o);
  const s = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const limit = s(b.messaging_limit_tier, 40);
  return { displayPhone: s(b.display_phone_number, 40), verifiedName: s(b.verified_name, 200), quality: qualityOf(b.quality_rating), limit: limit && /^[A-Z0-9_]{1,40}$/.test(limit) ? limit : null };
}

/** Writes what Meta said, in the company's transaction. Returns the templates written, the ones newly held and our names Meta does not list. */
export async function applySync(tx: Tx, connectionId: string, got: { templates: MetaTemplate[]; number: MetaNumber }, names: readonly string[], actor: string, now: Date): Promise<{ templates: number; held: string[]; missing: string[] }> {
  const ours = new Set(names);
  const held: string[] = [];
  let n = 0;
  for (const t of got.templates) {
    if (!ours.has(t.name)) continue;
    const h = await applyTemplate(tx, connectionId, { name: t.name, language: t.language, status: t.status, category: t.category, quality: t.quality });
    if (h) held.push(t.name);
    n++;
  }
  const listed = new Set(got.templates.filter((t) => t.language === 'en').map((t) => t.name));
  const missing = names.filter((x) => !listed.has(x));
  if (missing.length) await tx.query(`UPDATE wa_template SET status = 'pending', updated_at = now() WHERE connection_id = $1 AND language = 'en' AND name = ANY($2::text[])`, [connectionId, missing]);
  const digits = (got.number.displayPhone ?? '').replace(/\D+/g, '');
  await tx.query(
    `UPDATE whatsapp_connection SET verified_name = $2, number_quality = $3, messaging_limit = $4, last_four = coalesce($5, last_four), synced_at = $6, status = CASE WHEN status = 'pending' THEN 'connected' ELSE status END, updated_at = now() WHERE id = $1`,
    [connectionId, got.number.verifiedName, got.number.quality, got.number.limit, digits.length >= 4 ? digits.slice(-4) : null, now]);
  await audit(tx, { actor, action: 'whatsapp.line_synced', entity: 'whatsapp_connection', entityId: connectionId, data: { templates: n, held, missing: missing.length } });
  return { templates: n, held, missing };
}
