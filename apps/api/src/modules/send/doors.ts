import { withTenant, type Db } from '@spot/db';
import { decryptTokens, encryptTokens, Gmail, googleConfig, microsoftConfig, parseEml, type ImapMailboxRow } from '@spot/mail';
import { ImapSender, OutlookSender } from '@spot/mail/send';
import { MemoryObjectStore, type ObjectStore } from '@spot/storage';
import { sealedObjectStore } from '@spot/kernel';
import type { Deps } from '../../common/deps.ts';

/**
 * Which door a mailbox sends through. This file builds the doors; it never calls one (the one call site is send.controller.ts).
 * With E2E_FAKE_SEND=1 (and NODE_ENV not production) every mailbox gets the FAKE door: it keeps the mail in memory for GET /__e2e/outbox and talks to no server. The browser
 * tests and the API tests use it; nothing else ever does.
 */
export type Door =
  | { kind: 'sample' }   // round 7.5: a sample company's mailbox. There is nothing to call: the Send route does the whole flow on screen and nothing leaves.
  | { kind: 'fake'; sender: FakeSender }
  | { kind: 'imap'; sender: ImapSender }
  | { kind: 'microsoft'; sender: OutlookSender }
  | { kind: 'google'; sender: Gmail };

export interface FakeMail {
  id: string; at: string; from: string; to: string[]; cc: string[]; subject: string; text: string; /** The HTML part: every mail goes as text plus HTML (multipart/alternative). */ html: string | null; messageId: string | null; inReplyTo: string[];
  attachments: Array<{ filename: string; mimeType: string; size: number; base64: string }>;
}
export const fakeOutbox: { mails: FakeMail[]; /** The next send fails with this text (tests). */ failNext: string | null } = { mails: [], failNext: null };
export const fakeSendEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_SEND === '1' && env.NODE_ENV !== 'production';

/** Records the mail it is given; refuses once when fakeOutbox.failNext is set. */
export class FakeSender {
  async sendRaw(_grant: unknown, rfc822: Uint8Array, envelope?: { from: string; to: string[] }): Promise<{ id: string; internetMessageId: string | null }> {
    if (fakeOutbox.failNext) { const why = fakeOutbox.failNext; fakeOutbox.failNext = null; throw new Error(why); }
    const p = await parseEml(rfc822);
    fakeOutbox.mails.push({
      id: `fake-${fakeOutbox.mails.length + 1}`, at: new Date().toISOString(), from: envelope?.from ?? p.from ?? '', to: p.to, cc: p.cc, subject: p.subject, text: p.bodyText, html: p.bodyHtml ?? null, messageId: p.messageId, inReplyTo: p.inReplyTo,
      attachments: p.attachments.map((a) => ({ filename: a.filename, mimeType: a.mimeType, size: a.bytes.length, base64: Buffer.from(a.bytes).toString('base64') })),
    });
    return { id: `fake-${fakeOutbox.mails.length}`, internetMessageId: p.messageId };
  }
}

export class DoorUnavailable extends Error {}

/** The door for a mailbox row. Refreshed tokens are saved back on the mailbox. */
export function openDoor(db: Db, tenantId: string, mb: Record<string, any>): Door {
  if (mb.provider === 'sample') return { kind: 'sample' };   // before everything else: not even the browser tests' outbox sees a sample company's mail
  if (fakeSendEnabled()) return { kind: 'fake', sender: new FakeSender() };
  const save = async (t: Parameters<typeof encryptTokens>[0]) => { await withTenant(db, tenantId, (tx) => tx.query(`UPDATE mailbox SET token_ciphertext = $2, updated_at = now() WHERE id = $1`, [mb.id, encryptTokens(t, mb.id)])); };
  if (mb.provider === 'imap') return { kind: 'imap', sender: new ImapSender(mb as ImapMailboxRow) };
  if (mb.provider === 'microsoft') {
    const cfg = microsoftConfig();
    if (!cfg || !mb.token_ciphertext) throw new DoorUnavailable('Sending through Microsoft is not set up on this server.');
    return { kind: 'microsoft', sender: new OutlookSender(cfg, decryptTokens(mb.token_ciphertext, mb.id), save) };
  }
  const cfg = googleConfig();
  if (!cfg || !mb.token_ciphertext) throw new DoorUnavailable('Sending through Google is not set up on this server.');
  return { kind: 'google', sender: new Gmail(cfg, decryptTokens(mb.token_ciphertext, mb.id), save) };
}

/** Where quotation PDFs are kept: the configured store; with the fake door and no store (the browser-test stack) an in-memory one, so the test needs no S3. */
let memory: ObjectStore | null = null;
export function storeFor(deps: Pick<Deps, 'files'>): ObjectStore | null {
  if (deps.files) return deps.files.store;
  return fakeSendEnabled() ? (memory ??= sealedObjectStore(new MemoryObjectStore())) : null;   // sealed like every stored file (round 5.2)
}
