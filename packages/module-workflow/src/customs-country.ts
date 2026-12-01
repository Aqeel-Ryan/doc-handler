import type { Tx } from '@marsa/db';
import { audit, countryOfPort, dbEntitlements, loadPortResolver, noRulesMessage, PROFILE_TEMPLATES, REGIONS, REGION_TEMPLATES, regionOfPort, tariffCodeLengthOf, type ProfileFields } from '@marsa/kernel';
import { addEvent, WorkflowError } from './jobs.ts';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { instructionInsurance, latestInstruction } from './customs-library.ts';

/**
 * Country profiles for Customs: one engine, each country's rules a profile (data). Which profile applies is derived, never guessed: from the job's customs port (its UN/LOCODE
 * prefix). The country must be enabled for the company and have a profile; otherwise the answer is "No rules configured for <country>" and no other country's rules are used.
 */
export interface ProfileVersion { id: string; country: string; region: string; version: number; fields: ProfileFields; note: string | null; created_by: string; created_at: Date; /** with a region: the country's fields overlaid by the region's; `countryVersion` is the version of the country's part */ countryVersion?: number }
export type CountryRules = { status: 'ok'; country: string; profile: ProfileVersion; source: 'port' | 'override'; region?: string | null; regionSource?: 'port' | 'override' | null } | { status: 'no_rules'; country: string | null; message: string; source: 'port' | 'override' | null };

const COUNTRY = /^[A-Z]{2}$/;
const clean = (c: string) => { const x = c.trim().toUpperCase(); if (!COUNTRY.test(x)) throw new WorkflowError('invalid', 'Give the country as its two letters, for example QA.'); return x; };

export async function enabledCountries(tx: Tx): Promise<string[]> {
  return (await tx.query(`SELECT country FROM tenant_customs_country ORDER BY country`)).rows.map((r) => String(r.country).trim());
}

export async function latestProfile(tx: Tx, country: string, region = ''): Promise<ProfileVersion | null> {
  const r = (await tx.query(`SELECT id, country, region, version, fields, note, created_by, created_at FROM country_profile_version WHERE country = $1 AND region = $2 ORDER BY version DESC LIMIT 1`, [country, region])).rows[0];
  return r ? { ...r, country: String(r.country).trim() } : null;
}

export async function profileHistory(tx: Tx, country: string, region = ''): Promise<ProfileVersion[]> {
  return (await tx.query(`SELECT id, country, region, version, fields, note, created_by, created_at FROM country_profile_version WHERE country = $1 AND region = $2 ORDER BY version DESC`, [clean(country), region])).rows.map((r) => ({ ...r, country: String(r.country).trim() }));
}

