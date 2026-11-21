import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, withoutTenant, type Db } from '@marsa/db';
import { recordCostAlerts, type CostAlertDelivery } from '@marsa/access';
import { operatorAlertDeliverer } from '../../worker/src/cost-alert.ts';
import { newTenant, setupDb } from './helpers.ts';

/** The ceiling alert reaches the operator through the notice email and Telegram, once a day per company, and a failed attempt is repeated until one channel accepts it. */
let db: Db, T: string;
// A day of its own on every run, so companies left by an earlier run on a shared test database are outside the window.
const BASE = Date.UTC(2030, 0, 1, 12) + Math.floor(Math.random() * 3000) * 2 * 86_400_000;
const NOW = new Date(BASE);
const at = new Date(NOW.getTime() - 3_600_000);
const rows = (action: string) => withoutTenant(db, async (tx) => (await tx.query(`SELECT data FROM platform_audit WHERE action = $1 AND tenant_id = $2 ORDER BY id`, [action, T])).rows.map((r) => r.data as Record<string, unknown>));

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'CostAlertCo');
  await withTenant(db, T, async (tx) => {
    await tx.query(`INSERT INTO llm_usage (tenant_id, task, model, input_tokens, output_tokens, cost, currency, status, at, batch) VALUES (app_current_tenant(), 'x', 'claude-sonnet-5-5', 1, 1, 1.0, 'USD', 200, $1, false)`, [at]);
    for (let k = 0; k < 4; k++) await tx.query(`INSERT INTO usage_request (tenant_id, dedupe_key, kind, counted, reason, at) VALUES (app_current_tenant(), $1, 'email', true, 'test', $2)`, [`ca${k}`, at]);
  });
});
afterAll(async () => { await db.end(); });

describe('cost alert delivery', () => {
  it('a failed attempt is recorded and tried again next pass; once a channel accepts, it stops', async () => {
    let calls = 0;
    const flaky = async (): Promise<CostAlertDelivery[]> => (++calls === 1 ? [{ channel: 'email', status: 'failed', detail: 'smtp down' }] : [{ channel: 'email', status: 'sent' }]);
    const first = await recordCostAlerts(db, NOW, { windowDays: 1, ceiling: 0.1, deliver: flaky });
    expect(first.some((l) => l.includes('reached no one') && l.includes('smtp down'))).toBe(true);
    const second = await recordCostAlerts(db, NOW, { windowDays: 1, ceiling: 0.1, deliver: flaky });
    expect(second).toEqual([]);
    await recordCostAlerts(db, NOW, { windowDays: 1, ceiling: 0.1, deliver: flaky });
    expect(calls).toBe(2);
    expect((await rows('llm_cost.over_ceiling'))).toHaveLength(1);
    expect((await rows('llm_cost.alert_delivery')).map((d) => d.delivered)).toEqual([false, true]);
  });
  it('through the real deliverer: the operator email and the operator Telegram chat get the company and the numbers, nothing else', async () => {
    const mail: Array<{ to: string; subject: string; text: string }> = [], tg: Array<{ to: string; text: string; audience: string }> = [];
    const io = {
      mailer: { id: 'fake', send: async (m: { to: string; subject: string; text: string }) => { mail.push(m); } },
      telegram: { kind: 'telegram', send: async (to: string, out: { text: string }, a: { audience: string }) => { tg.push({ to, text: out.text, audience: a.audience }); return { ok: true as const, providerMessageId: '1' }; } },
    };
    const NOW2 = new Date(BASE + 86_400_000);
    const at2 = new Date(NOW2.getTime() - 3_600_000);
    await withTenant(db, T, async (tx) => {
      await tx.query(`INSERT INTO llm_usage (tenant_id, task, model, input_tokens, output_tokens, cost, currency, status, at, batch) VALUES (app_current_tenant(), 'x', 'claude-sonnet-5-5', 1, 1, 1.0, 'USD', 200, $1, false)`, [at2]);
      for (let k = 0; k < 4; k++) await tx.query(`INSERT INTO usage_request (tenant_id, dedupe_key, kind, counted, reason, at) VALUES (app_current_tenant(), $1, 'email', true, 'test', $2)`, [`cb${k}`, at2]);
    });
    await recordCostAlerts(db, NOW2, { windowDays: 1, ceiling: 0.1, deliver: operatorAlertDeliverer(io as never, { OPERATOR_ALERT_EMAIL: 'ops@example.test', OPERATOR_ALERT_TELEGRAM_CHAT: '4242' } as NodeJS.ProcessEnv, () => undefined) });
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: 'ops@example.test', subject: expect.stringMatching(/^MARSA model cost over the ceiling: CostAlertCo/) });
    expect(mail[0]!.text).toMatch(/over the ceiling of 0\.1/);
    expect(tg).toEqual([{ to: '4242', text: expect.stringContaining('CostAlertCo'), audience: 'person' }]);
    expect((await rows('llm_cost.alert_delivery')).at(-1)).toMatchObject({ delivered: true, results: [{ channel: 'email', status: 'sent' }, { channel: 'telegram', status: 'sent' }] });
  });
  it('an unconfigured channel is skipped with its reason, never an error; nothing configured means the alert reached no one and says why', async () => {
    const d = await operatorAlertDeliverer({ mailer: null, telegram: null }, {} as NodeJS.ProcessEnv, () => undefined)({ subject: 's', body: 'b' });
    expect(d.map((x) => x.status)).toEqual(['skipped', 'skipped']);
    expect(d[0]!.detail).toMatch(/OPERATOR_ALERT_EMAIL/);
  });
});
