import type { Tx } from '@marsa/db';
import { describe, expect, it } from 'vitest';
import {
  BATCH_WINDOW_MS, batchKeyFor, canMove, fileIntake, holdFile, holdProblems, markUnfiled, rejectIntake, unfiledFiles, unfiledView, type HoldInput, type IntakeState,
} from '../src/index.ts';

/** A fake transaction: records every query and answers with the rows the test queues. */
function fakeTx(...answers: Array<Record<string, unknown>[]>) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const tx = { async query(sql: string, params: unknown[] = []) { calls.push({ sql, params }); const rows = answers.shift() ?? []; return { rows, rowCount: rows.length }; } };
  return { tx: tx as unknown as Tx, calls };
}

const input: HoldInput = {
  channelId: '33333333-3333-4333-8333-333333333333', providerMessageId: 'wamid.FILE1', objectKey: 'tenants/t/raw/abc.pdf', filename: 'pl.pdf',
  mimeType: 'application/pdf', sizeBytes: 1200, sha256: 'a'.repeat(64), caption: 'MRS-4448', batchKey: 'batch:1', receivedAt: new Date('2026-11-16T12:00:00Z'),
};
const now = new Date('2026-11-16T12:05:00Z');

describe('held-file states', () => {
  const states: IntakeState[] = ['held', 'filed', 'unfiled', 'rejected'];
  it('held goes to filed, unfiled or rejected; unfiled to filed or rejected; filed and rejected are final', () => {
    const allowed = states.flatMap((from) => states.filter((to) => canMove(from, to)).map((to) => `${from}->${to}`));
    expect(allowed).toEqual(['held->filed', 'held->unfiled', 'held->rejected', 'unfiled->filed', 'unfiled->rejected']);
  });
});

describe('batches of forwarded files', () => {
  const at = new Date('2026-11-16T12:00:00Z');
  const last = { batch_key: 'batch:prev', received_at: at };
  it('a file within 60 seconds of the previous one joins its batch', () => {
    expect(batchKeyFor(last, new Date(at.getTime() + BATCH_WINDOW_MS - 1))).toBe('batch:prev');
    expect(batchKeyFor(last, at)).toBe('batch:prev');
    expect(batchKeyFor(last, new Date(at.getTime() - 5_000))).toBe('batch:prev');
  });
  it('60 seconds or more later, or the first file, starts a new batch', () => {
    const a = batchKeyFor(last, new Date(at.getTime() + BATCH_WINDOW_MS));
    expect(a).not.toBe('batch:prev');
    expect(a).toMatch(/^batch:[0-9a-f-]{36}$/);
    expect(batchKeyFor(null, at)).not.toBe(batchKeyFor(null, at));
  });
});

describe('holding a file', () => {
  it('accepts a well-formed file and names each problem otherwise', () => {
    expect(holdProblems(input)).toEqual([]);
    expect(holdProblems({ ...input, sha256: 'A'.repeat(64) })).toContain('content_sha256 must be 64 lowercase hex characters');
    expect(holdProblems({ ...input, sha256: 'a'.repeat(63) })).toContain('content_sha256 must be 64 lowercase hex characters');
    expect(holdProblems({ ...input, providerMessageId: ' ' })).not.toEqual([]);
    expect(holdProblems({ ...input, objectKey: '' })).not.toEqual([]);
    expect(holdProblems({ ...input, batchKey: '' })).not.toEqual([]);
    expect(holdProblems({ ...input, sizeBytes: -1 })).not.toEqual([]);
    expect(holdProblems({ ...input, receivedAt: new Date('nope') })).not.toEqual([]);
  });
  it('refuses a malformed file before any query', async () => {
    const { tx, calls } = fakeTx();
    await expect(holdFile(tx, { ...input, sha256: 'x' })).rejects.toThrow(/not held/);
    expect(calls).toEqual([]);
  });
  it('a new message is held fresh; the same message again returns the first row', async () => {
    const row = { id: 'i1', state: 'held' };
    const first = fakeTx([row]);
    expect(await holdFile(first.tx, input)).toEqual({ row, fresh: true });
    expect(first.calls[0]!.sql).toMatch(/ON CONFLICT \(tenant_id, person_channel_id, provider_message_id\) DO NOTHING/);
    expect(first.calls[0]!.params.slice(0, 2)).toEqual([input.channelId, 'wamid.FILE1']);
    const again = fakeTx([], [row]);
    expect(await holdFile(again.tx, input)).toEqual({ row, fresh: false });
    expect(again.calls[1]!.params).toEqual([input.channelId, 'wamid.FILE1']);
  });
});

