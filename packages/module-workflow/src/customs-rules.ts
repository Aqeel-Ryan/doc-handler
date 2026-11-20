import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from './jobs.ts';
import { parseCsv } from './sales/text.ts';

/**
 * Customs requirements (which documents and permits a kind of goods needs) come ONLY from what the company uploads. MARSA ships none and invents none.
 * Where no uploaded rule covers the goods, the answer is the plain words NO_RULE, never a guess.
 *
 * CSV columns (English headers): hs (a prefix of 2 to 12 digits; spaces and dots are fine), direction (import, export or any), regime (clearance, bonded, transit,
 * re_export or any), documents (| separated), permits (| separated), note. A row needs an hs and at least one document or permit. The longest matching prefix wins.
 */
export const NO_RULE = 'No rule configured';
export const REGIMES = ['clearance', 'bonded', 'transit', 're_export'] as const;
export type Regime = (typeof REGIMES)[number];

export interface RuleInput { hs: string; direction: 'import' | 'export' | 'any'; regime: Regime | 'any'; documents: string[]; permits: string[]; note: string | null; line: number }
export interface RuleProblem { line: number; message: string }

const H: Record<string, string> = { hs: 'hs', 'hs code': 'hs', 'hs prefix': 'hs', code: 'hs', tariff: 'hs', direction: 'direction', regime: 'regime', procedure: 'regime', documents: 'documents', document: 'documents', 'required documents': 'documents', permits: 'permits', permit: 'permits', licences: 'permits', licenses: 'permits', note: 'note', notes: 'note', remarks: 'note' };
const list = (v: string | undefined) => (v ?? '').split('|').map((x) => x.trim()).filter(Boolean);

export function parseRulesCsv(grid: string[][]): { rules: RuleInput[]; problems: RuleProblem[]; sha256?: never } {
  const rules: RuleInput[] = [], problems: RuleProblem[] = [];
  const head = grid[0];
  if (!head) return { rules, problems: [{ line: 1, message: 'The file is empty.' }] };
  const col: Record<string, number> = {};
  head.forEach((h, i) => { const k = H[h.toLowerCase().replace(/[_-]+/g, ' ').trim()]; if (k && col[k] === undefined) col[k] = i; });
  if (col.hs === undefined) return { rules, problems: [{ line: 1, message: 'No hs column. Use headers: hs, direction, regime, documents, permits, note.' }] };
  grid.slice(1).forEach((row, i) => {
    const line = i + 2;
    if (row.every((c) => !c.trim())) return;
    const cell = (k: string) => (col[k] === undefined ? undefined : row[col[k]!]?.trim());
    const hs = (cell('hs') ?? '').replace(/[\s.-]/g, '');
    if (!/^\d{2,12}$/.test(hs)) return void problems.push({ line, message: `“${cell('hs') ?? ''}” is not an HS prefix (2 to 12 digits).` });
    const direction = (cell('direction') || 'any').toLowerCase();
    if (!['import', 'export', 'any'].includes(direction)) return void problems.push({ line, message: `Direction “${cell('direction')}” is not import, export or any.` });
    const regime = (cell('regime') || 'any').toLowerCase().replace(/[\s-]+/g, '_');
    if (regime !== 'any' && !(REGIMES as readonly string[]).includes(regime)) return void problems.push({ line, message: `Regime “${cell('regime')}” is not one of clearance, bonded, transit, re_export or any.` });
    const documents = list(cell('documents')), permits = list(cell('permits'));
    if (!documents.length && !permits.length) return void problems.push({ line, message: 'No documents or permits on this row.' });
    rules.push({ hs, direction: direction as RuleInput['direction'], regime: regime as RuleInput['regime'], documents, permits, note: cell('note')?.slice(0, 500) || null, line });
  });
  if (!rules.length && !problems.length) problems.push({ line: 1, message: 'There are no rows.' });
  return { rules, problems };
}

export function parseRulesFile(bytes: Uint8Array) {
  return { ...parseRulesCsv(parseCsv(new TextDecoder('utf-8').decode(bytes))), sha256: createHash('sha256').update(bytes).digest('hex') };
}

