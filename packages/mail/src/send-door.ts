import { ForbiddenMailboxWrite } from './google.ts';
import { findSentFolder, openImap, type ImapOptions } from './imap.ts';
import { imapEndpoint, imapLogin, smtpEndpoint, type ImapMailboxRow } from './imap-sync.ts';
import { smtpProblem, smtpTransport } from './smtp.ts';

/**
 * Sending from an IMAP/SMTP mailbox. Exported only as '@marsa/mail/send' (not from the package index),
 * and imported only by the "Send now" route (apps/api/src/send.ts): nothing the worker or the draft
 * generator can reach sends. apps/api/test/no-auto-send.unit.test.ts checks this.
 */

export type SentCopy = 'saved' | 'off' | 'failed' | 'no_folder';

export class ImapSender {
  constructor(private readonly mb: ImapMailboxRow, private readonly opts: ImapOptions = {}) {
    if (mb.provider !== 'imap' || !mb.send_allowed) throw new ForbiddenMailboxWrite('this mailbox has not allowed sending');
  }

  /** Hands one message to the SMTP server. From must be the mailbox address. Called only after a person pressed Send. */
  async sendRaw(rfc822: Uint8Array, envelope: { from: string; to: string[] }): Promise<void> {
    if (envelope.from !== this.mb.address) throw new ForbiddenMailboxWrite('From must be the mailbox address');
    const tr = await smtpTransport(smtpEndpoint(this.mb), imapLogin(this.mb), this.opts);
    try {
      const info = await tr.sendMail({ envelope, raw: Buffer.from(rfc822) });
      if (!info.accepted?.length) throw new Error('no recipient accepted');
    } catch (e) {
      throw smtpProblem(e);
    } finally {
      tr.close();
    }
  }

  /** "Save a copy in Sent" (per mailbox, default on): APPEND to the \Sent folder, marked read. Never fails the send. */
  async saveSentCopy(rfc822: Uint8Array): Promise<SentCopy> {
    if (!this.mb.save_sent_copy) return 'off';
    try {
      const c = await openImap(imapEndpoint(this.mb), imapLogin(this.mb), { ...this.opts, mayAppend: true });
      try {
        const folder = this.mb.sent_folder ?? findSentFolder(await c.list());
        if (!folder) return 'no_folder';
        await c.appendTo(folder, ['\\Seen'], rfc822);
        return 'saved';
      } finally {
        await c.logout();
      }
    } catch {
      return 'failed';
    }
  }
}
