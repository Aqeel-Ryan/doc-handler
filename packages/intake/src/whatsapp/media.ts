import { createHash } from 'node:crypto';
import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { audit, SealedObjectStore } from '@spot/kernel';
import { lineAccess } from './outgoing.ts';
import { graphBase, mediaHostAllowed, type WaLineAccess } from './transport.ts';

/**
 * WHATSAPP FILES (the owner's ruling on N1, 8 Dec 2026): "kept like message text under decision 33: encrypted, 30 days (the Admin's 7 to 90), then deleted; malware-scanned; shown in the chat".
 * The worker downloads each file once through the Meta side (an interface; an in-test fake), checks its size, works out what it is from its BYTES (never from the declared type), runs the SAME malware scanner
 * the mail attachments of partner replies pass (@spot/storage `MalwareScanner`: clamd, or the development scanner outside production), fail closed, and keeps it SEALED in the private object store (the
 * same store partner-reply files use). Round 5.2: sealed the way EVERY stored file is (the sealed object store, FILE key ring, bound to the object key and the company: packages/kernel/src/sealed-files.ts);
 * a file kept before round 5.2 (sealed with the WA ring, bound to `wa_message.media:<row>`) is still opened by that store, and `pnpm files:seal` moves it to the FILE ring. A store that does not seal
 * (`sealed` not true) is never written to. A file the scan refuses, or that could not be scanned, is not kept: never shown, never read. The purge deletes the object with its message.
 * Reading a photo or document happens only on a person's press (the API's read route, through the vision readers of round 4.1). A voice note is played, never transcribed: no path here reads audio.
 */
export interface MediaStore { readonly sealed?: boolean; put(key: string, bytes: Uint8Array, contentType: string): Promise<unknown>; get(key: string): Promise<Uint8Array>; purge(key: string): Promise<number> }
export interface MediaScanner { readonly id: string; scan(bytes: Uint8Array): Promise<{ clean: boolean; result: string; signature?: string }> }
/** The Meta side of a file: its bytes, by Meta's id. */
export interface WaMediaSource { fetch(line: WaLineAccess, mediaId: string, maxBytes: number): Promise<{ bytes: Uint8Array; mime: string | null }> }

/** Our caps (REVIEW-LATER 4.2): 16 MB for photos, voice notes and videos; 25 MB for documents (Meta allows 100 MB). */
export const MEDIA_CAP_BYTES = (messageKind: string): number => (messageKind === 'document' ? 25 : 16) * 1024 * 1024;
export const MEDIA_TRIES = 5;

/** What the bytes are. Only a real image or PDF is ever shown inline; an Ogg or MP4 audio stream is played; anything else is a download. */
export function mediaKindOf(b: Uint8Array): 'image' | 'pdf' | 'audio' | 'file' {
  const at = (i: number, t: string) => t.split('').every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image';
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image';
  if (at(0, 'GIF87a') || at(0, 'GIF89a') || (at(0, 'RIFF') && at(8, 'WEBP'))) return 'image';
  if (at(0, '%PDF-')) return 'pdf';
  // audio only: Ogg, an MP4 AUDIO brand (M4A), MP3. An MP4 video brand (isom, mp42, ...) is a file: a download, never played inline (W3 review 4.3)
  if (at(0, 'OggS') || (at(4, 'ftyp') && at(8, 'M4A ')) || at(0, 'ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'audio';
  return 'file';
}
/** The type a file is served with, from its bytes (never HTML or SVG). */
export function mediaContentType(b: Uint8Array): string | null {
  const at = (i: number, t: string) => t.split('').every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(0, '%PDF-')) return 'application/pdf';
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(4, 'ftyp') && at(8, 'M4A ')) return 'audio/mp4';
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'audio/mpeg';
  return null;
}

/** The file is bigger than our cap (refused before or while it is read: never read whole). */
export class MediaTooLarge extends Error { constructor(readonly size: number | null) { super('the file is too large'); this.name = 'MediaTooLarge'; } }

/**
 * Meta's Graph API: the file's address (good for 5 minutes), then its bytes, both with the line's token. GET only: nothing is sent to anyone. Hardened in round 4.5 (REVIEW-LATER 4.3 W3, 3rd pass):
 *  - the lookup goes to Meta's Graph address only (graphBase: the stand-in outside production); the address Meta answers with must be one of Meta's file hosts (mediaHostAllowed), or the token is not sent;
 *  - no redirect is followed (a redirect could carry the token elsewhere);
 *  - a declared Content-Length over the cap is refused before a byte is read; the body is then read as a stream and cut off the moment it passes the cap (a missing or wrong Content-Length cannot get round it).
 */
