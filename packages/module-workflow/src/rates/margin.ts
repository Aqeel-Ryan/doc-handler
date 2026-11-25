import type { Tx } from '@marsa/db';
import { audit, samePortCode } from '@marsa/kernel';
import { WorkflowError, type JobRow } from '../jobs.ts';
import { nameKey, noticePreferenceFor } from '../bookings/clients.ts';
import { loadPortResolver } from './ports.ts';

/**
 * Margin rules: a margin by customer, lane (countries or ports), line (the freight partner whose rate it is) and mode. For a quote the MOST SPECIFIC rule that matches wins
 * (customer outweighs line outweighs lane outweighs mode; a port outweighs a country; a tie goes to the newest). The result is a SUGGESTION: Sales still confirms the margin
 * for the shipment (customer.ts), and no rule is applied silently. Rules, and the margin they give, are for people who may see margins (margin.view): the routes that
 * serve them require it, and quote views drop cost and margin for everyone else.
 */
export interface MarginRule { id: string; client_id: string | null; client_name: string | null; partner_id: string | null; partner_name: string | null; mode: 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL' | null; origin_country: string | null; origin_key: string | null; destination_country: string | null; destination_key: string | null; margin_pct: number; note: string | null; active: boolean; created_by: string; created_at: Date }
export interface RuleInput { clientId?: string | null; partnerId?: string | null; mode?: 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL' | null; originCountry?: string | null; originPort?: string | null; destinationCountry?: string | null; destinationPort?: string | null; marginPct: number; note?: string | null }

export async function listMarginRules(tx: Tx): Promise<MarginRule[]> {
  return (await tx.query(`SELECT r.id, r.client_id, c.name AS client_name, r.partner_id, p.name AS partner_name, r.mode, r.origin_country, r.origin_key, r.destination_country, r.destination_key, r.margin_pct::float8 AS margin_pct, r.note, r.active, r.created_by, r.created_at
    FROM margin_rule r LEFT JOIN client c ON c.id = r.client_id LEFT JOIN freight_partner p ON p.id = r.partner_id ORDER BY r.active DESC, r.created_at DESC`)).rows;
}

export async function addMarginRule(tx: Tx, actor: string, i: RuleInput): Promise<string> {
  if (!Number.isFinite(i.marginPct) || !(i.marginPct >= 0 && i.marginPct < 100)) throw new WorkflowError('invalid', 'The margin must be between 0 and 100%.');
  const cc = (v: string | null | undefined) => { const s = (v ?? '').trim().toUpperCase(); if (s && !/^[A-Z]{2}$/.test(s)) throw new WorkflowError('invalid', `“${v}” is not a two-letter country code.`); return s || null; };
  const oc = cc(i.originCountry), dc = cc(i.destinationCountry);
  // a port in a rule is stored as its UN/LOCODE; a port MARSA is not sure of is refused with suggestions (confirm it as an alias first)
  const ports = await loadPortResolver(tx);
  const code = (raw: string | null | undefined) => {
    if (!raw?.trim()) return null;
    const r = ports.resolve(raw);
    if (r.status === 'known') return r.code;
    throw new WorkflowError('invalid', `“${raw}” is not a port MARSA knows${r.status === 'uncertain' && r.suggestions.length ? ` (did you mean ${r.suggestions.map((s) => `${s.name} ${s.code}`).join(', ')}?)` : ''}. Confirm it on the Ports page, or use its UN/LOCODE.`);
  };
  const op = code(i.originPort), dp = code(i.destinationPort);
  if (!i.clientId && !i.partnerId && !i.mode && !oc && !dc && !op && !dp) throw new WorkflowError('invalid', 'A rule needs at least one condition (a customer, a line, a mode or a lane). The company default margin is a setting, not a rule.');
  if (i.clientId && !(await tx.query(`SELECT 1 FROM client WHERE id = $1`, [i.clientId])).rows[0]) throw new WorkflowError('invalid', 'That customer is not in your client master.');
  if (i.partnerId && !(await tx.query(`SELECT 1 FROM freight_partner WHERE id = $1`, [i.partnerId])).rows[0]) throw new WorkflowError('invalid', 'That freight partner does not exist.');
  const dup = (await tx.query(`SELECT 1 FROM margin_rule WHERE active AND client_id IS NOT DISTINCT FROM $1 AND partner_id IS NOT DISTINCT FROM $2 AND mode IS NOT DISTINCT FROM $3 AND origin_country IS NOT DISTINCT FROM $4 AND origin_key IS NOT DISTINCT FROM $5 AND destination_country IS NOT DISTINCT FROM $6 AND destination_key IS NOT DISTINCT FROM $7`,
    [i.clientId ?? null, i.partnerId ?? null, i.mode ?? null, oc, op, dc, dp])).rows[0];
  if (dup) throw new WorkflowError('conflict', 'An active rule with exactly these conditions already exists. Switch it off first.');
  const id = (await tx.query(`INSERT INTO margin_rule (tenant_id, client_id, partner_id, mode, origin_country, origin_key, destination_country, destination_key, margin_pct, note, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [i.clientId ?? null, i.partnerId ?? null, i.mode ?? null, oc, op, dc, dp, i.marginPct, i.note?.slice(0, 300) ?? null, actor])).rows[0].id as string;
  await audit(tx, { actor, action: 'margin.rule_added', entity: 'margin_rule', entityId: id, data: { margin_pct: i.marginPct, client: !!i.clientId, partner: !!i.partnerId, mode: i.mode ?? null, lane: [oc ?? op, dc ?? dp].join('>') } });
  return id;
}
export async function setMarginRuleActive(tx: Tx, actor: string, id: string, active: boolean): Promise<void> {
  const r = await tx.query(`UPDATE margin_rule SET active = $2 WHERE id = $1 RETURNING id`, [id, active]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor, action: active ? 'margin.rule_on' : 'margin.rule_off', entity: 'margin_rule', entityId: id });
}

/** The client a job belongs to: by the customer's email (exact, or a domain only one client has), else by the name. Null when unknown or ambiguous. */
export async function clientOfJob(tx: Tx, job: Pick<JobRow, 'customer_email' | 'customer_name'>): Promise<string | null> {
  const byMail = await noticePreferenceFor(tx, job.customer_email);
  if (byMail) return byMail.clientId;
  if (!job.customer_name) return null;
  const rows = (await tx.query(`SELECT id FROM client WHERE merged_into IS NULL AND name_key = $1 LIMIT 2`, [nameKey(job.customer_name)])).rows;
  return rows.length === 1 ? rows[0].id : null;
}

export interface Suggestion { pct: number; ruleId: string; why: string; score: number }

/** Most specific active rule for this job and the line (partner) whose rate is quoted. Null when no rule matches: the company default is then only a starting value on the screen. */
export async function suggestMargin(tx: Tx, job: Pick<JobRow, 'customer_email' | 'customer_name' | 'mode' | 'origin_port' | 'destination_port' | 'origin_country' | 'destination_country'>, partnerId: string | null): Promise<Suggestion | null> {
  const clientId = await clientOfJob(tx, job);
  const ports = await loadPortResolver(tx);
  const pm = job.mode === 'AIR' ? 'air' : 'sea';
  const jo = ports.resolve(job.origin_port, job.origin_country, pm), jd = ports.resolve(job.destination_port, job.destination_country, pm);
  const oKey = jo.status === 'known' ? jo.code : null, dKey = jd.status === 'known' ? jd.code : null;
  const oc = (job.origin_country ?? (jo.status === 'known' ? jo.country : null))?.toUpperCase() ?? null, dc = (job.destination_country ?? (jd.status === 'known' ? jd.country : null))?.toUpperCase() ?? null;
  const rules = await listMarginRules(tx);
  let best: (Suggestion & { at: number }) | null = null;
  for (const r of rules) {
    if (!r.active) continue;
    if (r.client_id && r.client_id !== clientId) continue;
    if (r.partner_id && r.partner_id !== partnerId) continue;
    if (r.mode && r.mode !== job.mode) continue;
    if (r.origin_key && !samePortCode(r.origin_key, oKey, pm)) continue;
    if (r.destination_key && !samePortCode(r.destination_key, dKey, pm)) continue;
    if (r.origin_country && r.origin_country.trim() !== oc) continue;
    if (r.destination_country && r.destination_country.trim() !== dc) continue;
    const score = (r.client_id ? 16 : 0) + (r.partner_id ? 8 : 0) + (r.origin_key ? 3 : 0) + (r.destination_key ? 3 : 0) + (r.origin_country ? 1 : 0) + (r.destination_country ? 1 : 0) + (r.mode ? 1 : 0);
    const at = new Date(r.created_at).getTime();
    if (!best || score > best.score || (score === best.score && at > best.at)) {
      const parts = [r.client_name && `customer ${r.client_name}`, r.partner_name && `line ${r.partner_name}`, r.mode, (r.origin_key || r.origin_country) && `from ${r.origin_key ?? r.origin_country}`, (r.destination_key || r.destination_country) && `to ${r.destination_key ?? r.destination_country}`].filter(Boolean);
      best = { pct: r.margin_pct, ruleId: r.id, why: `Margin rule: ${parts.join(', ')} = ${r.margin_pct}%${r.note ? ` (${r.note})` : ''}`, score, at };
    }
  }
  return best ? { pct: best.pct, ruleId: best.ruleId, why: best.why, score: best.score } : null;
}
