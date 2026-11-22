import { withoutTenant, type Db } from '@marsa/db';
import { verifyAllChains, type AnchorStore, type ChainReport } from '@marsa/kernel';
import type { CostAlertDelivery } from './llm-cost.ts';

/**
 * The scheduled check of the audit log's hash chain (D-58). Once a day (UTC) every company's chain is verified from its last checkpoint;
 * on Sundays the whole chain is walked. A clean company gets a new checkpoint. The run leaves one operator-audit row with every company's
 * head hash (a second record, outside the company's own data, of how far the chain had got). A company with a break gets an
 * `audit_chain.break` row (what broke, by link number and kind, never the content of an entry) and the operator is alerted through the same
 * channels as the model cost alert (OPERATOR_ALERT_EMAIL, OPERATOR_ALERT_TELEGRAM_CHAT); delivery is tried again on each later pass until one
 * channel has accepted it, and the break is reported again every day until it is dealt with. The app never "repairs" a chain.
 */
export interface AuditVerifyOptions {
  deliver?: (m: { subject: string; body: string }) => Promise<CostAlertDelivery[]>;
  full?: boolean;
  /** Tests only: replaces the verifier, so the scheduling and the alert can be tried without breaking a real chain. */
  verify?: typeof verifyAllChains;
  /** The anchors to compare each chain with (D-61); null or absent: the chain is checked on its own. */
  anchorStore?: AnchorStore | null;
}

export const auditBreakText = (company: string, rep: ChainReport): { subject: string; body: string } => ({
  subject: `MARSA audit log break: ${company}`,
  body: `The audit log of ${company} no longer checks out: ${rep.breaks.length} problem(s). First: ${rep.breaks.slice(0, 3).map((b) => `${b.kind} at link ${b.seq ?? 'n/a'}`).join('; ')}. Chain head ${rep.headSeq}${rep.headHash ? ` (${rep.headHash.slice(0, 16)}...)` : ''}. Treat it as a possible tampering: see "The audit log fails verification" in the runbooks. Nothing has been changed.`,
});

export async function runAuditVerification(db: Db, now: Date, opts: AuditVerifyOptions = {}): Promise<string[]> {
  const day = now.toISOString().slice(0, 10);
  const lines: string[] = [];
  const ranToday = await withoutTenant(db, async (tx) => !!(await tx.query(`SELECT 1 FROM platform_audit WHERE action = 'audit_chain.run' AND data->>'day' = $1 LIMIT 1`, [day])).rows[0]);
  if (!ranToday) {
    const full = opts.full ?? now.getUTCDay() === 0;
    const reps = await (opts.verify ?? verifyAllChains)(db, { fromCheckpoint: !full, recordCheckpoint: true, anchorStore: opts.anchorStore });
    const names = await withoutTenant(db, async (tx) => new Map((await tx.query(`SELECT tenant_id, name FROM tenant_directory`)).rows.map((r) => [r.tenant_id as string, (r.name as string | null) ?? r.tenant_id as string])));
    await withoutTenant(db, async (tx) => {
      for (const r of reps.filter((x) => !x.ok)) {
        await tx.query(`INSERT INTO platform_audit (actor, action, tenant_id, data) VALUES ('system:audit-chain', 'audit_chain.break', $1, $2)`,
          [r.tenantId, JSON.stringify({ day, headSeq: r.headSeq, headHash: r.headHash, breaks: r.breaks.slice(0, 20).map((b) => ({ kind: b.kind, seq: b.seq, entryId: b.entryId })), total: r.breaks.length })]);
        lines.push(`${names.get(r.tenantId)}: the audit log fails verification (${r.breaks.length}: ${r.breaks.slice(0, 3).map((b) => `${b.kind}@${b.seq ?? '-'}`).join(', ')})`);
      }
      await tx.query(`INSERT INTO platform_audit (actor, action, data) VALUES ('system:audit-chain', 'audit_chain.run', $1)`,
        [JSON.stringify({ day, full, companies: reps.length, links: reps.reduce((n, r) => n + r.links, 0), breaks: reps.filter((r) => !r.ok).length, heads: Object.fromEntries(reps.filter((r) => r.headHash).map((r) => [r.tenantId, { seq: r.headSeq, hash: r.headHash }])) })]);
    });
  }
  if (!opts.deliver) return lines;
  // Alerts owed: a break today with no delivery that a channel accepted.
  const owed = await withoutTenant(db, async (tx) => (await tx.query(
    `SELECT b.tenant_id, b.data, (SELECT name FROM tenant_directory d WHERE d.tenant_id = b.tenant_id) AS name FROM platform_audit b
      WHERE b.action = 'audit_chain.break' AND b.data->>'day' = $1
        AND NOT EXISTS (SELECT 1 FROM platform_audit d WHERE d.action = 'audit_chain.alert_delivery' AND d.tenant_id = b.tenant_id AND d.data->>'day' = $1 AND d.data->>'delivered' = 'true')`, [day])).rows);
  for (const o of owed) {
    let results: CostAlertDelivery[];
    const rep = { tenantId: o.tenant_id, links: 0, checkedFromSeq: 0, headSeq: o.data.headSeq, headHash: o.data.headHash, breaks: (o.data.breaks as ChainReport['breaks']), ok: false } as ChainReport;
    try { results = await opts.deliver(auditBreakText(o.name ?? o.tenant_id, rep)); }
    catch (e) { results = [{ channel: 'all', status: 'failed', detail: (e as Error).message }]; }
    const delivered = results.some((r) => r.status === 'sent');
    await withoutTenant(db, (tx) => tx.query(`INSERT INTO platform_audit (actor, action, tenant_id, data) VALUES ('system:audit-chain', 'audit_chain.alert_delivery', $1, $2)`, [o.tenant_id, JSON.stringify({ day, delivered, results })]));
    if (!delivered) lines.push(`${o.name ?? o.tenant_id}: the audit break alert reached no one (${results.map((r) => `${r.channel} ${r.status}${r.detail ? `: ${r.detail}` : ''}`).join('; ') || 'no channel is set up'})`);
  }
  return lines;
}
