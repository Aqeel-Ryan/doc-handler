import { createHash, randomUUID } from 'node:crypto';
import { can, mayDoFileWork } from '@marsa/access';
import { viewer, withTenant } from '@marsa/db';
import { ingestUpload, queries, UploadRejected, type Deps } from '@marsa/module-consistency';
import type { ChannelAdapter } from './adapter.ts';
import type { LinkedPerson } from './identity.ts';
import type { InboundMessage, Out } from './types.ts';
import { isReference } from './tools.ts';

/**
 * A document or photo sent in a chat. It is kept (hash-checked, in the object store) and held until the person says which shipment it belongs to,
 * in the caption or in the next message; then it goes through the same intake as an upload on the web (scan check, OCR, extraction). Only to a
 * shipment the person can see and may add documents to. Nothing is read by a model in this step; that is the normal pipeline's job.
 */
export const HOLD_MAX_FILES = 10;
const MAX_BYTES = 20 * 1024 * 1024;
const REF_IN_TEXT = /[A-Za-z]{2,8}(?:-[A-Za-z0-9]{2,12}){1,3}/;

const extFor = (mime: string | null, name: string | null) => {
  const fromName = name?.match(/\.[A-Za-z0-9]{2,5}$/)?.[0]?.toLowerCase();
  if (fromName) return fromName;
  if (mime === 'application/pdf') return '.pdf';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/tiff') return '.tif';
  return '.jpg';
};

/** Takes the files of a message: downloads them and holds them (or files them at once when the caption names a shipment). Returns what to say. */
export async function receiveFiles(deps: Deps, adapter: ChannelAdapter, person: LinkedPerson, msg: InboundMessage): Promise<Out[]> {
  const principal = { kind: 'user' as const, userId: person.userId, tenantId: person.tenantId, role: person.role, functions: person.functions, capabilities: person.capabilities };
  if (!can(principal, 'document.upload') || !mayDoFileWork(principal)) return [{ kind: 'text', text: 'Adding documents is not part of your work.' }];
  if (!adapter.fetchMedia) return [{ kind: 'text', text: 'This chat cannot take files. Add them on the web.' }];
  const held = Number((await withTenant(deps.db, person.tenantId, (tx) => tx.query(`SELECT count(*) AS n FROM chat_intake WHERE person_channel_id = $1 AND state = 'held'`, [person.personChannelId]))).rows[0].n);
  const batch = `${person.personChannelId}:${Math.floor(msg.at.getTime() / 60_000)}`;
  let stored = 0;
  for (const f of msg.files ?? []) {
    if (held + stored >= HOLD_MAX_FILES) return [{ kind: 'text', text: `I am holding ${HOLD_MAX_FILES} files already. Send the shipment reference first, then the rest.` }];
    let bytes: Uint8Array;
    try { ({ bytes } = await adapter.fetchMedia(f)); } catch { return [{ kind: 'text', text: 'I could not download that file. Try again, or add it on the web.' }]; }
    if (bytes.length > MAX_BYTES) return [{ kind: 'text', text: 'That file is over 20 MB. Add it on the web.' }];
    const sha = createHash('sha256').update(bytes).digest('hex');
    const name = f.filename ?? `${msg.kind}-${msg.providerMessageId}${extFor(f.mimeType, f.filename)}`;
    const key = `tenants/${person.tenantId}/chat-intake/${randomUUID()}/${sha}`;
    const put = await deps.store.put(key, bytes, f.mimeType ?? 'application/octet-stream');
    const r = await withTenant(deps.db, person.tenantId, (tx) => tx.query(
      `INSERT INTO chat_intake (tenant_id, person_channel_id, provider_message_id, object_key, object_version_id, filename, mime_type, size_bytes, content_sha256, caption, batch_key, received_at)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING`,
      [person.personChannelId, `${msg.providerMessageId}:${f.mediaId}`, key, put.versionId, name, f.mimeType, bytes.length, sha, msg.caption?.slice(0, 500) ?? null, batch, msg.at]));
    if (r.rowCount) stored++;
  }
  if (!stored) return [];
  const ref = msg.caption ? REF_IN_TEXT.exec(msg.caption)?.[0] : null;
  if (ref) return fileHeld(deps, person, ref, msg.kind);
  return [{ kind: 'text', text: `Got ${stored === 1 ? 'it' : `${stored} files`}. Which shipment is ${stored === 1 ? 'it' : 'they'} for? Send its reference, for example MRS-4448.` }];
}

export async function hasHeldFiles(deps: Deps, person: LinkedPerson): Promise<boolean> {
  return !!(await withTenant(deps.db, person.tenantId, (tx) => tx.query(`SELECT 1 FROM chat_intake WHERE person_channel_id = $1 AND state = 'held' LIMIT 1`, [person.personChannelId]))).rows[0];
}

/** Files everything this person is holding onto the shipment `ref`, if they can see it. */
export async function fileHeld(deps: Deps, person: LinkedPerson, ref: string, source: 'whatsapp' | 'telegram'): Promise<Out[]> {
  return viewer.run({ userId: person.userId, scope: person.scope }, async () => {
    const found = await queries.listShipments(deps.db, person.tenantId, { q: ref.slice(0, 60) });
    const ship = found.find((s) => String(s.reference).toLowerCase() === ref.toLowerCase());
    if (!ship) return [{ kind: 'text', text: `I found no shipment "${ref}" that you can see. Send another reference, or add the files on the web.` } as Out];
    const rows = (await withTenant(deps.db, person.tenantId, (tx) => tx.query(
      `SELECT id, object_key, object_version_id, filename, content_sha256 FROM chat_intake WHERE person_channel_id = $1 AND state = 'held' ORDER BY received_at LIMIT ${HOLD_MAX_FILES}`, [person.personChannelId]))).rows;
    let filed = 0; const refused: string[] = [];
    for (const r of rows) {
      try {
        const bytes = await deps.store.get(r.object_key, r.object_version_id);
        if (createHash('sha256').update(bytes).digest('hex') !== r.content_sha256) throw new Error('the stored file does not match');
        const up = await ingestUpload(deps, { tenantId: person.tenantId, shipmentId: ship.id, filename: r.filename, bytes, actor: `user:${person.userId}`, source, idempotencyKey: `chat:${r.id}` });
        await withTenant(deps.db, person.tenantId, (tx) => tx.query(
          `UPDATE chat_intake SET state = 'filed', shipment_id = $2, document_id = $3, filed_by = $4, filed_at = now(), updated_at = now() WHERE id = $1`, [r.id, ship.id, up.documentId, `user:${person.userId}`]));
        filed++;
        await deps.store.purge(r.object_key).catch(() => 0); // the held copy: the normal intake now has its own
      } catch (e) {
        const why = e instanceof UploadRejected ? e.message : 'could not be filed';
        if (!(e instanceof UploadRejected)) console.warn(`${source}: a file could not be filed: ${(e as Error).message.slice(0, 200)}`);
        refused.push(`${r.filename}: ${why}`);
        await withTenant(deps.db, person.tenantId, (tx) => tx.query(`UPDATE chat_intake SET state = 'rejected', reject_reason = $2, updated_at = now() WHERE id = $1`, [r.id, why.slice(0, 200)]));
        await deps.store.purge(r.object_key).catch(() => 0);
      }
    }
    const lines = [filed ? `Filed ${filed} file${filed === 1 ? '' : 's'} on ${ship.reference}. They are being read now.` : `Nothing was filed on ${ship.reference}.`, ...refused.map((x) => `• ${x}`)];
    return [{ kind: 'text', text: lines.join('\n') } as Out];
  });
}

export { isReference };
