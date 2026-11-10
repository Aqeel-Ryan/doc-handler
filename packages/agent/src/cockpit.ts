/**
 * Cases and decision cards in Postgres: raise, list, choose. Every read and write runs under the tenant's RLS
 * scope (and, from the API, the viewer's shipment visibility). Every change writes an audit entry.
 *
 * Nothing here sends. A chosen send is recorded only; the send itself runs in the API, in the request of the
 * person who chose it, from the signed-in confirm page (D-35), and is wired in Slice 2.
 */
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { queries } from '@marsa/module-consistency';
import { cardsForShipment, type ContactRow, type FindingRow } from './build.ts';
import { validateCard, type CardEvidence, type CardOption } from './cards.ts';

export class AgentError extends Error {
  constructor(readonly code: 'not_found' | 'off' | 'closed' | 'expired' | 'refused' | 'stale', message: string) { super(message); }
}

export type Channel = 'cockpit' | 'whatsapp_sim' | 'whatsapp' | 'web';

export interface Card {
  id: string;
  shipment_id: string;
  shipment_reference: string;
  subject_key: string;
  question: string;
  options: CardOption[];
  recommended: string;
  evidence: CardEvidence;
  content_hash: string | null;
  status: 'open' | 'chosen' | 'expired' | 'withdrawn';
  chosen_option: string | null;
  chosen_via: Channel | null;
  chosen_at: Date | null;
  expires_at: Date;
  created_at: Date;
  rank: number;
}

// ---- the company switch (OFF by default) ----

export async function agentPrototypeOn(tx: Tx): Promise<boolean> {
  return !!(await tx.query(`SELECT agent_prototype FROM company_setting`)).rows[0]?.agent_prototype;
}

export async function agentPrototypeEnabled(db: Db, tenantId: string): Promise<boolean> {
  return withTenant(db, tenantId, agentPrototypeOn);
}

export async function setAgentPrototype(db: Db, tenantId: string, on: boolean, actor: string): Promise<{ enabled: boolean }> {
  return withTenant(db, tenantId, async (tx) => {
    const before = await agentPrototypeOn(tx);
    await tx.query(
      `INSERT INTO company_setting (tenant_id, agent_prototype, updated_by) VALUES (app_current_tenant(), $1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET agent_prototype = EXCLUDED.agent_prototype, updated_at = now(), updated_by = EXCLUDED.updated_by`, [on, actor]);
    if (before !== on) {
      await audit(tx, { actor, action: on ? 'settings.agent_prototype_on' : 'settings.agent_prototype_off', entity: 'settings', entityId: 'agent_prototype', data: { from: before, to: on } });
    }
    return { enabled: on };
  });
}

// ---- cases ----