/** An Owner turns a country on. Its profile starts from MARSA's template for that country, if there is one (every value marked as unconfirmed), else empty. */
export async function enableCountry(tx: Tx, actor: string, country: string): Promise<void> {
  const c = clean(country);
  await tx.query(`INSERT INTO tenant_customs_country (tenant_id, country, enabled_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [c, actor]);
  if (!(await latestProfile(tx, c))) await tx.query(`INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by) VALUES (app_current_tenant(), $1, '', 1, $2, 'Starting profile', $3)`, [c, JSON.stringify(PROFILE_TEMPLATES[c] ?? {}), actor]);
  for (const region of Object.keys(REGIONS[c] ?? {})) {
    if (!(await latestProfile(tx, c, region))) await tx.query(`INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by) VALUES (app_current_tenant(), $1, $2, 1, $3, 'Starting profile', $4)`, [c, region, JSON.stringify(REGION_TEMPLATES[c]?.[region] ?? {}), actor]);
  }
  await audit(tx, { actor, action: 'customs.country_enabled', entity: 'tenant', entityId: null, data: { country: c } });
}

/** Turning a country off stops its profile loading for new work. Its versions stay, and declarations prepared under them keep them. */
export async function disableCountry(tx: Tx, actor: string, country: string): Promise<void> {
  const c = clean(country);
  await tx.query(`DELETE FROM tenant_customs_country WHERE country = $1`, [c]);
  await audit(tx, { actor, action: 'customs.country_disabled', entity: 'tenant', entityId: null, data: { country: c } });
}

/** An edit is a new version: the change applies to new declarations, and a declaration already prepared keeps the version it was prepared under. */
export async function saveProfile(tx: Tx, actor: string, country: string, fields: ProfileFields, note: string | null, region = ''): Promise<ProfileVersion> {
  const c = clean(country);
  if (region && !REGIONS[c]?.[region]) throw new WorkflowError('invalid', 'That region is not one of this country’s.');
  if (!(await enabledCountries(tx)).includes(c)) throw new WorkflowError('conflict', 'Turn this country on before editing its rules.');
  for (const [k, f] of Object.entries(fields)) {
    if (!/^[a-z][a-z0-9_]{1,60}$/.test(k)) throw new WorkflowError('invalid', `"${k}" is not a valid field name.`);
    if (!f || typeof f.source !== 'string' || !f.source.trim()) throw new WorkflowError('invalid', `Say where "${k}" comes from (its source).`);
  }
  const next = ((await latestProfile(tx, c, region))?.version ?? 0) + 1;
  const r = (await tx.query(`INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id, country, region, version, fields, note, created_by, created_at`, [c, region, next, JSON.stringify(fields), note, actor])).rows[0];
  await audit(tx, { actor, action: 'customs.profile_saved', entity: 'country_profile_version', entityId: r.id, data: { country: c, region, version: next } });
  return { ...r, country: c };
}

/** The country this job is cleared in: an override a person set (with a reason), else the UN/LOCODE prefix of the customs port (import: where it arrives; export: where it leaves). */
export async function clearanceCountry(tx: Tx, jobId: string): Promise<{ country: string | null; source: 'port' | 'override' | null; port: string | null; reason: string | null }> {
  const j = (await tx.query(`SELECT direction, origin_port, destination_port, customs_entry_point, clearance_country, clearance_country_source, clearance_country_reason FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!j) throw new WorkflowError('not_found', 'Job not found.');
  if (j.clearance_country && j.clearance_country_source === 'override') return { country: String(j.clearance_country).trim(), source: 'override', port: null, reason: j.clearance_country_reason };
  const raw = (j.direction === 'export' ? j.origin_port : (j.customs_entry_point ?? j.destination_port)) as string | null;
  if (!raw) return { country: null, source: null, port: null, reason: null };
  // A known port first (a five-letter name such as "Hamad" or "Hatta" looks like a UN/LOCODE and used to give a made-up country, "HA"); only text the port table does not know is read as a code itself.
  const r = (await loadPortResolver(tx)).resolve(raw);
  let code: string | null = r.status === 'known' ? r.code : null;
  if (!code && countryOfPort(raw)) code = raw.trim().toUpperCase().replace(/\s+/g, '');
  const country = countryOfPort(code);
  return { country, source: country ? 'port' : null, port: code, reason: null };
}

