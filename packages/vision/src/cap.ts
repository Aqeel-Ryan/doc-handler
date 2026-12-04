import type { Tx } from '@spot/db';
import { VISION_READ_TASK } from './limits.ts';

/** The extra rows (one per image after the first of a call) that make llm_usage count every image: task 'vision-read:image', no tokens and no cost. */
export const EXTRA_IMAGE_TASK = `${VISION_READ_TASK}:image`;

export interface CapState { limit: number; used: number; remaining: number; since: Date }

/** The company's cap, and what it has used since ITS local midnight (company_setting.timezone), from llm_usage: calls with status ok or failed (a replay is free) plus the extra images of each call. */
export async function imageReadState(tx: Tx, now: Date): Promise<CapState> {
  const r = (await tx.query(
    `WITH s AS (SELECT image_reads_per_day AS lim, timezone AS tz FROM company_setting LIMIT 1),
          m AS (SELECT s.lim, (date_trunc('day', $1::timestamptz AT TIME ZONE s.tz)) AT TIME ZONE s.tz AS since FROM s)
     SELECT m.lim, m.since, (SELECT count(*) FROM llm_usage u WHERE u.task IN ($2, $3) AND u.status IN ('ok', 'failed') AND u.at >= m.since AND u.at <= $1::timestamptz)::int AS used FROM m`,
    [now, VISION_READ_TASK, EXTRA_IMAGE_TASK])).rows[0];
  const limit = r ? Number(r.lim) : 0;
  const used = r ? Number(r.used) : 0;
  return { limit, used, remaining: Math.max(0, limit - used), since: r ? new Date(r.since) : now };
}

/** After a call that carried `images` images: the first is counted by the call's own llm_usage row, the rest are added here so the day's count is per image. */
export async function noteExtraImages(tx: Tx, images: number, model: string, status: 'ok' | 'failed', at: Date): Promise<void> {
  for (let i = 1; i < images; i++) await tx.query(`INSERT INTO llm_usage (tenant_id, task, model, status, at) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [EXTRA_IMAGE_TASK, model, status, at]);
}
