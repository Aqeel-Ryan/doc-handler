import { withTenant, type Db } from '@marsa/db';
import { audit, DOC_ISSUER, DOC_TYPE_LABEL, findingFingerprint, type DocType } from '@marsa/kernel';
import type { Candidate, Outcome, Snapshot } from './engine.ts';

/**
 * Plausibility: a number that no document disagrees with can still be impossible. Packages per container: 640 pallets cannot fit in two 45' containers.
 * It WARNS (it never blocks: a person may know better, or the pallets may be small) and it runs for every company, whatever the extraction setting.
 * The most pallets a container of each length plausibly holds is company config (company_setting.pallet_limits) with these defaults, set high enough to allow for double-stacking: it is a typo
 * catcher (640 for two containers), not a loading calculation.
 */
export const DEFAULT_PALLET_LIMITS: Record<string, number> = { '20': 22, '40': 50, '45': 56 };
export const PLAUSIBILITY_RULE_VERSION = '1';
const PACKAGE_DOCS: DocType[] = ['booking_confirmation', 'shipping_instruction', 'packing_list', 'draft_bill_of_lading', 'final_bill_of_lading', 'arrival_notice', 'delivery_order', 'sea_waybill'];

/** "40HC", "45G1", "20GP", "2 x 40' HC" -> the length in feet, or null when it does not say. */
export const lengthOf = (type: string | null | undefined): '20' | '40' | '45' | null => {
  const m = /(?:^|[^0-9])(20|40|45)(?=\s*(?:'|ft|feet|foot|[A-Za-z]{1,2}\d?|$))/i.exec(String(type ?? '').replace(/\s+/g, ' ').trim());
  return (m?.[1] as '20' | '40' | '45') ?? null;
};
/** "640 Pallets" / "640 PLTS" -> 640; a count of cartons or drums is not pallets and gives null. */
export const palletsIn = (count: string | null | undefined, type: string | null | undefined): number | null => {
  if (!/pallet|plt|skid|بالت/i.test(`${count ?? ''} ${type ?? ''}`)) return null;
  const n = Number(String(count ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export interface PlausibilityContext {
  /** From the job Sales quoted, when there is one. */
  containerCount: number | null; containerType: string | null;
  /** Company config over the defaults. */
  limits?: Record<string, number> | null;
}

export function evaluatePlausibility(snap: Pick<Snapshot, 'documents' | 'fields'>, ctx: PlausibilityContext): Outcome[] {
  const out: Outcome[] = [];
  const limits = { ...DEFAULT_PALLET_LIMITS, ...(ctx.limits ?? {}) };
  // How many containers, and how long: the most the documents or the job say (never fewer than are numbered), the length from the job or a container's size on a document.
  const numbers = new Set(snap.fields.filter((f) => /^cargo\.containers\[\d+\]\.number$/.test(f.path) && f.raw).map((f) => f.raw!.toUpperCase().replace(/[^A-Z0-9]/g, '')));
  const sizes = snap.fields.filter((f) => /^cargo\.containers\[\d+\]\.size_type$/.test(f.path) && f.raw).map((f) => lengthOf(f.raw)).filter((x): x is '20' | '40' | '45' => !!x);
  const count = Math.max(numbers.size, ctx.containerCount ?? 0);
  const length = lengthOf(ctx.containerType) ?? (sizes.length && sizes.every((x) => x === sizes[0]) ? sizes[0]! : null);
  if (!count || !length || !limits[length]) return out;
  const max = limits[length]! * count;
  for (const doc of snap.documents.filter((d) => PACKAGE_DOCS.includes(d.docType))) {
    const f = (p: string) => snap.fields.find((x) => x.documentId === doc.id && x.path === p);
    const pk = f('cargo.package_count'), ty = f('cargo.package_type');
    const pallets = palletsIn(pk?.raw, ty?.raw ?? pk?.raw);
    if (!pk || pallets == null) continue;
    const subject = `${doc.docType}:pallets_per_container`;
    if (pallets <= max) { out.push({ ruleId: 'P2.pallets_per_container', subjectKey: subject, status: 'satisfied' }); continue; }
    const label = DOC_TYPE_LABEL[doc.docType].toLowerCase();
    const c: Candidate = {
      ruleId: 'P2.pallets_per_container', ruleVersion: PLAUSIBILITY_RULE_VERSION, severity: 'warning', subjectKey: subject,
      fingerprint: findingFingerprint({ ruleId: 'P2.pallets_per_container', fieldPaths: ['cargo.package_count'], values: [pallets, count, length], subject: `${subject}` }),
      fieldPath: 'cargo.package_count', subjectDocumentId: doc.id,
      title: `${pallets} pallets cannot fit in ${count} × ${length}' container${count === 1 ? '' : 's'}`,
      detail: `The ${label} shows ${pallets} pallets. ${count} container${count === 1 ? '' : 's'} of ${length}' hold${count === 1 ? 's' : ''} about ${max} at most (${limits[length]} each). Check the number of pallets, or whether they are not pallets, or how many containers there are.`,
      ownerPartyRole: DOC_ISSUER[doc.docType] ?? 'forwarder', ownerContactRole: 'docs', deadlineAt: null, deadlineBasis: null, costQar: null,
      evidence: pk ? [{ role: 'subject', fieldId: pk.id, documentId: doc.id, docType: doc.docType, path: 'cargo.package_count', raw: pk.raw, confidence: pk.confidence, page: pk.page, bbox: pk.bbox as never }] : [],
      minConfidence: pk?.confidence ?? 0,
    };
    out.push({ ruleId: 'P2.pallets_per_container', subjectKey: subject, status: 'finding', candidate: c });
  }
  return out;
}

export const PALLET_LENGTHS = ['20', '40', '45'] as const;

/** The company's limits over the defaults, and the defaults themselves. */
export async function palletLimits(db: Db, tenantId: string): Promise<{ limits: Record<string, number>; defaults: Record<string, number>; custom: Record<string, number> }> {
  const custom = await withTenant(db, tenantId, async (tx) => ((await tx.query(`SELECT pallet_limits FROM company_setting`)).rows[0]?.pallet_limits ?? {}) as Record<string, number>);
  return { limits: { ...DEFAULT_PALLET_LIMITS, ...custom }, defaults: DEFAULT_PALLET_LIMITS, custom };
}

/** Owner only (the API checks team.manage). A whole number from 1 to 200 for each container length; a length left out uses the default. Every change is audited with what it was and what it is. */
export async function setPalletLimits(db: Db, tenantId: string, next: Record<string, number | null>, actor: string): Promise<Record<string, number>> {
  const clean: Record<string, number> = {};
  for (const [k, v] of Object.entries(next)) {
    if (!(PALLET_LENGTHS as readonly string[]).includes(k)) throw new Error("Limits are for 20', 40' and 45' containers.");
    if (v === null || v === undefined) continue;
    if (!Number.isInteger(v) || v < 1 || v > 200) throw new Error('A limit is a whole number of pallets from 1 to 200.');
    clean[k] = v;
  }
  return withTenant(db, tenantId, async (tx) => {
    const before = ((await tx.query(`SELECT pallet_limits FROM company_setting`)).rows[0]?.pallet_limits ?? {}) as Record<string, number>;
    await tx.query(`INSERT INTO company_setting (tenant_id, pallet_limits, updated_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id) DO UPDATE SET pallet_limits = EXCLUDED.pallet_limits, updated_at = now(), updated_by = EXCLUDED.updated_by`, [JSON.stringify(clean), actor]);
    await audit(tx, { actor, action: 'settings.pallet_limits', entity: 'settings', entityId: 'pallet_limits', data: { from: { ...DEFAULT_PALLET_LIMITS, ...before }, to: { ...DEFAULT_PALLET_LIMITS, ...clean } } });
    return { ...DEFAULT_PALLET_LIMITS, ...clean };
  });
}