/** The rules that apply to a job: its country's latest profile if that country is enabled, else "No rules configured for <country>". Nothing from another country is used. */
export async function rulesForJob(tx: Tx, jobId: string): Promise<CountryRules> {
  const cc = await clearanceCountry(tx, jobId);
  if (!cc.country) return { status: 'no_rules', country: null, message: noRulesMessage(null), source: null };
  const country = (await enabledCountries(tx)).includes(cc.country) ? await latestProfile(tx, cc.country) : null;
  if (!country) return { status: 'no_rules', country: cc.country, message: noRulesMessage(cc.country), source: cc.source };
  // a country with regions (the UAE): the region's profile overlays the country's; a region that is not known leaves the country's rules alone
  const rg = REGIONS[cc.country] ? await clearanceRegion(tx, jobId, cc.port) : { region: null as string | null, source: null as 'port' | 'override' | null };
  const reg = rg.region ? await latestProfile(tx, cc.country, rg.region) : null;
  const profile: ProfileVersion = reg ? { ...reg, fields: { ...country.fields, ...reg.fields }, countryVersion: country.version } : country;
  return { status: 'ok', country: cc.country, profile, source: cc.source!, region: rg.region, regionSource: rg.source };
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

/** How many digits a tariff code has in this job's country (its profile); null when there is no profile or it does not say. */
export async function tariffCodeLength(tx: Tx, jobId: string): Promise<number | null> {
  const rules = await rulesForJob(tx, jobId);
  return rules.status === 'ok' ? tariffCodeLengthOf(rules.profile.fields) : null;
}

/** What the customs checks need to know about a job: its country, that country's profile when it is enabled, and the customer's standing instruction for insurance. */
export async function customsEvalContext(tx: Tx, jobId: string, now = new Date()): Promise<{ country: string | null; fields: ProfileFields | null; now: Date; instructionInsurancePercent: number | null; opsDocs: boolean }> {
  const rules = await rulesForJob(tx, jobId);
  const customer = (await tx.query(`SELECT customer_name FROM job WHERE id = $1`, [jobId])).rows[0]?.customer_name as string | null;
  const ins = instructionInsurance(await latestInstruction(tx, customer));
  const st = (await dbEntitlements(tx, () => now).statuses())['ops_docs'];
  return { country: rules.country, fields: rules.status === 'ok' ? rules.profile.fields : null, now, instructionInsurancePercent: ins?.percent ?? null, opsDocs: st === 'active' || st === 'trial' };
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

/** The region (emirate) of a job: set by hand with a reason, else derived from the customs port's UN/LOCODE, like the country. */
export async function clearanceRegion(tx: Tx, jobId: string, port: string | null): Promise<{ region: string | null; source: 'port' | 'override' | null; reason?: string | null }> {
  const j = (await tx.query(`SELECT clearance_region, clearance_region_source, clearance_region_reason FROM job WHERE id = $1`, [jobId])).rows[0];
  if (j?.clearance_region && j.clearance_region_source === 'override') return { region: j.clearance_region, source: 'override', reason: j.clearance_region_reason };
  const r = regionOfPort(port);
  return r ? { region: r.region, source: 'port' } : { region: null, source: null };
}

export async function overrideClearanceRegion(tx: Tx, actor: { label: string; role?: string; functions?: readonly string[] }, jobId: string, region: string | null, reason: string): Promise<void> {
  if (!(actor.role === 'owner' || actor.role === 'manager' || actor.functions?.includes('customs'))) throw new WorkflowError('forbidden', 'Only Customs, a Manager or an Owner sets the customs region.');
  const why = reason.trim();
  if (why.length < 3) throw new WorkflowError('invalid', 'Say why the region is set by hand.');
  const cc = await clearanceCountry(tx, jobId);
  if (region && !REGIONS[cc.country ?? '']?.[region]) throw new WorkflowError('invalid', 'That region is not one of this country’s.');
  const before = await clearanceRegion(tx, jobId, cc.port);
  await tx.query(`UPDATE job SET clearance_region = $2, clearance_region_source = $3, clearance_region_reason = $4 WHERE id = $1`, [jobId, region, region ? 'override' : null, region ? why : null]);
  const after = await clearanceRegion(tx, jobId, cc.port);
  await audit(tx, { actor: actor.label, action: 'customs.region_override', entity: 'job', entityId: jobId, data: { from: before.region, to: after.region, reason: why } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: region ? `Customs region set to ${region} by hand: ${why}` : `Customs region back to the port’s region: ${why}` });
}

/** An audit found failures: a task for the declarant who filed the declaration (a filing by MARSA's own automation has no person: the Owners and Managers get it). */
export async function routeAuditFindings(tx: Tx, o: { jobId: string; reference: string; failures: number; routedTo: string | null }): Promise<void> {
  if (!o.failures) return;
  const uid = o.routedTo?.startsWith('user:') ? o.routedTo.slice(5) : null;
  const people = uid && (await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active'`, [uid])).rows[0] ? [uid] : await escalationPeople(tx, { assignee_user_id: null, handed_to_user_id: null });
  await raiseTask(tx, people, `${o.reference}: the audit found ${o.failures} thing${o.failures === 1 ? '' : 's'} to confirm or override`, 'This declaration was audited after filing. Open the audit, and for each finding confirm it or override it with a reason.', '/customs-audit', 'service:audit');
}
