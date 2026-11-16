/**
 * Cases and decision cards in Postgres: raise, list, choose. Every read and write runs under the tenant's RLS
 * scope (and, from the API, the viewer's shipment visibility). Every change writes an audit entry.
 *
 * Nothing here sends. A Send choice is accepted only from the signed-in confirm page; the send itself runs in the
 * API, in the request of the person who chose it, and is wired in Slice 2 (D-35).
 *
 * A card's life: open → chosen. It leaves the waiting list only when reconciliation closes its problems (the card is
 * withdrawn) or a person marks them not an error. "I'll call them" and a sent chase park the problem as waiting on
 * others; after CALL_BACK_HOURS a call is raised again if the problem is still open. An expired card is raised
 * again, never hidden. All clocks here are code's (SPEC C5).
 */
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { acceptAgreeingHolds, correctionFor, findingFacts, loadRules, queries, RULES_DIR, shipmentRefs, triageHolds } from '@marsa/module-consistency';
import type { Rule } from '@marsa/kernel';
import { CALL_BACK_HOURS, cardsForShipment, readingCards, type ContactRow, type Draft, type FindingRow } from './build.ts';
import { validateCard, type CardEvidence, type CardOption } from './cards.ts';

export class AgentError extends Error {
  constructor(readonly code: 'not_found' | 'off' | 'closed' | 'expired' | 'refused' | 'stale', message: string) { super(message); }
}

/** Where a choice is made. 'cockpit' stays readable on old rows (the page was dropped, D-45); nothing writes it now. */
export type Channel = 'whatsapp_sim' | 'whatsapp' | 'web';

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
  chosen_via: Channel | 'cockpit' | null;
  chosen_at: Date | null;
  expires_at: Date;
  created_at: Date;
  /** The earliest deadline code holds for the card's open problems, or null. */
  deadline_at: Date | null;
  rank: number;
}

const OFF = () => new AgentError('off', 'the agent prototype is off for this company');