/** The shipment's case, created on first use. Owner: the shipment's creator (D-38). Never for a retrospective shipment (SPEC §9). */
export async function ensureCase(tx: Tx, shipmentId: string, actor: string): Promise<{ id: string; owner_user_id: string | null }> {
  const ship = (await tx.query(`SELECT id, is_retrospective, archived_at FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
  if (!ship) throw new AgentError('not_found', 'shipment not found');
  if (ship.is_retrospective) throw new AgentError('refused', 'a retrospective shipment never gets a case');
  const existing = (await tx.query(`SELECT id, owner_user_id FROM agent_case WHERE shipment_id = $1`, [shipmentId])).rows[0];
  if (existing) return existing;
  const owner = (await tx.query(
    `SELECT user_id FROM shipment_participant WHERE shipment_id = $1 AND source = 'creator' ORDER BY added_at LIMIT 1`, [shipmentId])).rows[0]?.user_id ?? null;
  const r = (await tx.query(
    `INSERT INTO agent_case (tenant_id, shipment_id, owner_user_id) VALUES (app_current_tenant(), $1, $2)
     ON CONFLICT (tenant_id, shipment_id) DO NOTHING RETURNING id, owner_user_id`, [shipmentId, owner])).rows[0]
    ?? (await tx.query(`SELECT id, owner_user_id FROM agent_case WHERE shipment_id = $1`, [shipmentId])).rows[0];
  await audit(tx, { actor, action: 'agent.case_opened', entity: 'shipment', entityId: shipmentId, data: { case_id: r.id, owner_user_id: owner } });
  return r;
}

// ---- raising cards ----

async function openFindings(tx: Tx, shipmentId: string): Promise<FindingRow[]> {
  return (await tx.query(
    `SELECT f.id, f.title, f.detail, f.field_path, f.owner_party_role, f.subject_document_id, d.doc_type AS subject_doc_type,
            f.severity, f.deadline_at, f.cost_qar::float AS cost_qar, f.evidence
     FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id
     WHERE f.shipment_id = $1 AND f.state = 'open' AND f.mode = 'live' ORDER BY f.opened_at, f.id`, [shipmentId])).rows;
}

/**
 * Brings a shipment's cards in line with its open findings, idempotently:
 *   - a card that would be the same as the open one (same findings, same draft hash) is left alone;
 *   - a changed one withdraws the open card and raises a new one (a send stays bound to the draft it showed);
 *   - an open card whose problems are all gone is withdrawn.
 * Returns what changed. Running it again with nothing new changes nothing.
 */
export async function raiseCards(db: Db, tenantId: string, shipmentId: string, actor: string, now: Date) {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw new AgentError('off', 'the agent prototype is off for this company');
    await tx.query(`SELECT id FROM shipment WHERE id = $1 FOR UPDATE`, [shipmentId]);
    const c = await ensureCase(tx, shipmentId, actor);
    const ship = (await tx.query(`SELECT reference FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
    const tenantName: string = (await tx.query(`SELECT name FROM tenant LIMIT 1`)).rows[0]?.name ?? '';
    const contacts: ContactRow[] = (await tx.query(`SELECT party_role, name, email FROM shipment_contact WHERE shipment_id = $1`, [shipmentId])).rows;
    const built = cardsForShipment({ shipmentId, reference: ship.reference, tenantName, findings: await openFindings(tx, shipmentId), contacts, now });

    const open = (await tx.query(
      `SELECT id, subject_key, content_hash, evidence FROM agent_decision WHERE case_id = $1 AND status = 'open'`, [c.id])).rows;
    const sameFindings = (a: CardEvidence, b: CardEvidence) =>
      JSON.stringify([...(a.finding_ids ?? [])].sort()) === JSON.stringify([...(b.finding_ids ?? [])].sort());
    const raised: string[] = [];
    const withdrawn: string[] = [];

    const withdraw = async (id: string, reason: string) => {
      await tx.query(`UPDATE agent_decision SET status = 'withdrawn' WHERE id = $1 AND status = 'open'`, [id]);
      await audit(tx, { actor, action: 'agent.decision_withdrawn', entity: 'agent_decision', entityId: id, data: { reason } });
      withdrawn.push(id);
    };

    for (const card of built) {
      const problems = validateCard(card);
      if (problems.length) throw new AgentError('refused', `card ${card.subjectKey} fails its checks: ${problems.join('; ')}`);
      const current = open.find((o) => o.subject_key === card.subjectKey);
      if (current && current.content_hash === card.contentHash && sameFindings(current.evidence, card.evidence)) continue;
      if (current) await withdraw(current.id, 'replaced: the problems or the draft changed');
      const r = (await tx.query(
        `INSERT INTO agent_decision (tenant_id, case_id, shipment_id, subject_key, assignee_user_id, question, options, recommended,
           evidence, content_hash, expires_at, created_by)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [c.id, shipmentId, card.subjectKey, c.owner_user_id, card.question, JSON.stringify(card.options), card.recommended,
          JSON.stringify(card.evidence), card.contentHash, card.expiresAt, actor])).rows[0];
      await audit(tx, { actor, action: 'agent.decision_raised', entity: 'agent_decision', entityId: r.id, data: { shipment_id: shipmentId, subject: card.subjectKey } });
      raised.push(r.id);
    }
    for (const o of open) if (!built.some((b) => b.subjectKey === o.subject_key)) await withdraw(o.id, 'the problems are resolved');
    return { caseId: c.id, raised, withdrawn };
  });
}

// ---- reading ----

const CARD_COLUMNS = `d.id, d.shipment_id, s.reference AS shipment_reference, d.subject_key, d.question, d.options, d.recommended, d.evidence,
  d.content_hash, d.status, d.chosen_option, d.chosen_via, d.chosen_at, d.expires_at, d.created_at`;

/** A card ranks as its most urgent problem, with the Today ranking (deadline × severity × cost). */
async function rankCards(tx: Tx, rows: Omit<Card, 'rank'>[], now: Date): Promise<Card[]> {
  const ids = [...new Set(rows.flatMap((r) => r.evidence.finding_ids ?? []))];
  const fs = ids.length
    ? (await tx.query(`SELECT id, severity, deadline_at, cost_qar::float AS cost_qar FROM finding WHERE id = ANY($1)`, [ids])).rows
    : [];
  const score = new Map(fs.map((f) => [f.id as string, queries.rankScore(f, now).score]));
  return rows
    .map((r) => ({ ...r, rank: Math.max(0, ...(r.evidence.finding_ids ?? []).map((id) => score.get(id) ?? 0)) }))
    .sort((a, b) => b.rank - a.rank || a.created_at.getTime() - b.created_at.getTime());
}

/** The cockpit centre: at most three cards waiting for this person, plus how many more there are. */
export async function waitingCards(db: Db, tenantId: string, userId: string, now: Date, limit = 3) {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw new AgentError('off', 'the agent prototype is off for this company');
    const rows = (await tx.query(
      `SELECT ${CARD_COLUMNS} FROM agent_decision d JOIN shipment s ON s.id = d.shipment_id
       WHERE d.status = 'open' AND d.expires_at > $2 AND d.assignee_user_id = $1 AND s.archived_at IS NULL`, [userId, now])).rows;
    const ranked = await rankCards(tx, rows, now);
    return { cards: ranked.slice(0, limit), more: Math.max(0, ranked.length - limit) };
  });
}

/** The cockpit edges: counts only. */
export async function cockpitCounts(db: Db, tenantId: string, now: Date) {
  return withTenant(db, tenantId, async (tx) => {
    const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
    const r = (await tx.query(
      `SELECT
         (SELECT count(*)::int FROM agent_case c JOIN shipment s ON s.id = c.shipment_id WHERE c.status = 'running' AND s.archived_at IS NULL) AS running,
         (SELECT count(*)::int FROM agent_decision WHERE status = 'chosen' AND chosen_option = 'send'
            AND EXISTS (SELECT 1 FROM finding f WHERE f.id::text IN (SELECT jsonb_array_elements_text(evidence->'finding_ids')) AND f.state = 'open')) AS waiting,
         (SELECT min(chosen_at) FROM agent_decision WHERE status = 'chosen' AND chosen_option = 'send'
            AND EXISTS (SELECT 1 FROM finding f WHERE f.id::text IN (SELECT jsonb_array_elements_text(evidence->'finding_ids')) AND f.state = 'open')) AS oldest_wait,
         (SELECT count(*)::int FROM outbound_message o JOIN agent_case c ON c.shipment_id = o.shipment_id WHERE o.status = 'sent' AND o.sent_at >= $1) AS sent_today,
         (SELECT count(*)::int FROM finding f JOIN agent_case c ON c.shipment_id = f.shipment_id WHERE f.state <> 'open' AND f.closed_at >= $1) AS closed_today`,
      [dayStart])).rows[0];
    return { running: r.running, waiting: r.waiting, oldestWait: r.oldest_wait as Date | null, sentToday: r.sent_today, closedToday: r.closed_today };
  });
}

export async function getCard(db: Db, tenantId: string, id: string, now: Date): Promise<Card> {
  return withTenant(db, tenantId, async (tx) => {
    const row = (await tx.query(`SELECT ${CARD_COLUMNS} FROM agent_decision d JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1`, [id])).rows[0];
    if (!row) throw new AgentError('not_found', 'card not found');
    return (await rankCards(tx, [row], now))[0]!;
  });
}

/** A case's timeline: every card and what happened to it, oldest first. Planner steps join this in Slice 1. */
export async function caseTimeline(db: Db, tenantId: string, shipmentId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const c = (await tx.query(
      `SELECT c.id, c.status, c.pause_reason, c.created_at, s.reference FROM agent_case c JOIN shipment s ON s.id = c.shipment_id WHERE c.shipment_id = $1`,
      [shipmentId])).rows[0];
    if (!c) throw new AgentError('not_found', 'no case for this shipment');
    const entries = (await tx.query(
      `SELECT a.at, a.actor, a.action, a.entity_id, a.data, d.question, d.options, d.chosen_option
       FROM audit_entry a LEFT JOIN agent_decision d ON a.entity = 'agent_decision' AND d.id::text = a.entity_id
       WHERE a.action LIKE 'agent.%' AND (a.entity_id = $1::text OR d.shipment_id = $1::uuid)
       ORDER BY a.at, a.id`, [shipmentId])).rows;
    return { case: c, entries };
  });
}

// ---- choosing ----

/**
 * Records a person's choice. A send option is accepted only from the signed-in confirm page (via 'web'), and only
 * with the content hash the page showed: a chat tap on Send never sends (D-35). Returns what the caller must do next.
 */
export async function chooseOption(db: Db, tenantId: string, input: {
  decisionId: string; optionId: string; userId: string; via: Channel; contentHash?: string | null; now: Date;
}): Promise<{ status: 'chosen'; option: CardOption; next: 'none' | 'open' | 'confirm' | 'send' }> {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw new AgentError('off', 'the agent prototype is off for this company');
    const d = (await tx.query(`SELECT * FROM agent_decision WHERE id = $1 FOR UPDATE`, [input.decisionId])).rows[0];
    if (!d) throw new AgentError('not_found', 'card not found');
    if (d.status !== 'open') throw new AgentError('closed', 'this card is no longer open');
    if (new Date(d.expires_at) <= input.now) throw new AgentError('expired', 'this card has expired');
    const option = (d.options as CardOption[]).find((o) => o.id === input.optionId);
    if (!option) throw new AgentError('not_found', 'no such option on this card');

    if (option.kind === 'send') {
      // From a chat: nothing is recorded; the person is sent to the confirm page.
      if (input.via !== 'web') return { status: 'chosen' as const, option, next: 'confirm' as const };
      if (!d.content_hash || input.contentHash !== d.content_hash) throw new AgentError('stale', 'the draft changed since this card was raised');
    }
    await tx.query(
      `UPDATE agent_decision SET status = 'chosen', chosen_option = $2, chosen_by = $3, chosen_via = $4, chosen_at = $5 WHERE id = $1`,
      [d.id, option.id, input.userId, input.via, input.now]);
    await audit(tx, {
      actor: `user:${input.userId}`, action: 'agent.decision_chosen', entity: 'agent_decision', entityId: d.id,
      data: { option: option.id, kind: option.kind, via: input.via, shipment_id: d.shipment_id, content_hash: option.kind === 'send' ? d.content_hash : undefined },
    });
    return { status: 'chosen' as const, option, next: option.kind === 'open' ? 'open' as const : option.kind === 'send' ? 'send' as const : 'none' as const };
  });
}
