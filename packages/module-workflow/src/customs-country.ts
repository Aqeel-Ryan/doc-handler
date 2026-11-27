import type { Tx } from '@marsa/db';
import { audit, countryOfPort, loadPortResolver, noRulesMessage, PROFILE_TEMPLATES, type ProfileFields } from '@marsa/kernel';
import { addEvent, WorkflowError } from './jobs.ts';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { instructionInsurance, latestInstruction } from './customs-library.ts';

/**
 * Country profiles for Customs: one engine, each country's rules a profile (data). Which profile applies is derived, never guessed: from the job's customs port (its UN/LOCODE
 * prefix). The country must be enabled for the company and have a profile; otherwise the answer is "No rules configured for <country>" and no other country's rules are used.
 */
export interface ProfileVersion { id: string; country: string; version: number; fields: ProfileFields; note: string | null; created_by: string; created_at: Date }
export type CountryRules = { status: 'ok'; country: string; profile: ProfileVersion; source: 'port' | 'override' } | { status: 'no_rules'; country: string | null; message: string; source: 'port' | 'override' | null };

const COUNTRY = /^[A-Z]{2}$/;
const clean = (c: string) => { const x = c.trim().toUpperCase(); if (!COUNTRY.test(x)) throw new WorkflowError('invalid', 'Give the country as its two letters, for example QA.'); return x; };

export async function enabledCountries(tx: Tx): Promise<string[]> {
  return (await tx.query(`SELECT country FROM tenant_customs_country ORDER BY country`)).rows.map((r) => String(r.country).trim());
}

export async function latestProfile(tx: Tx, country: string): Promise<ProfileVersion | null> {
  const r = (await tx.query(`SELECT id, country, version, fields, note, created_by, created_at FROM country_profile_version WHERE country = $1 ORDER BY version DESC LIMIT 1`, [country])).rows[0];
  return r ? { ...r, country: String(r.country).trim() } : null;
}

export async function profileHistory(tx: Tx, country: string): Promise<ProfileVersion[]> {
  return (await tx.query(`SELECT id, country, version, fields, note, created_by, created_at FROM country_profile_version WHERE country = $1 ORDER BY version DESC`, [clean(country)])).rows.map((r) => ({ ...r, country: String(r.country).trim() }));
}

