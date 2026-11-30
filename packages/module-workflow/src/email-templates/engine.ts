import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { composeDraft, DIVIDER, type DraftLanguage, type Msg as DraftMsg } from '../drafts/language.ts';
import { WorkflowError } from '../jobs.ts';
import { EMAIL_KINDS, type EmailMsg } from './kinds.ts';
import { renderMsg, renderText, templateProblems, templateWarnings } from './render.ts';

/**
 * Email templates in three layers, most specific first: the person's own, the company's (an Owner or Manager can LOCK it, and then nobody overrides it: legal wording, a disclaimer), then the system
 * default (data in kinds.ts). Everything here only decides the WORDS of a draft; who it goes to, from which mailbox, in which thread, and the approval it still needs are untouched (the Send route).
 */
export interface Who { label: string; userId: string | null; role: string }
export interface Layer { id: string; scope: 'company' | 'user'; subject: string; body: string; signature: string | null; defaultCc: string[]; locked: boolean; version: number; updatedBy: string; updatedAt: string }
export interface Resolved extends Layer { source: 'user' | 'company' }

const toLayer = (r: Record<string, any>): Layer => ({ id: r.id, scope: r.scope, subject: r.subject, body: r.body, signature: r.signature, defaultCc: r.default_cc ?? [], locked: r.locked, version: r.version, updatedBy: r.updated_by, updatedAt: new Date(r.updated_at).toISOString() });
const isManager = (w: Who) => w.role === 'owner' || w.role === 'manager';
const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

export function assertKind(kind: string, lang: string) {
  if (!EMAIL_KINDS[kind]) throw new WorkflowError('not_found', 'Not found.');
  if (lang !== 'en' && lang !== 'ar') throw new WorkflowError('invalid', 'The language is English or Arabic.');
  if (!EMAIL_KINDS[kind]!.languages.includes(lang)) throw new WorkflowError('invalid', 'This email is only written in English.');
}

export async function emailLayersOf(tx: Tx, kind: string, lang: 'en' | 'ar', userId: string | null): Promise<{ company: Layer | null; user: Layer | null }> {
  const rows = (await tx.query(`SELECT * FROM email_template WHERE kind = $1 AND lang = $2 AND (scope = 'company' OR (scope = 'user' AND user_id = $3))`, [kind, lang, userId])).rows;
  return { company: rows.find((r) => r.scope === 'company') ? toLayer(rows.find((r) => r.scope === 'company')!) : null, user: rows.find((r) => r.scope === 'user') ? toLayer(rows.find((r) => r.scope === 'user')!) : null };
}

/** The template that applies to this person: a locked company template wins over everything, else the person's own, else the company's. Null: the system default applies. */
export async function resolveEmailTemplate(tx: Tx, kind: string, lang: 'en' | 'ar', userId: string | null): Promise<Resolved | null> {
  const { company, user } = await emailLayersOf(tx, kind, lang, userId);
  if (company?.locked) return { ...company, source: 'company' };
  if (user) return { ...user, source: 'user' };
  return company ? { ...company, source: 'company' } : null;
}

export async function userSignature(tx: Tx, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  return ((await tx.query(`SELECT signature FROM user_email_signature WHERE user_id = $1`, [userId])).rows[0]?.signature as string | undefined) ?? null;
}

async function recordVersion(tx: Tx, w: Who, scope: string, userId: string | null, kind: string, lang: string, version: number, action: 'save' | 'reset' | 'lock' | 'unlock', l: { subject?: string; body?: string; signature?: string | null; defaultCc?: string[]; locked?: boolean }) {
  await tx.query(`INSERT INTO email_template_version (tenant_id, kind, lang, scope, user_id, version, action, subject, body, signature, default_cc, locked, changed_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [kind, lang, scope, userId, version, action, l.subject ?? null, l.body ?? null, l.signature ?? null, l.defaultCc ?? [], l.locked ?? false, w.label]);
  await audit(tx, { actor: w.label, action: `email_template.${action === 'save' ? 'saved' : action === 'reset' ? 'reset' : action === 'lock' ? 'locked' : 'unlocked'}`, entity: 'email_template', entityId: null, data: { kind, lang, scope, user_id: userId, version, subject: l.subject ?? null } });
}

/** Default CC addresses are checked when they are saved: well-formed, and a person registered in this company (the job's own contacts are chosen on the draft, never from a template). */
async function checkCc(tx: Tx, cc: string[]) {
  for (const address of cc) {
    if (!EMAIL.test(address)) throw new WorkflowError('invalid', `“${address}” is not an email address.`);
    if (!(await tx.query(`SELECT 1 FROM app_user WHERE lower(email) = lower($1) AND status = 'active'`, [address])).rows[0]) throw new WorkflowError('invalid', `${address} is not a registered person in this company. A default CC is chosen from the company's registered people.`);
  }
}

