import type { Tx } from '@marsa/db';
import { decideSuggestion, audit } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';
import { getLines } from './declaration-lines.ts';

/**
 * The customer's product library and standing instructions. The library holds the code a declarant confirmed for a product this customer ships; it is only ever filled by that
 * confirmation. Standing instructions are free text plus structured rules, versioned; they are applied to drafts and shown wherever they influenced a value.
 */
export { customerKey, productKey } from '@marsa/kernel';
import { customerKey, productKey } from '@marsa/kernel';

export interface LibraryHit { code12: string; description: string; description_ar: string | null; confirmed_by: string; confirmed_at: string; uses: number }
export async function libraryHit(tx: Tx, customer: string | null, description: string | null): Promise<LibraryHit | null> {
  const ck = customerKey(customer), pk = productKey(description);
  if (!ck || !pk) return null;
  const r = (await tx.query(`SELECT hs_code, description_en, description_ar, confirmed_by, confirmed_at, uses FROM customer_product WHERE customer_key = $1 AND description_key = $2`, [ck, pk])).rows[0];
  return r ? { code12: r.hs_code, description: r.description_en ?? '', description_ar: r.description_ar ?? null, confirmed_by: r.confirmed_by, confirmed_at: new Date(r.confirmed_at).toISOString(), uses: r.uses } : null;
}
export async function listLibrary(tx: Tx, customer: string | null): Promise<Array<LibraryHit & { id: string }>> {
  return (await tx.query(`SELECT id, hs_code, description_en, description_ar, confirmed_by, confirmed_at, uses FROM customer_product WHERE customer_key = $1 ORDER BY confirmed_at DESC LIMIT 200`, [customerKey(customer)])).rows
    .map((r) => ({ id: r.id, code12: r.hs_code, description: r.description_en ?? '', description_ar: r.description_ar ?? null, confirmed_by: r.confirmed_by, confirmed_at: new Date(r.confirmed_at).toISOString(), uses: r.uses }));
}

export interface Confirmation { line_no: number; reason?: string | null }
/**
 * A declarant confirms the code on lines. Where the code differs from what the library or the tariff suggested, the reason is required (an override). Each confirmation updates the
 * customer's product library. The caller has checked that the person is a declarant.
 */
export async function confirmLineCodes(tx: Tx, actor: Actor, jobId: string, items: Confirmation[]): Promise<void> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs' || job.status !== 'open') throw new WorkflowError('invalid', 'Codes are confirmed while the job is in Customs.');
  const lines = await getLines(tx, jobId);
  for (const it of items) {
    const l = lines.find((x) => x.line_no === it.line_no);
    if (!l) throw new WorkflowError('not_found', `There is no line ${it.line_no}.`);
    if (!l.hs_code) throw new WorkflowError('invalid', `Line ${l.line_no} has no tariff code to confirm.`);
    const hit = await libraryHit(tx, job.customer_name, l.description_en);
    const suggested = ((await tx.query(`SELECT code_suggested FROM declaration_line WHERE id = $1`, [l.id])).rows[0]?.code_suggested as string | null) ?? hit?.code12 ?? null;
    const reason = it.reason?.trim() || null;
    if (suggested && suggested !== l.hs_code && !reason) throw new WorkflowError('invalid', `Line ${l.line_no}: the code is not the one suggested (${suggested}). Say why.`);
    await tx.query(`UPDATE declaration_line SET code_confirmed_by = $2, code_confirmed_at = now(), code_override_reason = $3 WHERE id = $1`, [l.id, actor.label, reason]);
    // the AI decision trail: the suggestion for this line is accepted, or overridden with the reason given above
    const pending = (await tx.query(`SELECT output FROM ai_suggestion WHERE kind = 'tariff_code' AND subject_type = 'declaration_line' AND subject_id = $1 AND decision = 'pending' ORDER BY created_at DESC LIMIT 1`, [`${jobId}:${l.line_no}`])).rows[0]?.output as { code12?: string; top?: Array<{ code12: string }> } | undefined;
    const proposed = pending?.code12 ?? pending?.top?.[0]?.code12 ?? null;       // what the trail says was suggested: the customer's history, or the tariff match's first
    const differs = !!proposed && proposed !== l.hs_code;
    await decideSuggestion(tx, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: `${jobId}:${l.line_no}`, decision: suggested && suggested !== l.hs_code ? 'overridden' : differs ? (reason ? 'overridden' : 'edited') : 'accepted', by: actor.label, reason, output: { code12: l.hs_code } });
    const ck = customerKey(job.customer_name), pk = productKey(l.description_en);
    if (ck && pk) {
      await tx.query(
        `INSERT INTO customer_product (tenant_id, customer_key, description_key, description_en, description_ar, hs_code, confirmed_by, last_job_id) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id, customer_key, description_key) DO UPDATE SET hs_code = EXCLUDED.hs_code, description_en = EXCLUDED.description_en, description_ar = COALESCE(EXCLUDED.description_ar, customer_product.description_ar),
           confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now(), last_job_id = EXCLUDED.last_job_id, uses = customer_product.uses + 1`,
        [ck, pk, l.description_en, l.arabic_status === 'confirmed' ? l.description_ar : null, l.hs_code, actor.label, jobId]);
    }
    await audit(tx, { actor: actor.label, action: 'customs.code_confirmed', entity: 'job', entityId: jobId, data: { line: l.line_no, code: l.hs_code, override: !!reason, reason } });
  }
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `Tariff code confirmed on ${items.length} line(s)` });
}

