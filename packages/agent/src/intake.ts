/**
 * Files forwarded to the chat (WHATSAPP-USE-CASES, must have 2): a PDF or a photo goes through the same reading and
 * checking as an upload on the web.
 *
 *   arrival   the bytes are read through the MediaSource, stored once in object storage at the key an upload uses,
 *             with an ingest_envelope row (source whatsapp), and held in chat_intake. Files within 60 seconds of
 *             each other are one batch (channels' batchKeyFor). The same content forwarded again is not held twice.
 *   settle    once the batch has been quiet for BATCH_QUIET_MS: one acknowledgement per batch. The shipment comes from
 *             a reference in a caption, or one typed in the batch; each file is filed through ingestUpload (source
 *             whatsapp, the held envelope reused). With no reference: one list of the person's 5 most recent
 *             shipments plus "File it later on the web". A file that joins an acknowledged batch follows it: filed
 *             on the same shipment with one short line, or waiting with the list (never a second list).
 *
 * A caption and a document's text are never instructions: the caption is only searched for a shipment reference,
 * and nothing here sends to anyone outside the company (rule 4). Shipments are looked up under the person's own
 * visibility, so a reference they may not see is no reference at all.
 */
import { createHash } from 'node:crypto';
import {
  BATCH_WINDOW_MS, batchFiles, batchKeyFor, fileIntake, holdFile, intakeById, latestIntake, markUnfiled, MAX_MEDIA_BYTES, rejectIntake, sameFileOnChannel,
  MediaTooLarge, type ChannelKind, type ChatIntakeRow, type InboundContent, type IntakeState, type MediaSource, type OutboundMessage, type PersonChannelRow,
} from '@marsa/channels';
import { viewer, withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { ingestUpload, UploadRejected, type Deps } from '@marsa/module-consistency';

/** The acknowledgement waits until no file has arrived for this long, so it can count the whole batch. */
export const BATCH_QUIET_MS = 3_000;
/** How many recent shipments the list offers, before "File it later on the web". */
export const RECENT_SHIPMENTS = 5;

// ───────────────────────── pure: what a file is ─────────────────────────

const DOCUMENT_EXT: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.tif': 'image/tiff', '.tiff': 'image/tiff' };
const DOCUMENT_MIME: Record<string, string> = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/tiff': '.tif' };
const SHEET_EXT = new Set(['.xlsx', '.xls', '.xlsm', '.csv', '.ods']);
const SHEET_MIME: Record<string, string> = {
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx', 'application/vnd.ms-excel': '.xls',
  'application/vnd.ms-excel.sheet.macroenabled.12': '.xlsm', 'text/csv': '.csv', 'application/vnd.oasis.opendocument.spreadsheet': '.ods',
};

export type FileKind =
  | { kind: 'document'; ext: string; mime: string }
  | { kind: 'spreadsheet'; ext: string; mime: string }
  | { kind: 'other' };

const extOf = (name: string | null) => (name && /\.[a-z0-9]{1,5}$/i.exec(name)?.[0]?.toLowerCase()) || null;

/** PDFs and photos are read; spreadsheets are stored for the web (not read anywhere yet); anything else is not kept. */
export function fileKind(filename: string | null, mimeType: string | null): FileKind {
  const ext = extOf(filename);
  const mime = mimeType?.toLowerCase().split(';')[0]?.trim() ?? null;
  if (ext && DOCUMENT_EXT[ext]) return { kind: 'document', ext: ext === '.jpeg' ? '.jpg' : ext === '.tiff' ? '.tif' : ext, mime: DOCUMENT_EXT[ext]! };
  if (ext && SHEET_EXT.has(ext)) return { kind: 'spreadsheet', ext, mime: mime ?? 'application/octet-stream' };
  if (!ext || ext === '.bin') {
    if (mime && DOCUMENT_MIME[mime]) return { kind: 'document', ext: DOCUMENT_MIME[mime]!, mime: DOCUMENT_EXT[DOCUMENT_MIME[mime]!]! };
    if (mime && SHEET_MIME[mime]) return { kind: 'spreadsheet', ext: SHEET_MIME[mime]!, mime };
  }
  return { kind: 'other' };
}

/** The name a file is kept under: its own when it has the right ending, else one made from its content ("photo-1a2b3c4d.jpg"). */
export function storedName(filename: string | null, kind: Exclude<FileKind, { kind: 'other' }>, sha256: string): string {
  const name = filename?.trim().replace(/[\\/]/g, '_') || null;
  if (name && extOf(name) && fileKind(name, null).kind === kind.kind) return name;
  if (name) return `${name}${kind.ext}`;
  return `${kind.mime.startsWith('image/') ? 'photo' : kind.kind === 'spreadsheet' ? 'spreadsheet' : 'document'}-${sha256.slice(0, 8)}${kind.ext}`;
}

const REF = /\b([a-z]{2,6}-\d{2,8})\b/gi;
/**
 * Shipment references in a caption or a typed message, upper-cased, first seen first. Only references: whatever else
 * the text says ("send the B/L to …") is never read as an instruction.
 */
export function referencesIn(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...new Set([...text.matchAll(REF)].map((m) => m[1]!.toUpperCase()))];
}