/** An Owner turns a country on. Its profile starts from MARSA's template for that country, if there is one (every value marked as unconfirmed), else empty. */
export async function enableCountry(tx: Tx, actor: string, country: string): Promise<void> {
  const c = clean(country);
  await tx.query(`INSERT INTO tenant_customs_country (tenant_id, country, enabled_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [c, actor]);
  if (!(await latestProfile(tx, c))) await tx.query(`INSERT INTO country_profile_version (tenant_id, country, version, fields, note, created_by) VALUES (app_current_tenant(), $1, 1, $2, 'Starting profile', $3)`, [c, JSON.stringify(PROFILE_TEMPLATES[c] ?? {}), actor]);
  await audit(tx, { actor, action: 'customs.country_enabled', entity: 'tenant', entityId: null, data: { country: c } });
}

/** Turning a country off stops its profile loading for new work. Its versions stay, and declarations prepared under them keep them. */
export async function disableCountry(tx: Tx, actor: string, country: string): Promise<void> {
  const c = clean(country);
  await tx.query(`DELETE FROM tenant_customs_country WHERE country = $1`, [c]);
  await audit(tx, { actor, action: 'customs.country_disabled', entity: 'tenant', entityId: null, data: { country: c } });
}

/** An edit is a new version: the change applies to new declarations, and a declaration already prepared keeps the version it was prepared under. */
export async function saveProfile(tx: Tx, actor: string, country: string, fields: ProfileFields, note: string | null): Promise<ProfileVersion> {
  const c = clean(country);
  if (!(await enabledCountries(tx)).includes(c)) throw new WorkflowError('conflict', 'Turn this country on before editing its rules.');
  for (const [k, f] of Object.entries(fields)) {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(k)) throw new WorkflowError('invalid', `"${k}" is not a valid field name.`);
    if (!f || typeof f.source !== 'string' || !f.source.trim()) throw new WorkflowError('invalid', `Say where "${k}" comes from (its source).`);
  }
  const next = ((await latestProfile(tx, c))?.version ?? 0) + 1;
  const r = (await tx.query(`INSERT INTO country_profile_version (tenant_id, country, version, fields, note, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id, country, version, fields, note, created_by, created_at`, [c, next, JSON.stringify(fields), note, actor])).rows[0];
  await audit(tx, { actor, action: 'customs.profile_saved', entity: 'country_profile_version', entityId: r.id, data: { country: c, version: next } });
  return { ...r, country: c };
}

/** The country this job is cleared in: an override a person set (with a reason), else the UN/LOCODE prefix of the customs port (import: where it arrives; export: where it leaves). */
export async function clearanceCountry(tx: Tx, jobId: string): Promise<{ country: string | null; source: 'port' | 'override' | null; port: string | null; reason: string | null }> {
  const j = (await tx.query(`SELECT direction, origin_port, destination_port, clearance_country, clearance_country_source, clearance_country_reason FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!j) throw new WorkflowError('not_found', 'Job not found.');
  if (j.clearance_country && j.clearance_country_source === 'override') return { country: String(j.clearance_country).trim(), source: 'override', port: null, reason: j.clearance_country_reason };
  const raw = (j.direction === 'export' ? j.origin_port : j.destination_port) as string | null;
  if (!raw) return { country: null, source: null, port: null, reason: null };
  let code = countryOfPort(raw) ? raw.trim().toUpperCase().replace(/\s+/g, '') : null;
  if (!code) { const r = (await loadPortResolver(tx)).resolve(raw); code = r.status === 'known' ? r.code : null; }
  const country = countryOfPort(code);
  return { country, source: country ? 'port' : null, port: code, reason: null };
}

/** The rules that apply to a job: its country's latest profile if that country is enabled, else "No rules configured for <country>". Nothing from another country is used. */
export async function rulesForJob(tx: Tx, jobId: string): Promise<CountryRules> {
  const cc = await clearanceCountry(tx, jobId);
  if (!cc.country) return { status: 'no_rules', country: null, message: noRulesMessage(null), source: null };
  const profile = (await enabledCountries(tx)).includes(cc.country) ? await latestProfile(tx, cc.country) : null;
  return profile ? { status: 'ok', country: cc.country, profile, source: cc.source! } : { status: 'no_rules', country: cc.country, message: noRulesMessage(cc.country), source: cc.source };
}

/** A person with customs rights sets the country by hand (a land border, a port the code does not show), with the reason. Recorded on the job and in the audit log. */
export async function overrideClearanceCountry(tx: Tx, actor: { label: string; role?: string; functions?: readonly string[] }, jobId: string, country: string | null, reason: string): Promise<void> {
  if (!(actor.role === 'owner' || actor.role === 'manager' || actor.functions?.includes('customs'))) throw new WorkflowError('forbidden', 'Only Customs, a Manager or an Owner sets the customs country.');
  const why = reason.trim();
  if (why.length < 3) throw new WorkflowError('invalid', 'Say why the country is set by hand.');
  const before = await clearanceCountry(tx, jobId);
  if (country === null) {
    await tx.query(`UPDATE job SET clearance_country = NULL, clearance_country_source = NULL, clearance_country_reason = NULL WHERE id = $1`, [jobId]);
  } else {
    await tx.query(`UPDATE job SET clearance_country = $2, clearance_country_source = 'override', clearance_country_reason = $3 WHERE id = $1`, [jobId, clean(country), why]);
  }
  const after = await clearanceCountry(tx, jobId);
  await audit(tx, { actor: actor.label, action: 'customs.country_override', entity: 'job', entityId: jobId, data: { from: before.country, to: after.country, reason: why } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: country ? `Customs country set to ${after.country} by hand: ${why}` : `Customs country back to the port’s country: ${why}` });
}

/** What the customs checks need to know about a job: its country, that country's profile when it is enabled, and the customer's standing instruction for insurance. */
export async function customsEvalContext(tx: Tx, jobId: string, now = new Date()): Promise<{ country: string | null; fields: ProfileFields | null; now: Date; instructionInsurancePercent: number | null }> {
  const rules = await rulesForJob(tx, jobId);
  const customer = (await tx.query(`SELECT customer_name FROM job WHERE id = $1`, [jobId])).rows[0]?.customer_name as string | null;
  const ins = instructionInsurance(await latestInstruction(tx, customer));
  return { country: rules.country, fields: rules.status === 'ok' ? rules.profile.fields : null, now, instructionInsurancePercent: ins?.percent ?? null };
}

/** Tasks the checks ask for (the pre-filing deadline) go to the job's owner and every active Owner and Manager, once while still open. */
export async function raiseCustomsTasks(tx: Tx, jobId: string, tasks: Array<{ title: string; detail: string; link: string }>): Promise<number> {
  if (!tasks.length) return 0;
  const job = (await tx.query(`SELECT assignee_user_id, handed_to_user_id FROM job WHERE id = $1`, [jobId])).rows[0];
  const people = await escalationPeople(tx, job);
  let n = 0;
  for (const t of tasks) n += await raiseTask(tx, people, t.title, t.detail, t.link, 'service:customs');
  return n;
}