export interface SaveInput { kind: string; lang: string; scope: 'company' | 'user'; subject: string; body: string; signature?: string | null; defaultCc?: string[] }
export async function saveEmailTemplate(tx: Tx, w: Who, i: SaveInput): Promise<Layer> {
  assertKind(i.kind, i.lang);
  const lang = i.lang as 'en' | 'ar';
  const problems = templateProblems(i.kind, i);
  if (problems.length) throw new WorkflowError('invalid', problems.join(' '));
  if (!i.subject.trim() || !i.body.trim()) throw new WorkflowError('invalid', 'A template needs a subject and a body.');
  const cc = [...new Set((i.defaultCc ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean))];
  await checkCc(tx, cc);
  const userId = i.scope === 'user' ? w.userId : null;
  if (i.scope === 'company' && !isManager(w)) throw new WorkflowError('forbidden', 'Only an Owner or Manager changes the company’s templates.');
  if (i.scope === 'user') {
    if (!userId) throw new WorkflowError('forbidden', 'Only a person has templates of their own.');
    if ((await emailLayersOf(tx, i.kind, lang, userId)).company?.locked) throw new WorkflowError('conflict', 'The company has locked this template, so it cannot be changed for yourself.');
  }
  const cur = (await tx.query(`SELECT id, version, locked FROM email_template WHERE kind = $1 AND lang = $2 AND scope = $3 AND user_id IS NOT DISTINCT FROM $4 FOR UPDATE`, [i.kind, lang, i.scope, userId])).rows[0];
  const version = (cur?.version ?? (await tx.query(`SELECT coalesce(max(version), 0) AS v FROM email_template_version WHERE kind = $1 AND lang = $2 AND scope = $3 AND user_id IS NOT DISTINCT FROM $4`, [i.kind, lang, i.scope, userId])).rows[0].v) + 1;
  const row = cur
    ? (await tx.query(`UPDATE email_template SET subject = $2, body = $3, signature = $4, default_cc = $5, version = $6, updated_by = $7, updated_at = now() WHERE id = $1 RETURNING *`, [cur.id, i.subject, i.body, i.signature?.trim() || null, cc, version, w.label])).rows[0]
    : (await tx.query(`INSERT INTO email_template (tenant_id, kind, lang, scope, user_id, subject, body, signature, default_cc, version, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`, [i.kind, lang, i.scope, userId, i.subject, i.body, i.signature?.trim() || null, cc, version, w.label])).rows[0];
  await recordVersion(tx, w, i.scope, userId, i.kind, lang, version, 'save', { subject: i.subject, body: i.body, signature: i.signature ?? null, defaultCc: cc, locked: row.locked });
  return toLayer(row);
}

export async function setEmailLocked(tx: Tx, w: Who, kind: string, lang: string, locked: boolean): Promise<Layer> {
  assertKind(kind, lang);
  if (!isManager(w)) throw new WorkflowError('forbidden', 'Only an Owner or Manager locks a template.');
  let row = (await tx.query(`SELECT * FROM email_template WHERE kind = $1 AND lang = $2 AND scope = 'company' FOR UPDATE`, [kind, lang])).rows[0];
  if (!row) {
    if (!locked) throw new WorkflowError('not_found', 'The company has no template of its own for this email.');
    const d = EMAIL_KINDS[kind]!.defaults[lang as 'en' | 'ar']!;   // locking the default wording makes it the company's
    row = (await tx.query(`INSERT INTO email_template (tenant_id, kind, lang, scope, subject, body, updated_by) VALUES (app_current_tenant(), $1, $2, 'company', $3, $4, $5) RETURNING *`, [kind, lang, d.subject, d.body, w.label])).rows[0];
  }
  const version = row.version + 1;
  row = (await tx.query(`UPDATE email_template SET locked = $2, version = $3, updated_by = $4, updated_at = now() WHERE id = $1 RETURNING *`, [row.id, locked, version, w.label])).rows[0];
  await recordVersion(tx, w, 'company', null, kind, lang, version, locked ? 'lock' : 'unlock', { subject: row.subject, body: row.body, signature: row.signature, defaultCc: row.default_cc, locked });
  return toLayer(row);
}