// ───────────────────────── pure: list rows ─────────────────────────

export const INTAKE_ID = /^intake:(batch:[0-9a-f-]{36}):([0-9a-f-]{36}|later)$/;
export const intakeRowId = (batchKey: string, shipmentId: string | 'later') => `intake:${batchKey}:${shipmentId}`;
export const LATER_TITLE = 'File it later on the web';

// ───────────────────────── pure: when a batch is answered ─────────────────────────

export interface BatchView {
  files: { id: string }[];
  /** File ids already counted in an acknowledgement. */
  announced: Set<string>;
  /** The batch's first acknowledgement has gone (a filing line or the list). */
  acked: boolean;
  /** The shipment the batch was filed on, if it has one. */
  target: string | null;
  /** The person chose "File it later on the web". */
  later: boolean;
  /** The list went out and has not been answered. */
  listed: boolean;
  /** No file has arrived for BATCH_QUIET_MS (or a typed reference settles it now). */
  quiet: boolean;
}

export type SettleStep = { do: 'nothing' } | { do: 'wait' } | { do: 'first' } | { do: 'more'; to: 'shipment' | 'later' };

/**
 * What settling a batch does now. One acknowledgement per batch: the first goes once the batch is quiet; a file that
 * joins later is filed where the batch went with one short line, or waits with the list (never a second list).
 */
export function settleStep(b: BatchView): SettleStep {
  if (!b.files.some((f) => !b.announced.has(f.id))) return { do: 'nothing' };
  if (!b.quiet) return { do: 'wait' };
  if (b.target) return { do: 'more', to: 'shipment' };
  if (b.later) return { do: 'more', to: 'later' };
  if (b.listed) return { do: 'wait' };
  // Not answered yet, or answered with nothing to file (only duplicates or spreadsheets): answer what is new.
  return { do: 'first' };
}

// ───────────────────────── pure: what the chat says ─────────────────────────

export const NOT_A_FILE = 'Only files and photos are read here.';
export const NO_MEDIA = 'This file could not be fetched. Send it again.';
export const TOO_LARGE = 'This file is over 25 MB. Upload it on the web instead.';
/** The same sentence for the limit of the source the file came from (Telegram's is 20 MB). */
export const tooLarge = (maxBytes: number) => (maxBytes === MAX_MEDIA_BYTES ? TOO_LARGE : `This file is over ${Math.floor(maxBytes / 1024 / 1024)} MB. Upload it on the web instead.`);
/** The envelope's source and the provider-id prefix follow the channel: the simulator counts as WhatsApp (as before). */
export const envelopeSource = (kind: ChannelKind): 'whatsapp' | 'telegram' => (kind === 'telegram' ? 'telegram' : 'whatsapp');
export const notReadLine = (filename: string | null) => (filename ? `“${filename}” is not kept: only PDFs and photos are read.` : 'This file is not kept: only PDFs and photos are read.');
/** A spreadsheet: stored for the web, not read anywhere yet. Starts with the reference when a caption gave one. */
export const spreadsheetLine = (filename: string, reference: string | null = null) =>
  `${reference ? `${reference} · ` : ''}“${filename}” is stored for the web; spreadsheets aren't read yet.`;