describe('moving a held file', () => {
  it('filing is allowed only from held or unfiled, and records the shipment, document and who', async () => {
    const { tx, calls } = fakeTx([{ id: 'i1', state: 'filed' }]);
    expect(await fileIntake(tx, 'i1', { shipmentId: 's1', documentId: 'd1', actor: 'user:u1', now })).toEqual({ id: 'i1', state: 'filed' });
    expect(calls[0]!.sql).toMatch(/state = ANY\(\$4::text\[\]\)/);
    expect(calls[0]!.params).toEqual(['i1', 'filed', now, ['held', 'unfiled'], 's1', 'd1', 'user:u1']);
  });
  it('an already filed or refused file is not moved (null)', async () => {
    expect(await fileIntake(fakeTx([]).tx, 'i1', { shipmentId: 's1', documentId: 'd1', actor: 'user:u1', now })).toBeNull();
    expect(await markUnfiled(fakeTx([]).tx, 'i1', now)).toBeNull();
  });
  it('"File it later" moves only a held file; refusing needs a reason and works from held or unfiled', async () => {
    const u = fakeTx([{ id: 'i1' }]);
    await markUnfiled(u.tx, 'i1', now);
    expect(u.calls[0]!.params).toEqual(['i1', 'unfiled', now, ['held']]);
    const r = fakeTx([{ id: 'i1' }]);
    await rejectIntake(r.tx, 'i1', '  not a document ', now);
    expect(r.calls[0]!.params).toEqual(['i1', 'rejected', now, ['held', 'unfiled'], 'not a document']);
    expect(() => rejectIntake(fakeTx().tx, 'i1', ' ', now)).toThrow(/reason/);
  });
  it('the unfiled list is capped and can be narrowed to one person', async () => {
    const all = fakeTx([]);
    await unfiledFiles(all.tx, { limit: 1000 });
    expect(all.calls[0]!.params).toEqual([null, 200]);
    const mine = fakeTx([]);
    await unfiledFiles(mine.tx, { userId: 'u1' });
    expect(mine.calls[0]!.params).toEqual(['u1', 50]);
    expect(mine.calls[0]!.sql).toMatch(/i\.state = 'unfiled'/);
  });
});

describe('the unfiled list view', () => {
  it('shows name, type, size, caption and time, never the object key, hash, batch or channel', () => {
    const row = {
      id: 'i1', person_channel_id: 'c1', provider_message_id: 'wamid.1', envelope_id: 'e1', object_key: 'tenants/t/raw/abc.pdf', object_version_id: null,
      filename: 'pl.pdf', mime_type: 'application/pdf', size_bytes: '1200', content_sha256: 'a'.repeat(64), caption: 'MRS-4448', batch_key: 'batch:1',
      state: 'unfiled' as const, reject_reason: null, shipment_id: null, document_id: null, filed_by: null, filed_at: null,
      received_at: new Date('2026-11-16T12:00:00Z'), created_at: now, updated_at: now,
    };
    const v = unfiledView(row);
    expect(v).toEqual({ id: 'i1', filename: 'pl.pdf', mime_type: 'application/pdf', size_bytes: 1200, caption: 'MRS-4448', received_at: new Date('2026-11-16T12:00:00Z') });
    expect(JSON.stringify(v)).not.toMatch(/tenants\/|aaaa|batch:|wamid|c1|e1/);
    expect(unfiledView({ ...row, size_bytes: null }).size_bytes).toBeNull();
  });
});