/** Back to the layer below: a person's reset puts back the company's (or the default); the company's reset puts back the system default. The history is kept. */
export async function resetEmailTemplate(tx: Tx, w: Who, scope: 'company' | 'user', kind: string, lang: string): Promise<void> {
  assertKind(kind, lang);
  const userId = scope === 'user' ? w.userId : null;
  if (scope === 'company' && !isManager(w)) throw new WorkflowError('forbidden', 'Only an Owner or Manager changes the company’s templates.');
  if (scope === 'user' && !userId) throw new WorkflowError('forbidden', 'Only a person has templates of their own.');
  const cur = (await tx.query(`DELETE FROM email_template WHERE kind = $1 AND lang = $2 AND scope = $3 AND user_id IS NOT DISTINCT FROM $4 RETURNING version`, [kind, lang, scope, userId])).rows[0];
  if (!cur) return;
  await recordVersion(tx, w, scope, userId, kind, lang, cur.version + 1, 'reset', {});
}

/**
 * Whose personal template is being asked for: the person's own, or (an Owner or Manager only, to read, never to change) another person's. Anyone else asking for another person's is refused. A read of someone else's is written to the audit log.
 */
async function ownerOfPersonal(tx: Tx, w: Who, ofUser: string | null | undefined, what: string): Promise<string | null> {
  if (!ofUser || ofUser === w.userId) return w.userId;
  if (!isManager(w)) throw new WorkflowError('forbidden', 'Only an Owner or Manager reads another person’s templates.');
  if (!(await tx.query(`SELECT 1 FROM app_user WHERE id = $1`, [ofUser])).rows[0]) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor: w.label, action: 'email_template.read_other', entity: 'user', entityId: ofUser, data: { what } });
  return ofUser;
}

/** Another person's own template for an email (read only; an Owner or Manager). */
export async function personalTemplateOf(tx: Tx, w: Who, ofUser: string, kind: string, lang: string): Promise<Layer | null> {
  assertKind(kind, lang);
  const userId = await ownerOfPersonal(tx, w, ofUser, `${kind}/${lang}`);
  return (await emailLayersOf(tx, kind, lang as 'en' | 'ar', userId)).user;
}

/** Who has made templates of their own, and for which emails (an Owner or Manager; names and email types only, no wording). */
export async function peopleWithTemplates(tx: Tx, w: Who): Promise<Array<{ user_id: string; name: string; kind: string; lang: string; version: number; updated_at: string }>> {
  if (!isManager(w)) throw new WorkflowError('forbidden', 'Only an Owner or Manager sees which people have templates of their own.');
  return (await tx.query(`SELECT t.user_id, u.display_name AS name, t.kind, t.lang, t.version, t.updated_at FROM email_template t JOIN app_user u ON u.id = t.user_id WHERE t.scope = 'user' ORDER BY u.display_name, t.kind, t.lang`)).rows
    .map((r) => ({ user_id: r.user_id, name: r.name, kind: r.kind, lang: r.lang, version: r.version, updated_at: new Date(r.updated_at).toISOString() }));
}

export async function emailTemplateHistory(tx: Tx, w: Who, scope: 'company' | 'user', kind: string, lang: string, ofUser?: string | null) {
  assertKind(kind, lang);
  if (scope === 'company' && !isManager(w)) throw new WorkflowError('forbidden', 'Only an Owner or Manager sees the company’s template history.');
  const userId = scope === 'user' ? await ownerOfPersonal(tx, w, ofUser, `${kind}/${lang}/history`) : null;
  return (await tx.query(`SELECT version, action, subject, body, signature, default_cc, locked, changed_by, changed_at FROM email_template_version WHERE kind = $1 AND lang = $2 AND scope = $3 AND user_id IS NOT DISTINCT FROM $4 ORDER BY version DESC, id DESC LIMIT 100`, [kind, lang, scope, userId])).rows;
}