export type RefusedCode = UploadRejected['code'];
/** A file that could not be filed, in one sentence (no reference: it follows the line that has it). */
export function refusedSentence(filename: string, code: RefusedCode): string {
  if (code === 'page_limit') return `“${filename}” has too many pages for the chat. Upload it on the web.`;
  if (code === 'malware') return `“${filename}” failed the safety check and was not kept.`;
  if (code === 'too_large') return `“${filename}” is over 25 MB. Upload it on the web.`;
  if (code === 'extension') return `“${filename}” is not kept: only PDFs and photos are read.`;
  return `“${filename}” could not be opened. Send a clearer photo or a PDF.`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface AckCounts {
  /** Files in this acknowledgement, duplicates and spreadsheets included. */
  received: number;
  /** Documents filed and now being read. */
  reading: number;
  duplicates: number;
  spreadsheets: string[];
  refused: { filename: string; code: RefusedCode }[];
}

function extras(c: AckCounts): string[] {
  const out: string[] = [];
  if (c.duplicates) out.push(`${c.duplicates === 1 ? '1 was' : `${c.duplicates} were`} already received and ${c.duplicates === 1 ? 'is' : 'are'} kept once.`);
  if (c.spreadsheets.length === 1) out.push(`“${c.spreadsheets[0]}” is stored for the web; spreadsheets aren't read yet.`);
  else if (c.spreadsheets.length > 1) out.push(`${c.spreadsheets.length} spreadsheets are stored for the web; spreadsheets aren't read yet.`);
  for (const r of c.refused.slice(0, 2)) out.push(refusedSentence(r.filename, r.code));
  if (c.refused.length > 2) out.push(`${c.refused.length - 2} more could not be opened.`);
  return out;
}

const reading = (c: AckCounts) => (!c.reading ? '' : c.reading === c.received ? ` Reading ${c.received === 1 ? 'it' : 'them'}.` : ` Reading ${c.reading}.`);

/** The batch's acknowledgement once it is filed: "MRS-4448 · Received 3 files. Reading them." */
export const filedAck = (reference: string, c: AckCounts) =>
  [`${reference} · Received ${plural(c.received, 'file')}.${reading(c)}`, ...extras(c)].join(' ');

/** A file that joins a filed batch: "MRS-4448 · Received 1 more file." */
export const moreAck = (reference: string, c: AckCounts) => [`${reference} · Received ${c.received} more file${c.received === 1 ? '' : 's'}.`, ...extras(c)].join(' ');

/** A file that joins a batch left for the web. */
export const moreLaterAck = (c: AckCounts) =>
  [`Received ${c.received} more file${c.received === 1 ? '' : 's'}, kept on the web's unfiled list.`, ...extras(c)].join(' ');

/** The acknowledgement when nothing in the batch is left to file (only duplicates or spreadsheets). */
export const nothingToFileAck = (reference: string | null, c: AckCounts) =>
  [`${reference ? `${reference} · ` : ''}Received ${plural(c.received, 'file')}.`, ...extras(c)].join(' ');

/** No reference: the one list, with the person's recent shipments and "File it later on the web". */
export function shipmentList(batchKey: string, c: AckCounts, shipments: { id: string; reference: string }[]): OutboundMessage {
  const ask = `Received ${plural(c.received, 'file')}. Which shipment ${c.received === 1 ? 'is it' : 'are they'} for?`;
  return {
    type: 'list', text: [ask, ...extras(c)].join(' '), button: 'Choose shipment',
    rows: [
      ...shipments.slice(0, RECENT_SHIPMENTS).map((s) => ({ id: intakeRowId(batchKey, s.id), title: s.reference.slice(0, 24) })),
      { id: intakeRowId(batchKey, 'later'), title: LATER_TITLE },
    ],
  };
}

/** After a pick from the list (or a typed reference while the list waits). */
export const pickedAck = (reference: string, c: AckCounts) =>
  [`${reference} · Filing ${plural(c.received, 'file')}.${reading(c)}`, ...extras(c)].join(' ');
export const laterAck = (n: number) => `${plural(n, 'file')} ${n === 1 ? 'is' : 'are'} on the web's unfiled list. File ${n === 1 ? 'it' : 'them'} from there.`;
/** "File it later on the web": the ack with a button to the web's unfiled list (the path web's test pins). */
export const UNFILED_PATH = '/mail/unfiled';
export const unfiledLink = (n: number, webOrigin: string): OutboundMessage =>
  ({ type: 'link', text: laterAck(n), label: 'Unfiled files', url: `${webOrigin.replace(/\/$/, '')}${UNFILED_PATH}` });
export const alreadyFiled = (reference: string) => `${reference} · These files are already filed here.`;
export const ALREADY_LATER = 'These files are already on the web\'s unfiled list.';
export const SHIPMENT_GONE = 'That shipment is no longer here.';

// ───────────────────────── arrival ─────────────────────────

export interface IntakeWho { tenantId: string; ch: PersonChannelRow; userId: string; scope: 'all' | 'assigned' }

type FileContent = Extract<InboundContent, { type: 'file' }>;
const text = (t: string): OutboundMessage => ({ type: 'text', text: t });
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/**
 * A forwarded file arrives: read it through the MediaSource, store it once, write its envelope, hold it in its batch.
 * Returns a reply only when the file is not held (not a PDF, photo or spreadsheet; no media; too large). Otherwise
 * the batch's acknowledgement follows from settleBatch.
 */
export async function receiveFile(deps: Deps, who: IntakeWho, msg: { providerMessageId: string; at: Date; content: FileContent }, opts: { media?: MediaSource | null; now: Date }):
Promise<{ reply: OutboundMessage | null; batchKey: string | null }> {
  const c = msg.content;
  if (fileKind(c.filename, c.mimeType).kind === 'other') return { reply: text(notReadLine(c.filename)), batchKey: null };
  if (!opts.media) return { reply: text(NO_MEDIA), batchKey: null };
  let got: { bytes: Uint8Array; mimeType: string | null };
  try { got = await opts.media.fetch(c.mediaId); } catch (e) {
    return { reply: text(e instanceof MediaTooLarge ? tooLarge(e.maxBytes) : NO_MEDIA), batchKey: null };
  }
  const limit = opts.media.maxBytes ?? MAX_MEDIA_BYTES;
  if (got.bytes.length > limit) return { reply: text(tooLarge(limit)), batchKey: null };
  const kind = fileKind(c.filename, c.mimeType ?? got.mimeType);
  if (kind.kind === 'other') return { reply: text(notReadLine(c.filename)), batchKey: null };

  const sha = sha256(got.bytes);
  const filename = storedName(c.filename, kind, sha);
  // The key ingestUpload uses for these bytes, so filing later stores nothing twice.
  const objectKey = `tenants/${who.tenantId}/raw/${sha}${kind.ext}`;
  const actor = `user:${who.userId}`;

  return withTenant(deps.db, who.tenantId, async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat-intake:${who.ch.id}`]);
    const dup = await sameFileOnChannel(tx, who.ch.id, sha);
    const { versionId } = await deps.store.put(objectKey, got.bytes, kind.mime);
    let envelopeId: string | null = null;
    if (!dup) {
      const providerId = `${envelopeSource(who.ch.kind)}:${who.ch.kind}:${msg.providerMessageId}`;
      envelopeId = (await tx.query(
        `INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key, received_by)
         VALUES (app_current_tenant(), $4, $1, $2, $3) ON CONFLICT (tenant_id, provider_message_id) DO NOTHING RETURNING id`,
        [providerId, objectKey, actor, envelopeSource(who.ch.kind)])).rows[0]?.id
        ?? (await tx.query(`SELECT id FROM ingest_envelope WHERE provider_message_id = $1`, [providerId])).rows[0]?.id ?? null;
    }
    const last = await latestIntake(tx, who.ch.id);
    const batchKey = batchKeyFor(last ? { batch_key: last.batch_key, received_at: new Date(last.received_at) } : null, msg.at);
    const { row, fresh } = await holdFile(tx, {
      channelId: who.ch.id, providerMessageId: msg.providerMessageId, envelopeId, objectKey, objectVersionId: versionId,
      filename, mimeType: kind.mime, sizeBytes: got.bytes.length, sha256: sha, caption: c.caption, batchKey, receivedAt: msg.at,
    });
    if (fresh && dup && dup.id !== row.id) await rejectIntake(tx, row.id, `duplicate of ${dup.id}`, opts.now);
    else if (fresh && kind.kind === 'spreadsheet') await markUnfiled(tx, row.id, opts.now);
    return { reply: null, batchKey: row.batch_key };
  });
}

// ───────────────────────── settling a batch ─────────────────────────

interface Markers { announced: Set<string>; acked: boolean; target: string | null; later: boolean; decided: boolean; listed: boolean }

async function markers(tx: Tx, batchKey: string): Promise<Markers> {
  const rows = (await tx.query(
    `SELECT action, data FROM audit_entry WHERE entity = 'chat_batch' AND entity_id = $1 AND action IN ('chat.batch_acknowledged', 'chat.batch_decided')
     ORDER BY at, id`, [batchKey])).rows as { action: string; data: { file_ids?: string[]; shipment_id?: string | null; list?: boolean } }[];
  const m: Markers = { announced: new Set(), acked: false, target: null, later: false, decided: false, listed: false };
  for (const r of rows) {
    for (const id of r.data.file_ids ?? []) m.announced.add(id);
    if (r.action === 'chat.batch_acknowledged') { m.acked = true; if (r.data.shipment_id) m.target ??= r.data.shipment_id; if (r.data.list) m.listed = true; }
    if (r.action === 'chat.batch_decided') { m.decided = true; m.target = r.data.shipment_id ?? null; m.later = !r.data.shipment_id; m.listed = false; }
  }
  return m;
}

const mark = (tx: Tx, actor: string, batchKey: string, action: 'chat.batch_acknowledged' | 'chat.batch_decided', data: Record<string, unknown>) =>
  audit(tx, { actor, action, entity: 'chat_batch', entityId: batchKey, data });

const isSheet = (r: ChatIntakeRow) => fileKind(r.filename, r.mime_type).kind === 'spreadsheet';
const isDup = (r: ChatIntakeRow) => r.state === 'rejected' && (r.reject_reason ?? '').startsWith('duplicate of ');
const filable = (r: ChatIntakeRow) => r.state === 'held' && !isSheet(r);

async function shipmentByReference(tx: Tx, reference: string): Promise<{ id: string; reference: string } | null> {
  return ((await tx.query(`SELECT id, reference FROM shipment WHERE upper(reference) = $1 AND deleted_at IS NULL AND archived_at IS NULL`, [reference.toUpperCase()]))
    .rows[0] as { id: string; reference: string } | undefined) ?? null;
}
async function shipmentById(tx: Tx, id: string): Promise<{ id: string; reference: string } | null> {
  return ((await tx.query(`SELECT id, reference FROM shipment WHERE id = $1 AND deleted_at IS NULL AND archived_at IS NULL`, [id])).rows[0] as
    { id: string; reference: string } | undefined) ?? null;
}

/** The person's most recent shipments they can see: their own first, newest first. */
async function recentShipments(tx: Tx, userId: string): Promise<{ id: string; reference: string }[]> {
  return (await tx.query(
    `SELECT s.id, s.reference FROM shipment s WHERE s.deleted_at IS NULL AND s.archived_at IS NULL AND NOT s.is_retrospective
     ORDER BY EXISTS (SELECT 1 FROM shipment_participant p WHERE p.shipment_id = s.id AND p.user_id = $1) DESC, s.created_at DESC LIMIT $2`,
    [userId, RECENT_SHIPMENTS])).rows as { id: string; reference: string }[];
}

/** References typed by the person around the batch (from a minute before its first file), newest first. */
async function typedReferences(tx: Tx, channelId: string, since: Date): Promise<string[]> {
  const rows = (await tx.query(
    `SELECT body->>'text' AS t FROM channel_message WHERE person_channel_id = $1 AND direction = 'in' AND body->>'type' = 'text' AND created_at >= $2
     ORDER BY created_at DESC, id DESC LIMIT 20`, [channelId, since])).rows as { t: string | null }[];
  return rows.flatMap((r) => referencesIn(r.t));
}

/** Files each held document on the shipment through ingestUpload (the held envelope reused), then marks it filed. */
async function fileRows(deps: Deps, tx: Tx, who: IntakeWho, rows: ChatIntakeRow[], shipmentId: string, now: Date) {
  const actor = `user:${who.userId}`;
  let filed = 0;
  const documentIds = new Map<string, string>();
  const refused: AckCounts['refused'] = [];
  for (const row of rows) {
    const filename = row.filename ?? `document-${row.content_sha256.slice(0, 8)}.pdf`;
    try {
      const bytes = await deps.store.get(row.object_key, row.object_version_id);
      const r = await ingestUpload(deps, {
        tenantId: who.tenantId, shipmentId, filename, bytes, actor, source: envelopeSource(who.ch.kind),
        envelopeId: row.envelope_id, envelopeMessageId: row.envelope_id ? null : `${envelopeSource(who.ch.kind)}-file:${row.id}`,
      });
      await fileIntake(tx, row.id, { shipmentId, documentId: r.documentId, actor, now });
      documentIds.set(row.id, r.documentId);
      filed++;
    } catch (e) {
      if (!(e instanceof UploadRejected)) throw e;
      await rejectIntake(tx, row.id, `${e.code}: ${e.message}`, now);
      refused.push({ filename, code: e.code });
    }
  }
  return { filed, refused, documentIds };
}

const countsFor = (rows: ChatIntakeRow[], filed: number, refused: AckCounts['refused']): AckCounts => ({
  received: rows.length, reading: filed, duplicates: rows.filter(isDup).length,
  spreadsheets: rows.filter(isSheet).map((r) => r.filename ?? 'spreadsheet'), refused,
});

/**
 * Answers a batch once it is quiet (or at once, with a typed reference): the first acknowledgement, or one short line
 * for files that joined it later. Runs under the person's own visibility. Returns what to send; nothing when the
 * batch is not quiet yet, already answered, or waiting on its list.
 */
export async function settleBatch(deps: Deps, who: IntakeWho, batchKey: string, opts: { now: Date; quietMs?: number; typedRef?: string | null }): Promise<OutboundMessage[]> {
  const quietMs = opts.quietMs ?? BATCH_QUIET_MS;
  const actor = `user:${who.userId}`;
  return viewer.run({ userId: who.userId, scope: who.scope }, () => withTenant(deps.db, who.tenantId, async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat-intake:${who.ch.id}`]);
    const files = await batchFiles(tx, who.ch.id, batchKey);
    if (!files.length) return [];
    const m = await markers(tx, batchKey);
    const lastAt = Math.max(...files.map((f) => new Date(f.received_at).getTime()));
    const quiet = !!opts.typedRef || opts.now.getTime() - lastAt >= quietMs;
    const step = settleStep({ files, announced: m.announced, acked: m.acked, target: m.target, later: m.later, listed: m.listed, quiet });
    if (step.do === 'nothing' || step.do === 'wait') return [];
    const fresh = files.filter((f) => !m.announced.has(f.id));
    const ids = fresh.map((f) => f.id);

    if (step.do === 'more' && step.to === 'later') {
      for (const f of fresh.filter(filable)) await markUnfiled(tx, f.id, opts.now);
      await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: ids, shipment_id: null });
      return [text(moreLaterAck(countsFor(fresh, 0, [])))];
    }
    if (step.do === 'more') {
      const ship = await shipmentById(tx, m.target!);
      if (!ship) return [];
      const r = await fileRows(deps, tx, who, fresh.filter(filable), ship.id, opts.now);
      await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: ids, shipment_id: ship.id });
      return [text(moreAck(ship.reference, countsFor(fresh, r.filed, r.refused)))];
    }

    // The first acknowledgement: a reference typed now, in a caption, or typed around the batch.
    const firstAt = new Date(Math.min(...files.map((f) => new Date(f.received_at).getTime())) - BATCH_WINDOW_MS);
    const refs = [
      ...(opts.typedRef ? [opts.typedRef.toUpperCase()] : []),
      ...files.flatMap((f) => referencesIn(f.caption)),
      ...(await typedReferences(tx, who.ch.id, firstAt)),
    ];
    let ship: { id: string; reference: string } | null = null;
    for (const ref of [...new Set(refs)]) if ((ship = await shipmentByReference(tx, ref))) break;
    const toFile = fresh.filter(filable);
    if (ship) {
      const r = await fileRows(deps, tx, who, toFile, ship.id, opts.now);
      await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: ids, shipment_id: ship.id });
      const c = countsFor(fresh, r.filed, r.refused);
      const sheetOnly = fresh.length === 1 && isSheet(fresh[0]!);
      return [text(sheetOnly ? spreadsheetLine(fresh[0]!.filename ?? 'spreadsheet', ship.reference) : toFile.length ? filedAck(ship.reference, c) : nothingToFileAck(ship.reference, c))];
    }
    if (!toFile.length) {
      await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: ids, shipment_id: null });
      const sheetOnly = fresh.length === 1 && isSheet(fresh[0]!);
      return [text(sheetOnly ? spreadsheetLine(fresh[0]!.filename ?? 'spreadsheet') : nothingToFileAck(null, countsFor(fresh, 0, [])))];
    }
    await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: [], shipment_id: null, list: true });
    return [shipmentList(batchKey, countsFor(fresh, 0, []), await recentShipments(tx, who.userId))];
  }));
}

