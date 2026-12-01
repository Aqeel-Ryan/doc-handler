import { addParticipant } from '@marsa/access';
import { withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { ingestUpload, UploadRejected, type Deps } from '@marsa/module-consistency';
import { fromAuthenticationFailed, hashMessageId, normaliseAddress, type MailAttachment, type ParsedMail } from './parse.ts';

/**
 * Linking a mail to shipments, and what follows from a link. Rules, in order:
 *   1. reply chain: In-Reply-To / References names a mail already linked (or a message MARSA sent);
 *   2. a reference we hold for a shipment (our reference, B/L, booking, container numbers) appears in
 *      the subject, the body or an attachment's name or text;
 *   3. a person links it (manual drop on a shipment, or the Unmatched list).
 * Bodies are scanned in memory and never stored. Every function here is idempotent.
 *
 * Runs tenant-wide: callers (the API after its own visibility check, or the mail worker) never run it
 * inside a viewer, so references on every shipment of the company are considered.
 */

export interface Link { shipmentId: string; rule: 'reply' | 'reference' | 'manual'; ref: string | null }

export interface AttachmentOutcome { filename: string; mime_type: string; size: number; outcome: 'added' | 'already_on_shipment' | 'skipped_inline' | 'skipped_small_image' | 'skipped_type' | 'skipped_cap' | 'rejected' | 'unreadable'; document_id?: string; shipment_id?: string }

const ACCEPTED = /\.(pdf|png|jpe?g|tiff?)$/i;
const SMALL_IMAGE_BYTES = 10 * 1024;
const MIN_REF = 5;

export function messageKey(m: ParsedMail): string {
  return m.messageId ?? `<no-id:${m.from ?? ''}:${m.date?.toISOString() ?? ''}:${m.subject}>`;
}

/** Attachments worth reading: no inline images, no tiny images (logos, signatures), only types the upload path accepts. */
export function attachmentFilter(a: MailAttachment): AttachmentOutcome['outcome'] | null {
  if (a.inline && a.mimeType.startsWith('image/')) return 'skipped_inline';
  if (a.mimeType.startsWith('image/') && a.bytes.length < SMALL_IMAGE_BYTES) return 'skipped_small_image';
  if (!ACCEPTED.test(a.filename)) return 'skipped_type';
  return null;
}

/** References the company holds, per active shipment: our reference, the reference of a job on it, booking, B/L and container numbers. */
async function heldReferences(tx: Tx): Promise<Map<string, Set<string>>> {
  const rows = (await tx.query(
    `SELECT s.id, upper(s.reference) AS ref FROM shipment s WHERE s.archived_at IS NULL
     UNION SELECT s.id, upper(j.reference) FROM job j JOIN shipment s ON s.id = j.shipment_id WHERE s.archived_at IS NULL
     UNION SELECT s.id, upper(s.booking_no) FROM shipment s WHERE s.archived_at IS NULL AND s.booking_no IS NOT NULL
     UNION SELECT s.id, upper(s.bl_no) FROM shipment s WHERE s.archived_at IS NULL AND s.bl_no IS NOT NULL
     UNION SELECT d.shipment_id, upper(regexp_replace(f.value_raw, '\\s', '', 'g'))
       FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
       JOIN shipment s ON s.id = d.shipment_id
       WHERE s.archived_at IS NULL AND f.superseded_at IS NULL AND f.value_raw IS NOT NULL
         AND (f.path IN ('refs.booking_no', 'refs.bl_no') OR f.path LIKE 'cargo.containers[%].number')`)).rows;
  const byRef = new Map<string, Set<string>>();
  for (const r of rows) {
    const ref = String(r.ref ?? '').trim();
    if (ref.length < MIN_REF) continue;
    (byRef.get(ref) ?? byRef.set(ref, new Set()).get(ref)!).add(r.id);
  }
  return byRef;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Shipments this mail belongs to by rules 1 and 2 (no writes). */
export async function findLinks(tx: Tx, m: ParsedMail): Promise<Link[]> {
  const chain = [...m.inReplyTo, ...m.references].map(hashMessageId);
  if (chain.length) {
    const viaMail = (await tx.query(
      `SELECT DISTINCT l.shipment_id FROM mail_message mm JOIN mail_link l ON l.mail_id = mm.id WHERE mm.message_id_hash = ANY($1)`, [chain])).rows;
    const viaSent = (await tx.query(`SELECT DISTINCT shipment_id FROM outbound_message WHERE rfc_message_id_hash = ANY($1)`, [chain])).rows;
    // A conversation the Sales flow linked to a job: its shipment file, once there is one.
    const viaJob = (await tx.query(`SELECT DISTINCT j.shipment_id FROM job_mail jm JOIN job j ON j.tenant_id = jm.tenant_id AND j.id = jm.job_id WHERE jm.message_id_hash = ANY($1) AND j.shipment_id IS NOT NULL`, [chain])).rows;
    const ids = [...new Set([...viaMail, ...viaSent, ...viaJob].map((r) => r.shipment_id as string))];
    if (ids.length) return ids.map((shipmentId) => ({ shipmentId, rule: 'reply' as const, ref: null }));
  }
  const text = [m.subject, m.bodyText, ...m.attachments.map((a) => a.filename),
    ...m.attachments.filter((a) => a.mimeType.startsWith('text/') && a.bytes.length < 200_000).map((a) => new TextDecoder().decode(a.bytes))].join('\n').toUpperCase();
  const compact = text.replace(/[\s-]/g, '');
  const found = new Map<string, string>();
  for (const [ref, ships] of await heldReferences(tx)) {
    const container = /^[A-Z]{4}\d{7}$/.test(ref);
    // Whole references only: "MRS-12" does not match inside "MRS-12-B" or "XMRS-12".
    const hit = new RegExp(`(?<![A-Z0-9])(?<![A-Z0-9][-/])${escape(ref)}(?![A-Z0-9])(?![-/][A-Z0-9])`).test(text) || (container && compact.includes(ref));
    if (hit) for (const s of ships) if (!found.has(s)) found.set(s, ref);
  }
  return [...found].map(([shipmentId, ref]) => ({ shipmentId, rule: 'reference' as const, ref }));
}

export interface IngestOptions {
  tenantId: string;
  actor: string;                         // user:<id> for a manual drop, service:mail-worker for a mailbox
  source: 'google' | 'imap' | 'microsoft' | 'eml' | 'msg';
  mailboxId?: string | null;
  mailboxOwnerId?: string | null;
  providerId?: string | null;
  threadKey?: string | null;
  manualShipmentId?: string | null;      // rule 3
  attachmentBudget?: number;             // remaining daily cap; undefined = no cap (manual drop)
}

export interface IngestResult {
  linked: Link[];
  unmatched: boolean;
  alreadyKnown: boolean;
  attachments: AttachmentOutcome[];
  peopleAdded: Array<{ shipmentId: string; userId: string; source: 'email' | 'mailbox' }>;
  mailId: string | null;
}

export async function ingestMail(deps: Deps, m: ParsedMail, o: IngestOptions): Promise<IngestResult> {
  const key = messageKey(m);
  const hash = hashMessageId(key);
  const planned = await withTenant(deps.db, o.tenantId, async (tx) => {
    const existing = (await tx.query(`SELECT id FROM mail_message WHERE message_id_hash = $1`, [hash])).rows[0];
    const links: Link[] = o.manualShipmentId ? [{ shipmentId: o.manualShipmentId, rule: 'manual', ref: null }] : await findLinks(tx, m);
    if (!links.length) {
      if (o.mailboxId) {
        await tx.query(`INSERT INTO mail_unmatched (tenant_id, mailbox_id, message_id_hash) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING`, [o.mailboxId, hash]);
      }
      return { mailId: existing?.id ?? null, links, fresh: [] as Link[], alreadyKnown: !!existing };
    }
    let mailId: string = existing?.id;
    if (!mailId) {
      mailId = (await tx.query(
        `INSERT INTO mail_message (tenant_id, mailbox_id, source, message_id, message_id_hash, provider_id, thread_key, from_addr, to_addrs, cc_addrs,
           sent_at, subject, in_reply_to, attachments, from_auth_failed, created_by)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
        [o.mailboxId ?? null, o.source, m.messageId, hash, o.providerId ?? null, o.threadKey ?? null, m.from, m.to, m.cc, m.date, m.subject.slice(0, 500),
          [...m.inReplyTo, ...m.references], JSON.stringify(m.attachments.map((a) => ({ filename: a.filename, mime_type: a.mimeType, size: a.bytes.length }))),
          fromAuthenticationFailed(m.authenticationResults), o.actor])).rows[0].id;
      if (o.mailboxId) await tx.query(`DELETE FROM mail_unmatched WHERE mailbox_id = $1 AND message_id_hash = $2`, [o.mailboxId, hash]);
    }
    const fresh: Link[] = [];
    for (const l of links) {
      const r = await tx.query(
        `INSERT INTO mail_link (mail_id, tenant_id, shipment_id, rule, matched_ref, linked_by) VALUES ($1, app_current_tenant(), $2, $3, $4, $5)
         ON CONFLICT (mail_id, shipment_id) DO NOTHING RETURNING shipment_id`, [mailId, l.shipmentId, l.rule, l.ref, o.actor]);
      if (r.rowCount) {
        fresh.push(l);
        await audit(tx, {
          actor: o.actor, action: 'mail.linked', entity: 'shipment', entityId: l.shipmentId,
          data: { subject: m.subject.slice(0, 200), from: m.from, date: m.date, rule: l.rule, matched_ref: l.ref, mail_id: mailId },
        });
      }
    }
    return { mailId, links, fresh, alreadyKnown: !!existing };
  });

  const result: IngestResult = { linked: planned.links, unmatched: !planned.links.length, alreadyKnown: planned.alreadyKnown, attachments: [], peopleAdded: [], mailId: planned.mailId };
  if (!planned.fresh.length) return result;

  // Attachments go through the normal upload path, exactly like a manual upload, tagged source=email.
  let budget = o.attachmentBudget ?? Number.POSITIVE_INFINITY;
  for (const l of planned.fresh) {
    for (const a of m.attachments) {
      const base = { filename: a.filename, mime_type: a.mimeType, size: a.bytes.length, shipment_id: l.shipmentId };
      const skip = attachmentFilter(a);
      if (skip) { result.attachments.push({ ...base, outcome: skip }); continue; }
      if (budget <= 0) { result.attachments.push({ ...base, outcome: 'skipped_cap' }); continue; }
      try {
        const up = await ingestUpload(deps, {
          tenantId: o.tenantId, shipmentId: l.shipmentId, filename: a.filename, bytes: a.bytes, actor: o.actor, source: 'email',
          skipIfOnShipment: true, envelopeMessageId: `mail:${hash}:${l.shipmentId}:${a.filename}:${a.bytes.length}`,
        });
        budget--;
        result.attachments.push({ ...base, outcome: up.sameShipment ? 'already_on_shipment' : 'added', document_id: up.documentId });
      } catch (e) {
        // One unreadable attachment (wrong type, malware, corrupt PDF…) must not block the mail or the mailbox.
        result.attachments.push({ ...base, outcome: e instanceof UploadRejected && e.code !== 'unreadable' ? 'rejected' : 'unreadable' });
      }
    }
  }

  // People: the mailbox owner, and team members whose VERIFIED address is in From (if it passed), To or Cc.
  await withTenant(deps.db, o.tenantId, async (tx) => {
    const authFailed = fromAuthenticationFailed(m.authenticationResults);
    const headers: Array<[string, string]> = [
      ...(!authFailed && m.from ? [['from', m.from] as [string, string]] : []),
      ...m.to.map((a) => ['to', a] as [string, string]), ...m.cc.map((a) => ['cc', a] as [string, string]),
    ];
    const addresses = [...new Set(headers.map(([, a]) => normaliseAddress(a)).filter(Boolean) as string[])];
    // Same tenant only (row-level security), verified and active only. External addresses never match and are never stored as people.
    const users = addresses.length ? (await tx.query(
      `SELECT id, email FROM app_user WHERE email = ANY($1) AND email_verified_at IS NOT NULL AND status = 'active'`, [addresses])).rows : [];
    const evidenceBase = { message_id_hash: hash, date: m.date };
    for (const l of planned.fresh) {
      if (o.mailboxOwnerId) {
        const r = await addParticipant(tx, { shipmentId: l.shipmentId, userId: o.mailboxOwnerId, source: 'mailbox', actor: o.actor, evidence: { ...evidenceBase, header: 'mailbox' }, respectRemoval: true });
        if (r.added) result.peopleAdded.push({ shipmentId: l.shipmentId, userId: o.mailboxOwnerId, source: 'mailbox' });
      }
      for (const u of users) {
        const header = headers.find(([, a]) => normaliseAddress(a) === u.email)![0];
        const r = await addParticipant(tx, { shipmentId: l.shipmentId, userId: u.id, source: 'email', actor: o.actor, evidence: { ...evidenceBase, header }, respectRemoval: true });
        if (r.added) result.peopleAdded.push({ shipmentId: l.shipmentId, userId: u.id, source: 'email' });
      }
    }
    if (planned.mailId) {
      await tx.query(`UPDATE mail_message SET attachments = $2 WHERE id = $1`, [planned.mailId, JSON.stringify(result.attachments.map(({ shipment_id: _s, ...a }) => a))]);
    }
  });
  return result;
}