/** Remember what the suggestion was for a line, so a different confirmed code is an override that needs a reason. */
export async function noteSuggested(tx: Tx, jobId: string, lineNo: number, code: string | null): Promise<void> {
  await tx.query(`UPDATE declaration_line SET code_suggested = $3 WHERE job_id = $1 AND line_no = $2`, [jobId, lineNo, code]);
}

// ── standing instructions ──
export type Rule = { kind: 'product_code'; match: string; code: string } | { kind: 'insurance_percent'; value: number } | { kind: 'aeo'; value: boolean; number?: string };
export interface Instruction { version: number; text: string; rules: Rule[]; created_by: string; created_at: string }
export async function latestInstruction(tx: Tx, customer: string | null): Promise<Instruction | null> {
  const r = (await tx.query(`SELECT version, text, rules, created_by, created_at FROM customer_instruction WHERE customer_key = $1 ORDER BY version DESC LIMIT 1`, [customerKey(customer)])).rows[0];
  return r ? { ...r, created_at: new Date(r.created_at).toISOString() } : null;
}
export async function instructionHistory(tx: Tx, customer: string | null): Promise<Instruction[]> {
  return (await tx.query(`SELECT version, text, rules, created_by, created_at FROM customer_instruction WHERE customer_key = $1 ORDER BY version DESC`, [customerKey(customer)])).rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
}
export async function saveInstruction(tx: Tx, actor: Actor, customer: string, text: string, rules: Rule[]): Promise<Instruction> {
  const ck = customerKey(customer);
  if (!ck) throw new WorkflowError('invalid', 'Say which customer these instructions are for.');
  for (const r of rules) {
    if (r.kind === 'product_code' && (!r.match?.trim() || !/^\d{6,}$/.test(r.code))) throw new WorkflowError('invalid', 'A product rule needs the product and its tariff code (digits only; the code is checked against the country of each job it is used on).');
    if (r.kind === 'insurance_percent' && !(r.value >= 0 && r.value <= 100)) throw new WorkflowError('invalid', 'The insurance percentage is between 0 and 100.');
  }
  const next = ((await latestInstruction(tx, customer))?.version ?? 0) + 1;
  await tx.query(`INSERT INTO customer_instruction (tenant_id, customer_key, version, text, rules, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [ck, next, text.slice(0, 5000), JSON.stringify(rules), actor.label]);
  await audit(tx, { actor: actor.label, action: 'customs.instruction_saved', entity: 'customer', entityId: null, data: { customer: ck, version: next } });
  return (await latestInstruction(tx, customer))!;
}
/** The code a standing instruction fixes for goods like this, if any. */
export const instructionCode = (ins: Instruction | null, description: string | null): { code12: string; version: number } | null => {
  const pk = productKey(description);
  const r = ins?.rules.find((x): x is Extract<Rule, { kind: 'product_code' }> => x.kind === 'product_code' && !!pk && pk.includes(productKey(x.match)) && !!productKey(x.match));
  return r ? { code12: r.code, version: ins!.version } : null;
};
export const instructionInsurance = (ins: Instruction | null): { percent: number; version: number } | null => {
  const r = ins?.rules.find((x): x is Extract<Rule, { kind: 'insurance_percent' }> => x.kind === 'insurance_percent');
  return r ? { percent: r.value, version: ins!.version } : null;
};

/** The importer's AEO / preferred-trader number from the customer's standing instructions, with the version it came from. */
export const instructionTrader = (ins: Instruction | null): { number: string; version: number } | null => {
  const r = ins?.rules.find((x): x is Extract<Rule, { kind: 'aeo' }> => x.kind === 'aeo' && x.value && !!x.number?.trim());
  return r ? { number: r.number!.trim(), version: ins!.version } : null;
};