/**
 * The person picked a row on the batch's list (a shipment, or "File it later on the web"), or typed a reference while
 * the list waits. Files the batch's held documents there, or leaves them on the web's unfiled list. Once only.
 */
export async function decideBatch(deps: Deps, who: IntakeWho, batchKey: string, pick: { shipmentId: string } | { reference: string } | 'later', opts: { now: Date; webOrigin?: string }): Promise<OutboundMessage[]> {
  const actor = `user:${who.userId}`;
  return viewer.run({ userId: who.userId, scope: who.scope }, () => withTenant(deps.db, who.tenantId, async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat-intake:${who.ch.id}`]);
    const files = await batchFiles(tx, who.ch.id, batchKey);
    if (!files.length) return [text(SHIPMENT_GONE)];
    const m = await markers(tx, batchKey);
    if (m.decided) {
      const ship = m.target ? await shipmentById(tx, m.target) : null;
      return [text(ship ? alreadyFiled(ship.reference) : ALREADY_LATER)];
    }
    const held = files.filter(filable);
    if (pick === 'later') {
      for (const f of held) await markUnfiled(tx, f.id, opts.now);
      await mark(tx, actor, batchKey, 'chat.batch_decided', { shipment_id: null });
      await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: files.map((f) => f.id), shipment_id: null });
      return [opts.webOrigin ? unfiledLink(held.length, opts.webOrigin) : text(laterAck(held.length))];
    }
    const ship = 'shipmentId' in pick ? await shipmentById(tx, pick.shipmentId) : await shipmentByReference(tx, pick.reference);
    if (!ship) return [text('reference' in pick ? `${pick.reference.toUpperCase()}: no shipment with this reference.` : SHIPMENT_GONE)];
    const r = await fileRows(deps, tx, who, held, ship.id, opts.now);
    await mark(tx, actor, batchKey, 'chat.batch_decided', { shipment_id: ship.id });
    await mark(tx, actor, batchKey, 'chat.batch_acknowledged', { file_ids: files.map((f) => f.id), shipment_id: ship.id });
    return [text(pickedAck(ship.reference, countsFor(held, r.filed, r.refused)))];
  }));
}

/** The person's batch still within its minute, and where it stands: not answered yet, or waiting on its list. */
export async function openBatch(deps: Deps, who: IntakeWho, now: Date): Promise<{ batchKey: string; phase: 'unacked' | 'list' } | null> {
  return withTenant(deps.db, who.tenantId, async (tx) => {
    const last = await latestIntake(tx, who.ch.id);
    if (!last || now.getTime() - new Date(last.received_at).getTime() >= BATCH_WINDOW_MS) return null;
    const m = await markers(tx, last.batch_key);
    if (m.listed) return { batchKey: last.batch_key, phase: 'list' };
    if (!m.acked || (!m.target && !m.later && last.state === 'held')) return { batchKey: last.batch_key, phase: 'unacked' };
    return null;
  });
}

export type { IntakeState };

// ───────────────────────── filing one file from the web's unfiled list ─────────────────────────

/** Why one held or unfiled file cannot be filed. Codes stay distinct for the audit entry; the caller sees `message`. */
export type FileRefusalCode =
  | 'not_found' | 'not_yours' | 'already_filed' | 'rejected' | 'spreadsheet'
  | 'shipment_not_found' | 'shipment_not_visible' | 'unreadable';

export interface FileRefusal {
  refused: FileRefusalCode;
  /** What the caller shows: someone else's file reads as no file, an invisible shipment as no shipment. */
  message: string;
  /** For the API: 404 when nothing is there to see, 409 when the file has moved on, 422 when it cannot be read. */
  status: 404 | 409 | 422;
}

export const NO_FILE = 'That file is not here.';
export const NO_SHIPMENT_HERE = 'That shipment is not here.';

/** One refusal, with the message and status the caller may see. not_yours and the two shipment codes reveal nothing. */
export function fileRefusal(code: FileRefusalCode, detail?: string): FileRefusal {
  switch (code) {
    case 'not_found': case 'not_yours': return { refused: code, message: NO_FILE, status: 404 };
    case 'shipment_not_found': case 'shipment_not_visible': return { refused: code, message: NO_SHIPMENT_HERE, status: 404 };
    case 'already_filed': return { refused: code, message: 'That file is already filed on a shipment.', status: 409 };
    case 'rejected': return { refused: code, message: 'That file was not kept, so it cannot be filed.', status: 409 };
    case 'spreadsheet': return { refused: code, message: 'Spreadsheets are not read yet, so this one stays on the unfiled list.', status: 422 };
    case 'unreadable': return { refused: code, message: detail ?? 'That file could not be opened.', status: 422 };
  }
}

/**
 * Whether a file may be filed on a shipment, before anything is written. Pure. `ship` is the shipment as the person
 * sees it (null: none, or hidden from them; `exists` tells the two apart for the audit entry only).
 */
export function fileUnfiledRefusal(
  row: Pick<ChatIntakeRow, 'person_channel_id' | 'state' | 'filename' | 'mime_type'> | null,
  who: Pick<IntakeWho, 'ch'>,
  ship: { visible: boolean; exists: boolean },
): FileRefusal | null {
  if (!row) return fileRefusal('not_found');
  if (row.person_channel_id !== who.ch.id) return fileRefusal('not_yours');
  if (row.state === 'filed') return fileRefusal('already_filed');
  if (row.state === 'rejected') return fileRefusal('rejected');
  if (fileKind(row.filename, row.mime_type).kind === 'spreadsheet') return fileRefusal('spreadsheet');
  if (!ship.visible) return fileRefusal(ship.exists ? 'shipment_not_visible' : 'shipment_not_found');
  return null;
}

/** What fileUnfiled works through, inside one transaction; the default uses the database, tests pass their own. */
export interface FileOps {
  row(id: string): Promise<ChatIntakeRow | null>;
  /** The shipment as the person sees it, and (tenant-wide, for the audit entry only) whether it exists at all. */
  shipment(id: string): Promise<{ visible: { id: string; reference: string } | null; exists: boolean }>;
  file(row: ChatIntakeRow, shipmentId: string): Promise<{ documentId: string | null; refused: AckCounts['refused'] }>;
  audit(action: 'chat.intake_filed' | 'chat.intake_file_refused', intakeId: string, data: Record<string, unknown>): Promise<void>;
}
export type FileRunner = <T>(deps: Deps, who: IntakeWho, now: Date, fn: (ops: FileOps) => Promise<T>) => Promise<T>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The database runner: the person's viewer, one tenant transaction, the channel's intake lock. */
export const dbFileRunner: FileRunner = (deps, who, now, fn) =>
  viewer.run({ userId: who.userId, scope: who.scope }, () => withTenant(deps.db, who.tenantId, async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat-intake:${who.ch.id}`]);
    const actor = `user:${who.userId}`;
    return fn({
      row: (id) => (UUID_RE.test(id) ? intakeById(tx, id) : Promise.resolve(null)),
      shipment: async (id) => {
        if (!UUID_RE.test(id)) return { visible: null, exists: false };
        const visible = await shipmentById(tx, id);
        if (visible) return { visible, exists: true };
        // Tenant-wide, only to tell "hidden" from "missing" in the audit entry; the caller sees the same message.
        const exists = await withoutViewerTenant(deps, who.tenantId, id);
        return { visible: null, exists };
      },
      file: async (row, shipmentId) => {
        const r = await fileRows(deps, tx, who, [row], shipmentId, now);
        return { documentId: r.documentIds.get(row.id) ?? null, refused: r.refused };
      },
      audit: (action, intakeId, data) => audit(tx, { actor, action, entity: 'chat_intake', entityId: intakeId, data }),
    });
  }));