export class GraphMediaSource implements WaMediaSource {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly fetchImpl: typeof fetch = fetch) {}
  async fetch(line: WaLineAccess, mediaId: string, maxBytes: number): Promise<{ bytes: Uint8Array; mime: string | null }> {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(mediaId)) throw new Error('not a media id');
    const auth = { authorization: `Bearer ${line.token}` };
    const meta = await this.fetchImpl(`${graphBase(this.env)}/${encodeURIComponent(mediaId)}`, { headers: auth, redirect: 'error' });
    if (!meta.ok) throw new Error(`Meta did not give the file (${meta.status})`);
    const m = (await meta.json()) as { url?: unknown; mime_type?: unknown; file_size?: unknown };
    if (typeof m.url !== 'string' || !mediaHostAllowed(m.url, this.env)) throw new Error('Meta gave no address for the file on its own file hosts');
    const declared = Number(m.file_size);
    if (Number.isFinite(declared) && declared > maxBytes) throw new MediaTooLarge(declared);
    const r = await this.fetchImpl(m.url, { headers: auth, redirect: 'error' });
    if (!r.ok || !r.body) throw new Error(`the file could not be downloaded (${r.status})`);
    const length = Number(r.headers.get('content-length'));
    if (r.headers.get('content-length') !== null && Number.isFinite(length) && length > maxBytes) { await r.body.cancel().catch(() => undefined); throw new MediaTooLarge(length); }
    const reader = r.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel().catch(() => undefined); throw new MediaTooLarge(size); }
      parts.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { bytes.set(p, at); at += p.byteLength; }
    return { bytes, mime: typeof m.mime_type === 'string' ? m.mime_type : null };
  }
}

/** The in-test fake of Meta's files for unit and db tests (the browser stack downloads from the Meta stand-in): bytes by id, the cap as Meta's side would see it. */
export class MemoryMediaSource implements WaMediaSource {
  constructor(readonly files: Map<string, Uint8Array> = new Map(), private readonly fallback?: (id: string) => Uint8Array | null) {}
  async fetch(_line: WaLineAccess, mediaId: string, maxBytes: number) {
    const b = this.files.get(mediaId) ?? this.fallback?.(mediaId) ?? null;
    if (!b) throw new Error('no such file');
    if (b.length > maxBytes) throw new MediaTooLarge(b.length);
    return { bytes: b, mime: null };
  }
}

export interface MediaDeps { source: WaMediaSource; store: MediaStore | null; scanner: MediaScanner | null; now?: Date }
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
export const mediaKey = (tenantId: string, mediaRowId: string) => `whatsapp/${tenantId}/${mediaRowId}`;

