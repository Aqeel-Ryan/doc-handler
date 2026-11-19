import { describe, expect, it } from 'vitest';
import { ApprovalError, ApprovalGate, ApprovalGrant, requireGrant, type ApprovalRecord, type ApprovalStore } from '../src/index.ts';

const U = 'user:11111111-1111-1111-1111-111111111111';
const HASH = 'a'.repeat(64);

function memoryStore(): ApprovalStore & { rows: Map<string, ApprovalRecord> } {
  const rows = new Map<string, ApprovalRecord>();
  let n = 0;
  return {
    rows,
    async insert(r) { const rec = { ...r, id: `id${++n}` } as ApprovalRecord; rows.set(rec.id, rec); return rec; },
    async get(id) { return rows.get(id) ?? null; },
    async approve(id, by, now) { const r = rows.get(id); if (!r || r.status !== 'pending' || r.expiresAt <= now) return null; r.status = 'approved'; r.approvedBy = by; return r; },
    async consume(id, hash, now) { const r = rows.get(id); if (!r || r.status !== 'approved' || r.contentHash !== hash || r.expiresAt <= now) return null; r.status = 'consumed'; return r; },
    async reject(id) { const r = rows.get(id); if (r) r.status = 'rejected'; },
  };
}
const req = { kind: 'email' as const, subjectType: 'outbound_message', subjectId: 'm1', contentHash: HASH, requestedBy: U };

describe('ApprovalGate', () => {
  it('a person approving the exact content yields a grant an adapter accepts', async () => {
    const g = new ApprovalGate(memoryStore());
    const grant = await g.approveAndConsume({ ...req, actor: U });
    expect(grant).toBeInstanceOf(ApprovalGrant);
    expect(() => requireGrant(grant, ['email'])).not.toThrow();
  });

  it('an adapter refuses a missing, forged or wrong-kind grant', async () => {
    expect(() => requireGrant(undefined, ['email'])).toThrow(ApprovalError);
    expect(() => requireGrant({ kind: 'email', approvedBy: U }, ['email'])).toThrow(/no approval record/);
    const grant = await new ApprovalGate(memoryStore()).approveAndConsume({ ...req, actor: U });
    expect(() => requireGrant(grant, ['tms_push'])).toThrow(/approval is for email/);
  });

  it('services and system actors can never approve', async () => {
    const g = new ApprovalGate(memoryStore());
    for (const actor of ['service:zapier', 'system:worker', 'user:web']) {
      await expect(g.approveAndConsume({ ...req, actor })).rejects.toMatchObject({ code: 'not_a_person' });
    }
  });

  it('a pending (unapproved) record cannot be consumed', async () => {
    const g = new ApprovalGate(memoryStore());
    const r = await g.request(req);
    await expect(g.consume(r.id, HASH)).rejects.toMatchObject({ code: 'not_approved' });
  });

  it('content changed after approval: refused', async () => {
    const g = new ApprovalGate(memoryStore());
    const r = await g.request(req);
    await g.approve(r.id, U, HASH);
    await expect(g.consume(r.id, 'b'.repeat(64))).rejects.toMatchObject({ code: 'content_changed' });
    await expect(g.approve(r.id, U, 'b'.repeat(64))).rejects.toMatchObject({ code: 'content_changed' });
  });

  it('a grant is single-use', async () => {
    const g = new ApprovalGate(memoryStore());
    const r = await g.request(req);
    await g.approve(r.id, U, HASH);
    await g.consume(r.id, HASH);
    await expect(g.consume(r.id, HASH)).rejects.toMatchObject({ code: 'not_approved' });
  });

  it('an expired approval cannot be used', async () => {
    let t = new Date('2026-11-19T10:00:00Z');
    const g = new ApprovalGate(memoryStore(), () => t, 30);
    const r = await g.request(req);
    await g.approve(r.id, U, HASH);
    t = new Date('2026-11-19T10:31:00Z');
    await expect(g.consume(r.id, HASH)).rejects.toMatchObject({ code: 'expired' });
  });
});