async function withoutViewerTenant(deps: Deps, tenantId: string, shipmentId: string): Promise<boolean> {
  return viewer.exit(() => withTenant(deps.db, tenantId, async (tx) =>
    !!(await tx.query(`SELECT 1 FROM shipment WHERE id = $1 AND deleted_at IS NULL AND archived_at IS NULL`, [shipmentId])).rowCount));
}

/**
 * Files one held or unfiled forwarded file on a shipment, from the web's unfiled list: the person's own forward only,
 * on a shipment they can see. Goes through ingestUpload (source whatsapp, the held envelope reused) and channels'
 * fileIntake, as the chat does. Every refusal is audited with its own code; the caller gets only what it may show.
 */
export async function fileUnfiled(
  deps: Deps, who: IntakeWho, intakeId: string, shipmentId: string, opts: { now: Date }, run: FileRunner = dbFileRunner,
): Promise<{ documentId: string } | FileRefusal> {
  return run(deps, who, opts.now, async (ops) => {
    const row = await ops.row(intakeId);
    // The file first: the shipment is looked up only for the person's own file that can still be filed.
    const early = fileUnfiledRefusal(row, who, { visible: true, exists: true });
    const ship = early ? { visible: null, exists: false } : await ops.shipment(shipmentId);
    const refusal = early ?? fileUnfiledRefusal(row, who, { visible: !!ship.visible, exists: ship.exists });
    if (refusal) {
      // Audited with its own code (an attempt on someone else's file included); a row that is not there has nothing to name.
      if (row) await ops.audit('chat.intake_file_refused', intakeId, { code: refusal.refused, shipment_id: shipmentId });
      return refusal;
    }
    const r = await ops.file(row!, ship.visible!.id);
    if (!r.documentId) {
      const why = r.refused[0];
      const out = fileRefusal('unreadable', why ? refusedSentence(why.filename, why.code) : undefined);
      await ops.audit('chat.intake_file_refused', intakeId, { code: out.refused, upload: why?.code ?? null, shipment_id: shipmentId });
      return out;
    }
    await ops.audit('chat.intake_filed', intakeId, { shipment_id: ship.visible!.id, document_id: r.documentId });
    return { documentId: r.documentId };
  });
}
