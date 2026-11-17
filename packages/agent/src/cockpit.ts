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
import { audit, DOC_ISSUER, fieldTypeOf } from '@marsa/kernel';
import {
  acceptAgreeingHolds, shipmentPartyName, correctionFor, correctionMessage, findingFacts, loadRules, previewReplacementTx, queries, ReplacementError, RULES_DIR,
  shipmentRefs, triageHolds, type ProblemFacts, type ReplacementPreview,
} from '@marsa/module-consistency';
import type { Rule } from '@marsa/kernel';
import {
  CALL_BACK_HOURS, cardsForShipment, pictureAllowed, pictureKey, readingCards, replacementCard, replyCards, replyNotice, PAUSING_LABELS,
  type CardPictures, type ContactRow, type Draft, type FindingRow, type LabelledReply,
} from './build.ts';
import type { CardImage } from '@marsa/channels';
import type { HeldTriage } from '@marsa/module-consistency';
import { validateCard, type CardEvidence, type CardOption, type NewCard } from './cards.ts';
import { typeCards, type UntypedDocument } from './snapshot.ts';

export class AgentError extends Error {
  constructor(readonly code: 'not_found' | 'off' | 'closed' | 'expired' | 'refused' | 'stale', message: string) { super(message); }
}

/** Where a choice is made. 'cockpit' stays readable on old rows (the page was dropped, D-45); nothing writes it now. */
export type Channel = 'whatsapp_sim' | 'whatsapp' | 'telegram' | 'web';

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
  /** Who chose, and their display name: "already handled by <name> on <surface>, <time>" (rule 8). */
  chosen_by: string | null;
  chosen_by_name: string | null;
  /** The surface the choice came from. */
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
/** `pictures`: the crop port for reading-check pictures (CORR5); null raises those cards without one, as before. */
async function syncCase(tx: Tx, shipmentId: string, actor: string, now: Date, pictures: CardPictures | null = null) {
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
  const decisions = (await tx.query(
    `SELECT DISTINCT ON (subject_key) id, subject_key, status, chosen_option, chosen_at, content_hash, evidence, assignee_user_id FROM agent_decision
     WHERE case_id = $1 ORDER BY subject_key, created_at DESC, id DESC`, [c.id])).rows;
  const latest = new Map(decisions.map((d) => [d.subject_key as string, d]));

  // Disputed or unclear replies (CORR4): a card each, and chasing that party pauses until a person answers it.
  const labelled = await labelledReplies(tx, shipmentId);
  const partyNames = new Map<string, string | null>();
  for (const role of new Set(labelled.map((r) => r.partyRole).filter((r): r is string => !!r))) partyNames.set(role, await shipmentPartyName(tx, shipmentId, role));
  const replies = replyCards({ shipmentId, reference: ship.reference, replies: labelled, findings, partyNames, latest, now });

  // Corrected documents waiting for a person (must have 1): one card each, from a dry run of the checks. The problems a
  // correction card covers get no chase card of their own (one card per problem).
  const replacements: ReturnType<typeof replacementCard>[] = [];
  const covered = new Set<string>();
  for (const p of await previews(tx, tenantId, shipmentId, now)) {
    const role = DOC_ISSUER[p.docType];
    const contact = contacts.find((x) => x.party_role === role) ?? null;
    const draft = p.stillOpen.length && contact
      ? await followUpDraft(tx, { preview: p, findings, role, reference: ship.reference, senderName: sender, refs, now })
      : null;
    replacements.push(replacementCard({ shipmentId, reference: ship.reference, preview: p, contact, draft, now, paused: replies.paused.has(role) }));
    for (const id of [...p.resolves, ...p.stillOpen.map((x) => x.findingId), ...p.unchecked]) covered.add(id);
  }
  // A problem on a document just replaced waits for the checks to run again (D-05): no chase card until they have.
  const held = heldForRecheck(await replacedSubjects(tx, shipmentId), await lastReconciledAt(tx, shipmentId), now);
  const chased = findings.filter((f) => !covered.has(f.id) && !held.has(f.id) && !replies.paused.has(f.owner_party_role));

  const drafts = new Map<string, Draft>();
  for (const role of new Set(chased.map((f) => f.owner_party_role))) {
    if (!contacts.some((x) => x.party_role === role)) continue;
    drafts.set(role, await correctionFor(tx, { findings: chased.filter((f) => f.owner_party_role === role), role, reference: ship.reference, senderName: sender, refs, now }));
  }
  // Pictures only for reading cards about to be raised: an open one stays as it is, so the page is not rendered again.
  const toRaise = holds.check.filter((h) => latest.get(`read:${h.documentId}:${h.path}`)?.status !== 'open');
  const built = [
    ...await typeQuestionCards(tx, shipmentId, ship.reference, now),
    ...replies.cards,
    ...replacements,
    ...cardsForShipment({ shipmentId, reference: ship.reference, findings: chased, contacts, drafts, now }),
    ...readingCards({ reference: ship.reference, check: holds.check, now, pictures: pictures ? await readingPictures(tx, pictures, tenantId, toRaise) : undefined }),
  ];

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
      if (last.content_hash === card.contentHash && sameFindings(last.evidence, card.evidence)) {
        // Unchanged: a type question follows its forwarder's sight of the shipment (FIX-CORR6). Same card, same id, not sent again.
        const to = card.subjectKey.startsWith('type:') ? reassignTo(last.assignee_user_id ?? null, card.assigneeUserId ?? null, c.owner_user_id) : null;
        if (to) {
          await tx.query(`UPDATE agent_decision SET assignee_user_id = $2 WHERE id = $1 AND status = 'open'`, [last.id, to]);
          await audit(tx, { actor, action: 'agent.decision_reassigned', entity: 'agent_decision', entityId: last.id, data: { from: last.assignee_user_id ?? null, to, subject: card.subjectKey } });
        }
        continue;
      }
      await withdraw(last.id, 'replaced: the problems or the draft changed');
    } else if (parked(last, now) && (card.evidence.finding_ids ?? []).every((id) => (last.evidence.finding_ids ?? []).includes(id))) {
      continue; // waiting on others
    } else if (last?.status === 'chosen' && card.subjectKey.startsWith('replace:')) {
      continue; // a corrected document already answered here ("Not now", a call): it stays on the web until someone decides it
    }
    const r = (await tx.query(
      `INSERT INTO agent_decision (tenant_id, case_id, shipment_id, subject_key, assignee_user_id, question, options, recommended,
         evidence, content_hash, expires_at, created_by)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [c.id, shipmentId, card.subjectKey, card.assigneeUserId ?? c.owner_user_id, card.question, JSON.stringify(card.options), card.recommended,
        JSON.stringify(card.evidence), card.contentHash, card.expiresAt, actor])).rows[0];
    await audit(tx, { actor, action: 'agent.decision_raised', entity: 'agent_decision', entityId: r.id, data: { shipment_id: shipmentId, subject: card.subjectKey } });
    raised.push(r.id);
  }
  for (const d of decisions) if (d.status === 'open' && !built.some((b) => b.subjectKey === d.subject_key)) await withdraw(d.id, 'the problems are closed');
  return { caseId: c.id, raised, withdrawn };
}

/**
 * The stored crop of each held value that may be shown (pictureAllowed: rule 6, fail closed) and has a bbox. A value whose
 * file cannot be cropped gets no picture; the card is raised without one.
 */
async function readingPictures(tx: Tx, port: CardPictures, tenantId: string, held: HeldTriage['check']): Promise<Map<string, CardImage>> {
  const out = new Map<string, CardImage>();
  const wanted = held.filter((h) => h.fieldId && pictureAllowed(h.docType, h.path));
  if (!wanted.length) return out;
  const rows = new Map((await tx.query(
    `SELECT f.id, f.page, f.bbox, v.id AS version_id, v.object_key, v.object_version_id, v.mime_type
     FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id WHERE f.id = ANY($1)`,
    [wanted.map((h) => h.fieldId)])).rows.map((r) => [r.id as string, r]));
  for (const h of wanted) {
    const r = rows.get(h.fieldId!);
    if (!r?.bbox) continue; // no bbox, no picture
    try {
      const image = await port.crop({
        tenantId, versionId: r.version_id, sourceKey: r.object_key, sourceVersionId: r.object_version_id ?? null, mimeType: r.mime_type ?? null,
        fieldId: r.id, page: r.page ?? null, bbox: r.bbox,
      });
      if (image) out.set(pictureKey(h.documentId, h.path), image);
    } catch {
      // an unreadable or missing file: the card goes without a picture, never without the card
    }
  }
  return out;
}

// ---- the document-type question (CORR6, for chat's CHAT4) ----

/** One row of the untyped-documents query. */
export interface UntypedRow {
  document_id: string; filename: string; reason: Record<string, unknown> | null;
  forwarder: string | null; forwarder_scope: 'all' | 'assigned' | null; forwarder_status: string | null; forwarder_participant: boolean | null;
}

/**
 * Rows to chat's typeCards input (UntypedDocument, packages/agent/src/snapshot.ts). The forwarder is asked only if they may see the shipment, by the same rule as row-level
 * security (app_shipment_visible): an active person with scope 'all', or 'assigned' and a participant. Otherwise null.
 */
export function untypedDocuments(rows: UntypedRow[]): UntypedDocument[] {
  return rows.map((r) => {
    const sees = !!r.forwarder && r.forwarder_status === 'active' && (r.forwarder_scope === 'all' || (r.forwarder_scope === 'assigned' && !!r.forwarder_participant));
    return { documentId: r.document_id, filename: r.filename, reason: r.reason ?? {}, forwarderUserId: sees ? r.forwarder : null };
  });
}

/**
 * One type question per document with an open classification triage. When the type is set (web or chat), the task closes,
 * the document leaves this list and the open card is withdrawn by syncCase like any other.
 */
async function typeQuestionCards(tx: Tx, shipmentId: string, reference: string, now: Date): Promise<NewCard[]> {
  const rows = (await tx.query<UntypedRow>(
    `SELECT d.id AS document_id, v.filename, t.reason, ci.user_id AS forwarder, u.shipment_scope AS forwarder_scope, u.status AS forwarder_status,
            EXISTS (SELECT 1 FROM shipment_participant p WHERE p.shipment_id = d.shipment_id AND p.user_id = ci.user_id AND p.removed_at IS NULL) AS forwarder_participant
     FROM document d
     JOIN review_task t ON t.document_id = d.id AND t.kind = 'classification_triage' AND t.state = 'open'
     JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     LEFT JOIN LATERAL (SELECT pc.user_id FROM chat_intake i JOIN person_channel pc ON pc.id = i.person_channel_id
                        WHERE i.document_id = d.id ORDER BY i.created_at DESC LIMIT 1) ci ON true
     LEFT JOIN app_user u ON u.id = ci.user_id
     WHERE d.shipment_id = $1 AND d.merged_into_document_id IS NULL AND d.status <> 'rejected'
     ORDER BY d.created_at, d.id`, [shipmentId])).rows;
  const documents = untypedDocuments(rows);
  // typeCards puts forwarderUserId (already null unless they may see the shipment) on each card; the insert falls back to the owner.
  return typeCards({ reference, documents, now });
}

/**
 * Who an unchanged open card should now be asked of, or null to leave it: the card's own assignee (a type question's
 * forwarder, already null when they can no longer see the shipment), else the case owner. Never unassigns: with neither,
 * the card stays where it is.
 */
export function reassignTo(current: string | null, wanted: string | null, owner: string | null): string | null {
  const to = wanted ?? owner;
  return to && to !== current ? to : null;
}

/** A shipment's disputed or unclear replies, from the mail sync's audit entries (message.reply_labelled; no table of their own). */
async function labelledReplies(tx: Tx, shipmentId: string): Promise<LabelledReply[]> {
  return (await tx.query<{ data: { outbound_id?: string; party_role?: string | null; label?: string }; at: Date }>(
    `SELECT data, at FROM audit_entry WHERE entity = 'shipment' AND entity_id = $1 AND action = 'message.reply_labelled' AND data->>'label' = ANY($2) ORDER BY at, id`,
    [shipmentId, [...PAUSING_LABELS]])).rows
    .filter((r) => r.data.outbound_id && r.data.label)
    .map((r) => ({ outboundId: r.data.outbound_id!, partyRole: r.data.party_role ?? null, label: r.data.label!, at: new Date(r.at) }));
}

/**
 * The notice for one labelled reply (an audit entry message.reply_labelled on a shipment) and who gets it: the case
 * owner. For the chat's push loop (CHAT5), which sends it once, inside the 24-hour window. Null when there is no owner.
 */
export async function replyNoticeFor(tx: Tx, shipmentId: string, data: { finding_id?: string | null; party_role?: string | null; label?: string }): Promise<{ text: string; ownerUserId: string } | null> {
  const s = (await tx.query(
    `SELECT s.reference, c.owner_user_id FROM shipment s LEFT JOIN agent_case c ON c.shipment_id = s.id WHERE s.id = $1`, [shipmentId])).rows[0];
  if (!s?.owner_user_id) return null;
  const role = data.party_role ?? null;
  // The company as the shipment's documents print it (FIX-CORR4); never the contact's name. None: replyNotice names the role.
  const partyName = role ? await shipmentPartyName(tx, shipmentId, role) : null;
  const docType = data.finding_id
    ? ((await tx.query(`SELECT d.doc_type FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id WHERE f.id = $1`, [data.finding_id])).rows[0]?.doc_type ?? null)
    : null;
  return { text: replyNotice({ reference: s.reference, partyName, partyRole: role, docType, label: data.label ?? 'unclear' }), ownerUserId: s.owner_user_id };
}

/** The longest a problem waits for the checks after its document was replaced; a stalled worker cannot hide it longer. */
export const RECHECK_HOLD_MINUTES = 30;

/**
 * Open problems whose document was replaced after the shipment's last reconcile, and less than RECHECK_HOLD_MINUTES ago:
 * the reconcile the replacement queued will close or update them, so no chase card is raised for them meanwhile.
 * Pure. Released by the next reconcile or by the ceiling, whichever comes first.
 */
export function heldForRecheck(rows: Array<{ findingId: string; replacedAt: Date }>, lastReconciled: Date | null, now: Date): Set<string> {
  const ceiling = RECHECK_HOLD_MINUTES * 60_000;
  return new Set(rows
    .filter((r) => (!lastReconciled || r.replacedAt.getTime() > lastReconciled.getTime()) && now.getTime() - r.replacedAt.getTime() < ceiling)
    .map((r) => r.findingId));
}

/** Open problems and when their subject document last had a version replaced. */
async function replacedSubjects(tx: Tx, shipmentId: string): Promise<Array<{ findingId: string; replacedAt: Date }>> {
  return (await tx.query<{ id: string; replaced_at: Date }>(
    `SELECT f.id, max(v.replaced_at) AS replaced_at FROM finding f JOIN document_version v ON v.document_id = f.subject_document_id
     WHERE f.shipment_id = $1 AND f.state = 'open' AND v.replaced_at IS NOT NULL GROUP BY f.id`, [shipmentId])).rows
    .map((r) => ({ findingId: r.id, replacedAt: new Date(r.replaced_at) }));
}

async function lastReconciledAt(tx: Tx, shipmentId: string): Promise<Date | null> {
  const at = (await tx.query(`SELECT max(at) AS at FROM audit_entry WHERE entity = 'shipment' AND entity_id = $1 AND action = 'shipment.reconciled'`, [shipmentId])).rows[0]?.at;
  return at ? new Date(at) : null;
}

/** The previews of a shipment's corrected documents waiting for a person; one not read yet has no card. */
async function previews(tx: Tx, tenantId: string, shipmentId: string, now: Date): Promise<ReplacementPreview[]> {
  const ids = (await tx.query<{ id: string }>(
    `SELECT id FROM replacement_proposal WHERE shipment_id = $1 AND state = 'proposed' ORDER BY created_at, id`, [shipmentId])).rows;
  const out: ReplacementPreview[] = [];
  for (const { id } of ids) {
    try {
      out.push(await previewReplacementTx(tx, { rules: rules(), now: () => now }, tenantId, id));
    } catch (e) {
      if (!(e instanceof ReplacementError)) throw e;
    }
  }
  return out;
}

/**
 * The follow-up to the party when their correction is still wrong: the same correction request, stating what the corrected
 * file shows (the stored problem still describes the file it replaces, since nothing is replaced until a person accepts).
 */
async function followUpDraft(tx: Tx, a: {
  preview: ReplacementPreview; findings: FindingRow[]; role: string; reference: string; senderName: string;
  refs: { invoiceNo: string | null; bookingNo: string | null; blNo: string | null }; now: Date;
}): Promise<Draft> {
  const ids = a.preview.stillOpen.map((x) => x.findingId);
  const facts = await findingFacts(tx, ids);
  const byId = new Map(facts.map((f) => [f.findingId, f]));
  const fresh = new Map((await tx.query<{ path: string; value_raw: string | null; value_norm: { t?: string; v?: unknown } | null }>(
    `SELECT path, value_raw, value_norm FROM extracted_field WHERE superseded_at IS NULL
       AND document_version_id = (SELECT id FROM document_version WHERE document_id = $1 ORDER BY version_no DESC LIMIT 1)`,
    [a.preview.incomingDocumentId])).rows.map((r) => [r.path, r]));
  const problems: ProblemFacts[] = [];
  const extra: string[] = [];
  for (const id of ids) {
    const f = byId.get(id)?.facts;
    if (!f) { extra.push(a.findings.find((x) => x.id === id)?.title ?? 'A value on the document needs correcting'); continue; }
    const now = fresh.get(f.fieldPath);
    // Money keeps the stored wording (correction-data formats amounts); every other value is what the corrected file prints.
    problems.push(now?.value_raw && fieldTypeOf(f.fieldPath) !== 'money'
      ? { ...f, subject: { ...f.subject, raw: now.value_raw, num: typeof now.value_norm?.v === 'number' ? now.value_norm.v : null } }
      : f);
  }
  const deadlines = facts.map((f) => f.deadline).filter((x): x is { at: Date; tz: string } => !!x).sort((x, y) => x.at.getTime() - y.at.getTime());
  return correctionMessage({
    recipientRole: a.role, reference: a.reference, senderName: a.senderName, refs: a.refs, now: a.now,
    deadline: deadlines.find((x) => x.at.getTime() > a.now.getTime()) ?? null, problems, extra,
  });
}

/** Brings a shipment's cards in line with its open problems. Running it again with nothing new changes nothing. */
export async function raiseCards(db: Db, tenantId: string, shipmentId: string, actor: string, now: Date, opts: { pictures?: CardPictures | null } = {}) {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw OFF();
    return syncCase(tx, shipmentId, actor, now, opts.pictures ?? null);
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
  d.content_hash, d.status, d.chosen_option, d.chosen_by, u.display_name AS chosen_by_name, d.chosen_via, d.chosen_at, d.expires_at, d.created_at`;
/** The tables CARD_COLUMNS reads: the card, its shipment and the person who chose (if anyone did). */
const CARD_FROM = `agent_decision d JOIN shipment s ON s.id = d.shipment_id LEFT JOIN app_user u ON u.id = d.chosen_by`;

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
export async function waitingCards(db: Db, tenantId: string, userId: string, now: Date, limit = 3, opts: { pictures?: CardPictures | null } = {}) {
  return withTenant(db, tenantId, async (tx) => {
    if (!(await agentPrototypeOn(tx))) throw OFF();
    // Prototype: every running case is brought up to date when the waiting cards are read (expiry, call-backs, problems and
    // held values that changed since). Slice 1 replaces this with the agent_event outbox and the agent.timer.
    for (const shipmentId of await runningCases(tx)) await syncCase(tx, shipmentId, 'system:agent-clock', now, opts.pictures ?? null);
    const rows = (await tx.query(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM}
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
    const row = (await tx.query(`SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} WHERE d.id = $1`, [id])).rows[0];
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
/**
 * Takes back a recorded choice whose effect could not happen (effects.ts): 'open' so someone else can answer it, or
 * 'withdrawn' when what it asked about was decided elsewhere. Audited with the reason. Only a chosen card changes.
 */
export async function undoChoice(db: Db, tenantId: string, decisionId: string, to: 'open' | 'withdrawn', actor: string, reason: string): Promise<boolean> {
  return withTenant(db, tenantId, async (tx) => {
    const r = await tx.query(
      `UPDATE agent_decision SET status = $2, chosen_option = NULL, chosen_by = NULL, chosen_via = NULL, chosen_at = NULL
       WHERE id = $1 AND status = 'chosen'`, [decisionId, to]);
    if (!r.rowCount) return false;
    await audit(tx, { actor, action: to === 'open' ? 'agent.decision_reopened' : 'agent.decision_withdrawn', entity: 'agent_decision', entityId: decisionId, data: { reason } });
    return true;
  });
}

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
