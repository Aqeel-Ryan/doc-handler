// The conversation: private to its person (every query is user_id = me), purged after the company's retention days (AQEEL.md H).
import type { Db, Tx } from '@spot/db';
import { withoutTenant, withTenant } from '@spot/db';
import { audit } from '@spot/kernel';
import type { KnownId } from '../plan.ts';
import { rfqHref } from './links.ts';

export interface StoredMessage { id: string; role: 'user' | 'aqeel'; text: string; language: 'en' | 'ar'; createdAt: string; tools: string[]; cardIds: string[]; links: Array<{ type: 'rfq'; id: string; reference: string; href: string }>; tainted: boolean }

/** `viewer` places the RFQ links: the RFQ's pane in the inbox for a person who works RFQs, its read-only page otherwise (links.ts). */
export async function conversation(tx: Tx, userId: string, limit = 100, viewer: { role: string; alsoCoordinator?: boolean } | null = null): Promise<StoredMessage[]> {
  const rows = (await tx.query(`SELECT id, role, text, language, created_at, tools, card_ids, refs, tainted FROM aqeel_message WHERE user_id = $1 ORDER BY seq DESC LIMIT $2`, [userId, limit])).rows.reverse();
  return rows.map((r) => ({
    id: r.id, role: r.role, text: r.text, language: r.language, createdAt: new Date(r.created_at).toISOString(), tools: r.tools, cardIds: r.card_ids, tainted: r.tainted,
    links: (r.refs as KnownId[]).filter((k) => k.type === 'rfq' && k.ref).map((k) => ({ type: 'rfq' as const, id: k.id, reference: k.ref!, href: viewer ? rfqHref(viewer, k.id) : `/rfqs/${k.id}` })),
  }));
}

/** "Clear my conversation": the person's own rows, at once. The day's question count stays. */
export async function clearConversation(tx: Tx, userId: string): Promise<{ messages: number }> {
  const messages = (await tx.query(`DELETE FROM aqeel_message WHERE user_id = $1`, [userId])).rowCount ?? 0;
  await tx.query(`DELETE FROM aqeel_card WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM aqeel_polish WHERE user_id = $1`, [userId]);
  await tx.query(`DELETE FROM aqeel_conversation WHERE user_id = $1`, [userId]);
  await audit(tx, { actor: `user:${userId}`, action: 'aqeel.cleared', entity: 'aqeel_conversation', data: { messages } });
  return { messages };
}

export async function purgeAqeelTenant(tx: Tx, now: Date): Promise<{ messages: number; cards: number }> {
  const days = Number((await tx.query(`SELECT aqeel_retention_days AS d FROM company_setting`)).rows[0]?.d ?? 30);
  const gone = `user_id IN (SELECT id FROM app_user WHERE status = 'deactivated')`;
  const messages = (await tx.query(`DELETE FROM aqeel_message WHERE created_at < $1::timestamptz - make_interval(days => $2) OR ${gone}`, [now, days])).rowCount ?? 0;
  const cards = (await tx.query(`DELETE FROM aqeel_card WHERE created_at < $1::timestamptz - interval '30 days' OR ${gone}`, [now])).rowCount ?? 0;
  await tx.query(`DELETE FROM aqeel_polish WHERE created_at < $1::timestamptz - make_interval(days => $2) OR ${gone}`, [now, days]);
  await tx.query(`DELETE FROM aqeel_question_log WHERE asked_at < $1::timestamptz - interval '7 days'`, [now]);
  await tx.query(`DELETE FROM aqeel_conversation c WHERE (${gone} OR c.last_at < $1::timestamptz - interval '1 day') AND NOT EXISTS (SELECT 1 FROM aqeel_message m WHERE m.conversation_id = c.id)`, [now]);
  if (messages || cards) await audit(tx, { actor: 'system:aqeel', action: 'aqeel.purged', entity: 'aqeel_conversation', data: { messages, cards, retention_days: days } });
  return { messages, cards };
}

/** The worker's daily pass; a failure in one company never stops the others. */
export async function purgeAqeel(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const id of tenants) {
    try { n += (await withTenant(db, id, (tx) => purgeAqeelTenant(tx, now))).messages; } catch (e) { console.error(`[worker] aqeel purge for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}

/** For the Owner: how much each person asked and what it cost. Never what they asked. */
export async function usageByUser(tx: Tx, now: Date, days = 30) {
  return (await tx.query(
    `SELECT u.id AS "userId", u.display_name AS name, count(*)::int AS calls, coalesce(sum(l.cost), 0)::float AS "costUsd"
     FROM llm_usage l JOIN app_user u ON u.id = l.user_id AND u.tenant_id = l.tenant_id WHERE l.at > $1::timestamptz - make_interval(days => $2) GROUP BY u.id, u.display_name ORDER BY 4 DESC`, [now, days])).rows;
}