/** Downloads, scans and keeps the files waiting in one company. The download happens outside the database transaction; each result is written on its own. Returns how many were kept. */
export async function fetchPendingMedia(db: Db, tenantId: string, d: MediaDeps): Promise<{ stored: number; refused: number; failed: number }> {
  const out = { stored: 0, refused: 0, failed: 0 };
  const rows = await withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT w.id, w.meta_media_id, w.tries, m.kind AS message_kind, c.id AS connection_id, c.phone_number_id, c.token_sealed, c.enabled, c.status AS line_status
       FROM wa_media w JOIN wa_message m ON m.id = w.message_id AND m.tenant_id = w.tenant_id JOIN wa_party p ON p.id = m.party_id AND p.tenant_id = m.tenant_id
       JOIN whatsapp_connection c ON c.id = p.connection_id AND c.tenant_id = p.tenant_id
      WHERE w.status = 'pending' AND w.tries < $1 ORDER BY w.created_at LIMIT 50`, [MEDIA_TRIES])).rows);
  for (const r of rows) {
    const set = (status: string, reason: string | null, more: Record<string, unknown> = {}) => withTenant(db, tenantId, (tx) => tx.query(
      `UPDATE wa_media SET status = $2, reason = $3, tries = tries + 1, kind = coalesce($4, kind), size = coalesce($5, size), sha256 = coalesce($6, sha256), scanned_by = coalesce($7, scanned_by), object_key = coalesce($8, object_key) WHERE id = $1 AND status = 'pending'`,
      [r.id, status, reason, more.kind ?? null, more.size ?? null, more.sha256 ?? null, more.scannedBy ?? null, more.key ?? null]));
    // a line switched off, or waiting for its sync with Meta (a new token, number or account): the file waits, and NO try is counted (a download is a GET and sends nothing; W3 4.5, 2nd review)
    if (!r.enabled || r.line_status === 'pending') continue;
    const access = lineAccess({ connectionId: r.connection_id, phoneNumberId: r.phone_number_id, tokenSealed: r.token_sealed, synced: r.line_status !== 'pending' });
    let got: { bytes: Uint8Array } | null = null;
    const cap = MEDIA_CAP_BYTES(r.message_kind);
    try { if (access) got = await d.source.fetch(access, r.meta_media_id, cap); } catch (e) {
      // over the cap (declared or while streaming): refused for good, never read whole and never tried again
      if (e instanceof MediaTooLarge) { await set('too_large', 'The file is too large to keep: ask the customer to send it by email.', { size: e.size }); out.refused++; continue; }
      got = null;
    }
    if (!got) {
      // tried again on the next passes; after the last try it is recorded as not fetched
      await withTenant(db, tenantId, (tx) => tx.query(`UPDATE wa_media SET tries = tries + 1, status = CASE WHEN tries + 1 >= $2 THEN 'fetch_failed' ELSE status END, reason = CASE WHEN tries + 1 >= $2 THEN 'The file could not be downloaded from WhatsApp.' ELSE reason END WHERE id = $1`, [r.id, MEDIA_TRIES]));
      out.failed++; continue;
    }
    const bytes = got.bytes;
    if (bytes.length > cap) { await set('too_large', 'The file is too large to keep: ask the customer to send it by email.', { size: bytes.length }); out.refused++; continue; }
    const kind = mediaKindOf(bytes), digest = sha(bytes);
    // the malware scan before anything is kept or shown, fail closed (the scanner the partner-reply files pass)
    let scan: Awaited<ReturnType<MediaScanner['scan']>> | null = null;
    try { scan = d.scanner ? await d.scanner.scan(bytes) : null; } catch { scan = null; }
    if (!scan) { await set('scan_failed', 'The file could not be checked for malware, so it is not kept or shown.', { kind, size: bytes.length, sha256: digest }); out.refused++; continue; }
    if (!scan.clean) {
      await set('refused_malware', 'The malware scan refused this file, so it is not kept or shown.', { kind, size: bytes.length, sha256: digest, scannedBy: `${d.scanner!.id}: ${scan.signature ?? 'infected'}`.slice(0, 100) });
      await withTenant(db, tenantId, (tx) => audit(tx, { actor: 'system:whatsapp', action: 'whatsapp.media_refused', entity: 'wa_media', entityId: r.id, data: { sha256: digest } }));
      out.refused++; continue;
    }
    if (!d.store || !(d.store instanceof SealedObjectStore || d.store.sealed === true)) { await set('not_stored', 'File storage is not available, so the file was not kept.', { kind, size: bytes.length, sha256: digest, scannedBy: `${d.scanner!.id}: ${scan.result}` }); out.failed++; continue; }
    const key = mediaKey(tenantId, r.id);
    // the key is on the row BEFORE the object is written: whatever happens next (a failed write, a crash), the purge finds the object by its row, so none is ever left without one (W3 review 4.3)
    await withTenant(db, tenantId, (tx) => tx.query(`UPDATE wa_media SET object_key = $2 WHERE id = $1 AND status = 'pending'`, [r.id, key]));
    try { await d.store.put(key, bytes, 'application/octet-stream'); }   // the sealed store seals it (round 5.2)
    catch { await set('not_stored', 'File storage is not available, so the file was not kept.', { kind, size: bytes.length, sha256: digest }); out.failed++; continue; }
    await set('stored', null, { kind, size: bytes.length, sha256: digest, scannedBy: `${d.scanner!.id}: ${scan.result}`.slice(0, 100), key });
    out.stored++;
  }
  return out;
}

/** Every company's waiting files; one failing never stops the others. */
export async function fetchPendingMediaAll(db: Db, d: MediaDeps): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) { try { n += (await fetchPendingMedia(db, t, d)).stored; } catch (e) { console.error(`[worker] WhatsApp files for a company failed: ${e instanceof Error ? e.message : 'failed'}`); } }
  return n;
}

/** A kept file's bytes: opened by the sealed store, checked against the checksum taken at download. Null when it is not kept (refused, not stored, deleted, expired). */
export async function openMedia(tx: Tx, store: MediaStore, mediaRowId: string): Promise<{ bytes: Uint8Array; kind: string; messageKind: string; partyId: string; rfqId: string | null } | null> {
  const r = (await tx.query(`SELECT w.*, m.kind AS message_kind, m.party_id, m.rfq_id FROM wa_media w JOIN wa_message m ON m.id = w.message_id AND m.tenant_id = w.tenant_id WHERE w.id = $1`, [mediaRowId])).rows[0];
  if (!r || r.status !== 'stored' || !r.object_key) return null;
  const bytes = await store.get(r.object_key);
  if (sha(bytes) !== r.sha256) return null;
  return { bytes, kind: r.kind, messageKind: r.message_kind, partyId: r.party_id, rfqId: r.rfq_id ?? null };
}