let RULES: Rule[] | null = null;
/** The reconciliation rules, loaded once (the same files the engine runs). */
const rules = () => (RULES ??= loadRules(RULES_DIR));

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
  const ship = (await tx.query(`SELECT id, is_retrospective FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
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

// ---- keeping a case's cards in line with its problems ----

async function openFindings(tx: Tx, shipmentId: string): Promise<FindingRow[]> {
  const rows = (await tx.query(
    `SELECT f.id, f.title, f.field_path, f.owner_party_role, f.subject_document_id, d.doc_type AS subject_doc_type,
            f.severity, f.deadline_at, f.cost_qar::float AS cost_qar
     FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id
     WHERE f.shipment_id = $1 AND f.state = 'open' AND f.mode = 'live' ORDER BY f.opened_at, f.id`, [shipmentId])).rows;
  const facts = new Map((await findingFacts(tx, rows.map((r) => r.id))).map((f) => [f.findingId, f.facts]));
  return rows.map((r) => ({ ...r, facts: facts.get(r.id) ?? null }));
}

/** A problem someone is already chasing: the latest decision on the subject is a send, or a call within CALL_BACK_HOURS. */
function parked(latest: { status: string; chosen_option: string | null; chosen_at: Date | null } | undefined, now: Date): boolean {
  if (!latest || latest.status !== 'chosen') return false;
  if (latest.chosen_option === 'send') return true;
  return latest.chosen_option === 'call' && !!latest.chosen_at && new Date(latest.chosen_at).getTime() + CALL_BACK_HOURS * 3600_000 > now.getTime();
}

const sameFindings = (a: CardEvidence, b: CardEvidence) =>
  JSON.stringify([...(a.finding_ids ?? [])].sort()) === JSON.stringify([...(b.finding_ids ?? [])].sort());

/**
 * Brings one case's cards in line with its open problems, idempotently. Runs inside the caller's transaction.
 *   - an expired open card is marked expired, then raised again below (never hidden);
 *   - a subject someone is chasing (parked) gets no card, unless a new problem joined it;
 *   - a card the same as the open one (same problems, same draft hash) is left alone;
 *   - a changed one withdraws the open card and raises a new one (a send stays bound to the draft it showed);
 *   - an open card whose problems are all closed is withdrawn.
 */
async function syncCase(tx: Tx, shipmentId: string, actor: string, now: Date) {
  await tx.query(`SELECT id FROM shipment WHERE id = $1 FOR UPDATE`, [shipmentId]);
  const c = await ensureCase(tx, shipmentId, actor);
  const raised: string[] = [];
  const withdrawn: string[] = [];

  for (const e of (await tx.query(`SELECT id FROM agent_decision WHERE case_id = $1 AND status = 'open' AND expires_at <= $2`, [c.id, now])).rows) {
    await tx.query(`UPDATE agent_decision SET status = 'expired' WHERE id = $1`, [e.id]);
    await audit(tx, { actor, action: 'agent.decision_expired', entity: 'agent_decision', entityId: e.id, data: { raised_again: true } });
  }

  const ship = (await tx.query(`SELECT reference FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
  // Held values (D-43): those that agree with the other documents are accepted for checking; the rest become
  // "check this reading" cards.
  const tenantId = (await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t as string;
  const holds = await triageHolds(tx, rules(), now, tenantId, shipmentId);
  if (holds.agrees.length) await acceptAgreeingHolds(tx, holds, 'system:agent-holds');
  const findings = await openFindings(tx, shipmentId);
  const contacts: ContactRow[] = (await tx.query(`SELECT party_role, name, email FROM shipment_contact WHERE shipment_id = $1`, [shipmentId])).rows;
  const sender = (c.owner_user_id ? (await tx.query(`SELECT display_name FROM app_user WHERE id = $1`, [c.owner_user_id])).rows[0]?.display_name : null)
    ?? (await tx.query(`SELECT name FROM tenant LIMIT 1`)).rows[0]?.name ?? '';
  const refs = await shipmentRefs(tx, shipmentId);
  const drafts = new Map<string, Draft>();
  for (const role of new Set(findings.map((f) => f.owner_party_role))) {
    if (!contacts.some((x) => x.party_role === role)) continue;
    drafts.set(role, await correctionFor(tx, { findings: findings.filter((f) => f.owner_party_role === role), role, reference: ship.reference, senderName: sender, refs, now }));
  }
  const built = [
    ...cardsForShipment({ shipmentId, reference: ship.reference, findings, contacts, drafts, now }),
    ...readingCards({ reference: ship.reference, check: holds.check, now }),
  ];

  const decisions = (await tx.query(
    `SELECT DISTINCT ON (subject_key) id, subject_key, status, chosen_option, chosen_at, content_hash, evidence FROM agent_decision
     WHERE case_id = $1 ORDER BY subject_key, created_at DESC, id DESC`, [c.id])).rows;
  const latest = new Map(decisions.map((d) => [d.subject_key as string, d]));

  const withdraw = async (id: string, reason: string) => {
    await tx.query(`UPDATE agent_decision SET status = 'withdrawn' WHERE id = $1 AND status = 'open'`, [id]);
    await audit(tx, { actor, action: 'agent.decision_withdrawn', entity: 'agent_decision', entityId: id, data: { reason } });
    withdrawn.push(id);
  };

  for (const card of built) {
    const problems = validateCard(card);
    if (problems.length) throw new AgentError('refused', `card ${card.subjectKey} fails its checks: ${problems.join('; ')}`);
    const last = latest.get(card.subjectKey);
    if (last?.status === 'open') {
      if (last.content_hash === card.contentHash && sameFindings(last.evidence, card.evidence)) continue;
      await withdraw(last.id, 'replaced: the problems or the draft changed');
    } else if (parked(last, now) && (card.evidence.finding_ids ?? []).every((id) => (last.evidence.finding_ids ?? []).includes(id))) {
      continue; // waiting on others
    }
    const r = (await tx.query(
      `INSERT INTO agent_decision (tenant_id, case_id, shipment_id, subject_key, assignee_user_id, question, options, recommended,
         evidence, content_hash, expires_at, created_by)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [c.id, shipmentId, card.subjectKey, c.owner_user_id, card.question, JSON.stringify(card.options), card.recommended,
        JSON.stringify(card.evidence), card.contentHash, card.expiresAt, actor])).rows[0];
    await audit(tx, { actor, action: 'agent.decision_raised', entity: 'agent_decision', entityId: r.id, data: { shipment_id: shipmentId, subject: card.subjectKey } });
    raised.push(r.id);
  }
  for (const d of decisions) if (d.status === 'open' && !built.some((b) => b.subjectKey === d.subject_key)) await withdraw(d.id, 'the problems are closed');
  return { caseId: c.id, raised, withdrawn };
}

/** Brings a shipment's cards in line with its open problems. Running it again with nothing new changes nothing. */
export async function raiseCards(db: Db, tenantId: string, shipmentId: string, actor: string, now: Date) {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw OFF();
    return syncCase(tx, shipmentId, actor, now);
  });
}

/** The shipments of running cases this viewer can see. */
async function runningCases(tx: Tx): Promise<string[]> {
  return (await tx.query(
    `SELECT c.shipment_id FROM agent_case c JOIN shipment s ON s.id = c.shipment_id WHERE c.status = 'running' AND s.archived_at IS NULL AND NOT s.is_retrospective`,
  )).rows.map((r) => r.shipment_id);
}

// ---- reading ----

const CARD_COLUMNS = `d.id, d.shipment_id, s.reference AS shipment_reference, d.subject_key, d.question, d.options, d.recommended, d.evidence,
  d.content_hash, d.status, d.chosen_option, d.chosen_via, d.chosen_at, d.expires_at, d.created_at`;

/** A card ranks as its most urgent open problem, with the Today ranking (deadline × severity × cost), and shows the earliest deadline. */
async function rankCards(tx: Tx, rows: Omit<Card, 'rank' | 'deadline_at'>[], now: Date): Promise<Card[]> {
  const ids = [...new Set(rows.flatMap((r) => r.evidence.finding_ids ?? []))];
  const fs = ids.length
    ? (await tx.query(`SELECT id, severity, deadline_at, cost_qar::float AS cost_qar FROM finding WHERE id = ANY($1) AND state = 'open'`, [ids])).rows
    : [];
  const byId = new Map(fs.map((f) => [f.id as string, f]));
  return rows
    .map((r) => {
      const mine = (r.evidence.finding_ids ?? []).map((id) => byId.get(id)).filter(Boolean);
      const deadlines = mine.map((f) => f.deadline_at as Date | null).filter((x): x is Date => !!x).sort((a, b) => a.getTime() - b.getTime());
      return { ...r, deadline_at: deadlines[0] ?? null, rank: Math.max(0, ...mine.map((f) => queries.rankScore(f, now).score)) };
    })
    .sort((a, b) => b.rank - a.rank || a.created_at.getTime() - b.created_at.getTime());
}

/** At most three cards waiting for this person, plus how many more there are. Due cases are brought up to date first. */
export async function waitingCards(db: Db, tenantId: string, userId: string, now: Date, limit = 3) {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw OFF();
    // Prototype: every running case is brought up to date when the waiting cards are read (expiry, call-backs, problems and
    // held values that changed since). Slice 1 replaces this with the agent_event outbox and the agent.timer.
    for (const shipmentId of await runningCases(tx)) await syncCase(tx, shipmentId, 'system:agent-clock', now);
    const rows = (await tx.query(
      `SELECT ${CARD_COLUMNS} FROM agent_decision d JOIN shipment s ON s.id = d.shipment_id
       WHERE d.status = 'open' AND d.assignee_user_id = $1 AND s.archived_at IS NULL`, [userId])).rows;
    const ranked = await rankCards(tx, rows, now);
    return { cards: ranked.slice(0, limit), more: Math.max(0, ranked.length - limit) };
  });
}

/** Counts only: shipments, waiting on others, oldest wait, sent and fixed today. */
export async function decisionCounts(db: Db, tenantId: string, now: Date) {
  return withTenant(db, tenantId, async (tx) => {
    const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
    const r = (await tx.query(
      `WITH latest AS (
         SELECT DISTINCT ON (d.case_id, d.subject_key) d.* FROM agent_decision d ORDER BY d.case_id, d.subject_key, d.created_at DESC, d.id DESC
       ), waiting AS (
         SELECT l.chosen_at FROM latest l
         WHERE l.status = 'chosen' AND (l.chosen_option = 'send' OR (l.chosen_option = 'call' AND l.chosen_at > $2::timestamptz - make_interval(hours => $3)))
           AND EXISTS (SELECT 1 FROM finding f WHERE f.id::text IN (SELECT jsonb_array_elements_text(l.evidence->'finding_ids')) AND f.state = 'open')
       )
       SELECT
         (SELECT count(*)::int FROM agent_case c JOIN shipment s ON s.id = c.shipment_id WHERE c.status = 'running' AND s.archived_at IS NULL) AS shipments,
         (SELECT count(*)::int FROM waiting) AS waiting,
         (SELECT min(chosen_at) FROM waiting) AS oldest_wait,
         (SELECT count(*)::int FROM outbound_message o JOIN agent_case c ON c.shipment_id = o.shipment_id WHERE o.status = 'sent' AND o.sent_at >= $1) AS sent_today,
         (SELECT count(*)::int FROM finding f JOIN agent_case c ON c.shipment_id = f.shipment_id WHERE f.state = 'resolved' AND f.closed_at >= $1) AS fixed_today`,
      [dayStart, now, CALL_BACK_HOURS])).rows[0];
    return { shipments: r.shipments, waiting: r.waiting, oldestWait: r.oldest_wait as Date | null, sentToday: r.sent_today, fixedToday: r.fixed_today };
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

export type Next = 'none' | 'open' | 'confirm' | 'reason';

/**
 * Records a person's choice and says what the caller does next.
 *   open     audited, the card stays; the caller opens the page
 *   send     from a chat: nothing recorded, next 'confirm'. From the confirm page (via 'web'):
 *            recorded only with the content hash the page showed; the problem then waits on others
 *   record   "I'll call them": recorded; the problem waits on others, and the card returns after CALL_BACK_HOURS
 *   dismiss  from a chat: next 'reason'. From the reason page (via 'web') with a reason: recorded.
 *            The caller marks the problems false positive (a person's verdict, SPEC §8; never the agent's: D-05)
 */
export async function chooseOption(db: Db, tenantId: string, input: {
  decisionId: string; optionId: string; userId: string; via: Channel; contentHash?: string | null; reason?: string | null; now: Date;
}): Promise<{ status: 'open' | 'chosen'; option: CardOption; next: Next; findingIds: string[]; reading?: { documentId: string; path: string; absent: boolean } | null }> {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw OFF();
    const d = (await tx.query(`SELECT * FROM agent_decision WHERE id = $1 FOR UPDATE`, [input.decisionId])).rows[0];
    if (!d) throw new AgentError('not_found', 'card not found');
    if (d.status !== 'open') throw new AgentError('closed', 'this card is no longer open');
    const option = (d.options as CardOption[]).find((o) => o.id === input.optionId);
    if (!option) throw new AgentError('not_found', 'no such option on this card');
    const findingIds: string[] = d.evidence?.finding_ids ?? [];
    const reading = option.kind === 'confirm'
      ? { documentId: d.evidence?.document_ids?.[0] as string, path: d.evidence?.field_path as string, absent: option.id === 'absent' } : null;
    const actor = `user:${input.userId}`;

    if (option.kind === 'open') {
      await audit(tx, { actor, action: 'agent.option_opened', entity: 'agent_decision', entityId: d.id, data: { option: option.id, via: input.via } });
      return { status: 'open' as const, option, next: 'open' as const, findingIds };
    }
    // confirm ("Reading is right") is recorded from any channel; the caller confirms the reading (a person's review step).
    if (option.kind === 'send' && input.via !== 'web') return { status: 'open' as const, option, next: 'confirm' as const, findingIds };
    if (option.kind === 'dismiss' && input.via !== 'web') return { status: 'open' as const, option, next: 'reason' as const, findingIds };
    if (option.kind === 'send' && (!d.content_hash || input.contentHash !== d.content_hash)) throw new AgentError('stale', 'the draft changed since this card was raised');
    const reason = input.reason?.trim() ?? '';
    if (option.kind === 'dismiss' && reason.length < 3) throw new AgentError('refused', 'say why this is not an error');

    await tx.query(
      `UPDATE agent_decision SET status = 'chosen', chosen_option = $2, chosen_by = $3, chosen_via = $4, chosen_at = $5 WHERE id = $1`,
      [d.id, option.id, input.userId, input.via, input.now]);
    await audit(tx, {
      actor, action: 'agent.decision_chosen', entity: 'agent_decision', entityId: d.id,
      data: {
        option: option.id, kind: option.kind, via: input.via, shipment_id: d.shipment_id,
        ...(option.kind === 'send' ? { content_hash: d.content_hash } : {}), ...(option.kind === 'dismiss' ? { reason } : {}),
      },
    });
    return { status: 'chosen' as const, option, next: 'none' as const, findingIds, reading };
  });
}