export async function saveEmailSignature(tx: Tx, w: Who, signature: string): Promise<void> {
  if (!w.userId) throw new WorkflowError('forbidden', 'Only a person has a signature.');
  const s = signature.trim();
  if (!s) await tx.query(`DELETE FROM user_email_signature WHERE user_id = $1`, [w.userId]);
  else await tx.query(`INSERT INTO user_email_signature (tenant_id, user_id, signature) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id, user_id) DO UPDATE SET signature = EXCLUDED.signature, updated_at = now()`, [w.userId, s]);
  await audit(tx, { actor: w.label, action: 'email_template.signature', entity: 'user', entityId: w.userId, data: { length: s.length } });
}

// ── drafting ──
/** `signature` says whose signature the draft carries: the sender's own, the company's locked one, the template's own block, or none (then the sender's is added when they send; see sendSignature). */
export interface Used { lang: 'en' | 'ar'; source: 'user' | 'company' | 'code'; templateId: string | null; version: number | null; signature?: 'user' | 'company' | 'template' | 'none'; /** what a saved template uses that this email no longer has (templateWarnings): shown on the draft */ warnings?: string[] }
export interface Composed extends DraftMsg { used: Used[]; empty: string[]; defaultCc: string[] }

/**
 * The words of a draft: for each language needed, the template that applies to the person (their own, else the company's, a locked company one first); with none, the code's own wording (the system default).
 * A thread keeps its subject (`Re: ...`). The signature is the company's when the company template is locked, else the person's own, else the template's. A required field a template uses that has no value is
 * listed in `empty`: the draft is then made but cannot be sent until it is filled (the caller records it, the Send route refuses).
 */
export async function composeFromTemplates(tx: Tx, o: {
  kind: string; lang: DraftLanguage; userId: string | null; vars: (l: 'en' | 'ar') => Record<string, string | null | undefined>; threadSubject?: string | null;
  fallback: { en?: () => EmailMsg; ar?: () => EmailMsg };
  /** a person choosing one layer for this draft ('default' is the code's own wording) */
  only?: 'user' | 'company' | 'default';
}): Promise<Composed> {
  const used: Used[] = []; const empty = new Set<string>(); let defaultCc: string[] = [];
  const mine = await userSignature(tx, o.userId);
  const make = async (l: 'en' | 'ar'): Promise<(() => EmailMsg) | undefined> => {
    let t = await resolveEmailTemplate(tx, o.kind, l, o.userId);
    if (o.only) {
      const { company, user } = await emailLayersOf(tx, o.kind, l, o.userId);
      // a locked company template cannot be stepped round by choosing another layer for one draft
      if (company?.locked && o.only !== 'company') throw new WorkflowError('conflict', 'The company has locked the wording of this email: only the company’s template can be used.');
      const pick = o.only === 'default' ? null : o.only === 'company' ? company : user;
      if (o.only !== 'default' && !pick) throw new WorkflowError('not_found', o.only === 'company' ? 'The company has no template of its own for this email.' : 'You have no template of your own for this email.');
      t = pick ? { ...pick, source: o.only as 'user' | 'company' } : null;
    }
    if (!t) { used.push({ lang: l, source: 'code', templateId: null, version: null }); return o.fallback[l]; }
    const r = renderMsg(o.kind, t, o.vars(l));
    r.empty.forEach((e) => empty.add(e));
    const locked = t.source === 'company' && t.locked;
    const sig = locked ? t.signature : (mine ?? t.signature);
    const whose = !sig ? 'none' : locked ? 'company' : mine ? 'user' : 'template';
    const body = sig ? `${r.body.replace(/\s+$/, '')}\n\n${renderText(o.kind, sig, o.vars(l)).text}` : r.body;
    if (!defaultCc.length) defaultCc = t.defaultCc;
    const warnings = templateWarnings(o.kind, t);
    used.push({ lang: l, source: t.source, templateId: t.id, version: t.version, signature: whose, ...(warnings.length ? { warnings } : {}) });
    return () => ({ subject: r.subject, body });
  };
  const need = o.lang === 'both' ? (['en', 'ar'] as const) : ([o.lang] as const);
  const made: { en?: () => EmailMsg; ar?: () => EmailMsg } = {};
  for (const l of need) made[l] = await make(l);
  const msg = composeDraft(o.kind, o.lang, made);
  return { subject: o.threadSubject ? `Re: ${o.threadSubject}` : msg.subject, body: msg.body, used, empty: [...empty], defaultCc };
}
export { DIVIDER };