export async function importRules(db: Db, tenantId: string, a: { name: string; version: string; sourceNote?: string | null; sha256: string; rules: RuleInput[] }, actor: string): Promise<{ id: string; rows: number }> {
  if (a.name.trim().length < 2) throw new WorkflowError('invalid', 'Give this set of rules a name.');
  if (!a.version.trim()) throw new WorkflowError('invalid', 'Give the version or date of the source these rules came from.');
  if (!a.rules.length) throw new WorkflowError('invalid', 'There is nothing to import: no usable rows.');
  return withTenant(db, tenantId, async (tx) => {
    if ((await tx.query(`SELECT 1 FROM customs_rule_set WHERE file_sha256 = $1`, [a.sha256])).rows[0]) throw new WorkflowError('conflict', 'This exact file was already uploaded.');
    await tx.query(`UPDATE customs_rule_set SET active = false WHERE lower(name) = lower($1) AND active`, [a.name.trim()]);
    const id = (await tx.query(`INSERT INTO customs_rule_set (tenant_id, name, version, source_note, file_sha256, rows, uploaded_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`,
      [a.name.trim(), a.version.trim(), a.sourceNote?.slice(0, 300) ?? null, a.sha256, a.rules.length, actor])).rows[0].id as string;
    for (const r of a.rules) await tx.query(`INSERT INTO customs_rule (tenant_id, rule_set_id, hs_prefix, direction, regime, documents, permits, note, source_line) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)`, [id, r.hs, r.direction, r.regime, r.documents, r.permits, r.note, r.line]);
    await audit(tx, { actor, action: 'customs.rules_uploaded', entity: 'customs_rule_set', entityId: id, data: { name: a.name, version: a.version, rows: a.rules.length } });
    return { id, rows: a.rules.length };
  });
}

export async function listRuleSets(tx: Tx) {
  return (await tx.query(`SELECT id, name, version, source_note, rows, active, uploaded_by, uploaded_at FROM customs_rule_set ORDER BY uploaded_at DESC`)).rows;
}

export type RuleAnswer =
  | { status: 'none'; message: typeof NO_RULE; reason: string }
  | { status: 'rules'; hs_prefix: string; documents: string[]; permits: string[]; notes: string[]; sources: Array<{ set: string; version: string; line: number }> };

/** The uploaded rules for these goods: the longest HS prefix that has a row for this direction and regime. Nothing uploaded that covers it: NO_RULE. */
export async function rulesFor(tx: Tx, q: { hs: string | null; direction: string | null; regime: string | null }): Promise<RuleAnswer> {
  if (!q.hs) return { status: 'none', message: NO_RULE, reason: 'No HS code is set yet.' };
  const rows = (await tx.query(
    `SELECT r.hs_prefix, r.documents, r.permits, r.note, r.source_line, s.name AS set_name, s.version
     FROM customs_rule r JOIN customs_rule_set s ON s.id = r.rule_set_id AND s.active
     WHERE $1 LIKE r.hs_prefix || '%' AND (r.direction = 'any' OR r.direction = $2) AND (r.regime = 'any' OR r.regime = $3)
     ORDER BY length(r.hs_prefix) DESC`, [q.hs, q.direction ?? '', q.regime ?? 'clearance'])).rows;
  if (!rows.length) return { status: 'none', message: NO_RULE, reason: 'None of your uploaded rules covers this code, direction and procedure.' };
  const top = rows.filter((r) => r.hs_prefix.length === rows[0].hs_prefix.length);
  const uniq = (xs: string[]) => [...new Set(xs)];
  return { status: 'rules', hs_prefix: rows[0].hs_prefix, documents: uniq(top.flatMap((r) => r.documents)), permits: uniq(top.flatMap((r) => r.permits)), notes: uniq(top.map((r) => r.note).filter(Boolean)), sources: top.map((r) => ({ set: r.set_name, version: r.version, line: r.source_line })) };
}

/** Who records which regime, and for bonded cargo where and until when. The date is the one a person was given by the authority or the warehouse: MARSA sets none. */
export async function setRegime(tx: Tx, actor: { label: string }, jobId: string, a: { regime: Regime | null; bondedWarehouse?: string | null; bondedUntil?: string | null }): Promise<void> {
  if (a.regime && !(REGIMES as readonly string[]).includes(a.regime)) throw new WorkflowError('invalid', 'Choose clearance, bonded, transit or re-export.');
  if (a.regime === 'bonded') {
    if (!a.bondedWarehouse?.trim()) throw new WorkflowError('invalid', 'Name the bonded warehouse.');
    if (a.bondedUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(a.bondedUntil) || Number.isNaN(Date.parse(a.bondedUntil)))) throw new WorkflowError('invalid', 'The bonded-until date should look like 2026-12-31.');
  }
  const r = await tx.query(`UPDATE job SET customs_regime = $2, bonded_warehouse = $3, bonded_until = $4, updated_at = now() WHERE id = $1 AND status = 'open' RETURNING id`,
    [jobId, a.regime, a.regime === 'bonded' ? a.bondedWarehouse!.trim().slice(0, 200) : null, a.regime === 'bonded' ? a.bondedUntil || null : null]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found, or the job is closed.');
  await audit(tx, { actor: actor.label, action: 'customs.regime_set', entity: 'job', entityId: jobId, data: { regime: a.regime, warehouse: a.bondedWarehouse ?? null, until: a.bondedUntil ?? null } });
}
