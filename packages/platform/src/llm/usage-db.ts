import { withTenant, type Db } from '@marsa/db';
import { noteUsageId } from '@marsa/kernel';
import { fileSink, moduleOfTask, setUsageSink, type UsageEntry } from './usage.ts';

/** Installs the sink: a call made for a company is recorded in llm_usage; one with no company (an eval, a script) goes to MARSA_USAGE_LOG. A record that cannot be written fails the call. */
export function installUsageSink(db: Db): void {
  setUsageSink(async (e: UsageEntry) => {
    if (!e.tenantId) return fileSink(e);
    const row = await withTenant(db, e.tenantId, (tx) => tx.query(`INSERT INTO llm_usage (tenant_id, task, model, input_tokens, output_tokens, cost, currency, status, at, batch, module) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [e.task.slice(0, 120), e.model, e.inputTokens, e.outputTokens, e.cost, e.currency, e.status, e.at, e.batch ?? false, e.module ?? moduleOfTask(e.task)]));
    const id = row.rows[0]?.id;
    if (id !== undefined) noteUsageId(Number(id));
    return fileSink(e);
  });
}
