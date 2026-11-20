/**
 * ApprovalGate: the one door every outbound action passes through (brief rule 1; SPEC C1/C3).
 *
 * Nothing is sent, filed or written to an outside system until a named person approved exactly that content.
 * The gate produces an ApprovalGrant. Every outbound adapter (mail send, chat send, later TMS push and customs
 * filing) takes a grant as a required argument and calls requireGrant() first, so:
 *   - at compile time an adapter cannot be called without one;
 *   - at run time a forged object (cast through `any`) is refused, because only this module can mint a grant;
 *   - a grant is single-use: the database row is consumed in the same step that mints it.
 * apps/api/test/approval-gate.unit.test.ts also scans the source so a new adapter that skips the gate fails CI.
 */
import type { Tx } from '@marsa/db';
import { audit } from './audit.ts';

export const APPROVAL_KINDS = [
  'email', 'job_message', 'whatsapp_external', 'telegram_external', 'customer_notification', 'tms_push', 'customs_filing', 'port_prenotification', 'purchase_invoice_post', 'config_change',
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export type ApprovalStatus = 'pending' | 'approved' | 'consumed' | 'rejected' | 'expired';

export interface ApprovalRecord {
  id: string;
  kind: ApprovalKind;
  subjectType: string;
  subjectId: string;
  contentHash: string;
  requestedBy: string;
  approvedBy: string | null;
  status: ApprovalStatus;
  expiresAt: Date;
}

/** Storage port. The Postgres adapter is pgApprovalStore; tests use an in-memory one. */
export interface ApprovalStore {
  insert(r: Omit<ApprovalRecord, 'id' | 'approvedBy' | 'status'> & { status: 'pending' | 'approved'; approvedBy: string | null }): Promise<ApprovalRecord>;
  get(id: string): Promise<ApprovalRecord | null>;
  /** Atomic: pending -> approved, only if unexpired. Returns null if nothing changed. */
  approve(id: string, approvedBy: string, now: Date): Promise<ApprovalRecord | null>;
  /** Atomic: approved -> consumed, only if unexpired and the hash matches. Returns null if nothing changed. */
  consume(id: string, contentHash: string, now: Date): Promise<ApprovalRecord | null>;
  reject(id: string, by: string): Promise<void>;
}

export class ApprovalError extends Error {
  constructor(readonly code: 'not_a_person' | 'not_found' | 'content_changed' | 'not_approved' | 'expired' | 'self_approval_blocked' | 'blocked', message: string) {
    super(message);
  }
}

const MINT = Symbol('approval-grant-mint');
const sealed: { mint?: (r: ApprovalRecord, now: Date) => ApprovalGrant } = {};

/** Proof that a person approved this exact content. Cannot be constructed outside this file. */
export class ApprovalGrant {
  readonly kind: ApprovalKind;
  readonly approvalId: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly contentHash: string;
  readonly approvedBy: string;
  readonly consumedAt: Date;
  private constructor(token: symbol, r: ApprovalRecord, now: Date) {
    if (token !== MINT) throw new Error('ApprovalGrant can only be issued by the ApprovalGate');
    this.kind = r.kind; this.approvalId = r.id; this.subjectType = r.subjectType; this.subjectId = r.subjectId;
    this.contentHash = r.contentHash; this.approvedBy = r.approvedBy!; this.consumedAt = now;
    Object.freeze(this);
  }
  static {
    sealed.mint = (r, now) => new ApprovalGrant(MINT, r, now);
  }
}

/** Called first thing by every outbound adapter. Throws unless the grant is real and of an accepted kind. */
export function requireGrant(grant: unknown, accepts: readonly ApprovalKind[]): asserts grant is ApprovalGrant {
  if (!(grant instanceof ApprovalGrant)) throw new ApprovalError('not_approved', 'outbound action refused: no approval record');
  if (!accepts.includes(grant.kind)) throw new ApprovalError('not_approved', `outbound action refused: approval is for ${grant.kind}`);
}

const PERSON = /^user:[0-9a-f-]{36}$/i;
const DEFAULT_TTL_MINUTES = 30;

/** Asked before any approval is recorded: a reason in words if this subject must not go out (an open sanctions hit on its shipment), else null. */
export type ApprovalGuard = (a: { kind: ApprovalKind; subjectType: string; subjectId: string }) => Promise<string | null>;

export class ApprovalGate {
  constructor(private readonly store: ApprovalStore, private readonly now: () => Date = () => new Date(), private readonly ttlMinutes = DEFAULT_TTL_MINUTES, private readonly guard?: ApprovalGuard) {}

  /** Records that something wants to go out. Nothing can send from a pending approval. */
  async request(a: { kind: ApprovalKind; subjectType: string; subjectId: string; contentHash: string; requestedBy: string }): Promise<ApprovalRecord> {
    const blocked = await this.guard?.({ kind: a.kind, subjectType: a.subjectType, subjectId: a.subjectId });
    if (blocked) throw new ApprovalError('blocked', blocked);
    return this.store.insert({ ...a, status: 'pending', approvedBy: null, expiresAt: new Date(this.now().getTime() + this.ttlMinutes * 60_000) });
  }

  /** A named person approves exactly the content they saw. Services and system actors can never approve. */
  async approve(id: string, actor: string, contentHash: string): Promise<ApprovalRecord> {
    if (!PERSON.test(actor)) throw new ApprovalError('not_a_person', 'only a signed-in person can approve an outbound action');
    const r = await this.store.get(id);
    if (!r) throw new ApprovalError('not_found', 'approval not found');
    if (r.contentHash !== contentHash) throw new ApprovalError('content_changed', 'the content changed after it was prepared');
    const done = await this.store.approve(id, actor, this.now());
    if (!done) throw new ApprovalError('expired', 'this approval is no longer open');
    return done;
  }

  /** Spends an approved record and returns the grant the adapter needs. Succeeds once per approval. */
  async consume(id: string, contentHash: string): Promise<ApprovalGrant> {
    const now = this.now();
    const done = await this.store.consume(id, contentHash, now);
    if (!done) {
      const r = await this.store.get(id);
      if (!r) throw new ApprovalError('not_found', 'approval not found');
      if (r.contentHash !== contentHash) throw new ApprovalError('content_changed', 'the content changed after it was approved');
      if (r.expiresAt.getTime() <= now.getTime()) throw new ApprovalError('expired', 'the approval expired; review and approve again');
      throw new ApprovalError('not_approved', r.status === 'consumed' ? 'this approval was already used' : 'not approved by a person');
    }
    return sealed.mint!(done, now);
  }

  /** The common case: the person pressing Send/Confirm is the approval. One call, one grant. */
  async approveAndConsume(a: { kind: ApprovalKind; subjectType: string; subjectId: string; contentHash: string; actor: string; requestedBy?: string }): Promise<ApprovalGrant> {
    const r = await this.request({ kind: a.kind, subjectType: a.subjectType, subjectId: a.subjectId, contentHash: a.contentHash, requestedBy: a.requestedBy ?? a.actor });
    await this.approve(r.id, a.actor, a.contentHash);
    return this.consume(r.id, a.contentHash);
  }
}

/** Postgres adapter. `approval` has tenant RLS (migration 0049); every change is also written to the audit log. */
export function pgApprovalStore(tx: Tx): ApprovalStore {
  const map = (r: any): ApprovalRecord => ({
    id: r.id, kind: r.kind, subjectType: r.subject_type, subjectId: r.subject_id, contentHash: r.content_hash,
    requestedBy: r.requested_by, approvedBy: r.approved_by, status: r.status, expiresAt: new Date(r.expires_at),
  });
  return {
    async insert(r) {
      const row = (await tx.query(
        `INSERT INTO approval (tenant_id, kind, subject_type, subject_id, content_hash, requested_by, status, approved_by, approved_at, expires_at)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, CASE WHEN $6 = 'approved' THEN now() END, $8) RETURNING *`,
        [r.kind, r.subjectType, r.subjectId, r.contentHash, r.requestedBy, r.status, r.approvedBy, r.expiresAt])).rows[0];
      await audit(tx, { actor: r.requestedBy, action: 'approval.requested', entity: 'approval', entityId: row.id, data: { kind: r.kind, subject: `${r.subjectType}:${r.subjectId}` } });
      return map(row);
    },
    async get(id) { const row = (await tx.query(`SELECT * FROM approval WHERE id = $1`, [id])).rows[0]; return row ? map(row) : null; },
    async approve(id, by, now) {
      const row = (await tx.query(
        `UPDATE approval SET status = 'approved', approved_by = $2, approved_at = $3 WHERE id = $1 AND status = 'pending' AND expires_at > $3 RETURNING *`, [id, by, now])).rows[0];
      if (row) await audit(tx, { actor: by, action: 'approval.approved', entity: 'approval', entityId: id, data: { kind: row.kind } });
      return row ? map(row) : null;
    },
    async consume(id, hash, now) {
      const row = (await tx.query(
        `UPDATE approval SET status = 'consumed', consumed_at = $3 WHERE id = $1 AND status = 'approved' AND content_hash = $2 AND expires_at > $3 RETURNING *`, [id, hash, now])).rows[0];
      if (row) await audit(tx, { actor: row.approved_by, action: 'approval.consumed', entity: 'approval', entityId: id, data: { kind: row.kind, subject: `${row.subject_type}:${row.subject_id}` } });
      return row ? map(row) : null;
    },
    async reject(id, by) {
      await tx.query(`UPDATE approval SET status = 'rejected' WHERE id = $1 AND status IN ('pending','approved')`, [id]);
      await audit(tx, { actor: by, action: 'approval.rejected', entity: 'approval', entityId: id });
    },
  };
}
