import { ForbiddenMailboxWrite, ReconnectNeeded, type Tokens } from './google.ts';
import { freshMicrosoftTokens, MICROSOFT_SEND_SCOPE, type MicrosoftConfig } from './microsoft.ts';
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


/**
 * Sending from an Outlook / Microsoft 365 mailbox through Graph. Two POSTs, to the configured Graph host only: create the
 * message from the MIME we built (so From, Message-ID and attachments are exactly what the person saw), then send it.
 * The id Graph gives the created message is the one replies will name, so replies are matched. Needs the separate Mail.Send
 * consent; without it nothing is sent. Called only after a person pressed Send.
 */
export class OutlookSender {
  constructor(private readonly cfg: MicrosoftConfig, private tokens: Tokens, private readonly onTokens: (t: Tokens) => Promise<void>) {
    if (!tokens.scope.split(/\s+/).includes(MICROSOFT_SEND_SCOPE)) throw new ForbiddenMailboxWrite('this mailbox has not allowed sending');
  }

  private async post(path: string, body: string, contentType: string): Promise<Response> {
    this.tokens = await freshMicrosoftTokens(this.cfg, this.tokens, this.onTokens);
    const url = `${this.cfg.apiBase}${path}`;
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${this.tokens.access_token}`, 'content-type': contentType }, body });
    if (r.status === 401 || r.status === 403) throw new ReconnectNeeded(`Graph refused ${r.status}`);
    if (!r.ok) throw new Error(`Graph POST ${path} ${r.status}`);
    return r;
  }

  /** Returns the internet message id and conversation id Graph recorded. Called only after a person pressed Send. */
  async sendRaw(rfc822: Uint8Array): Promise<{ id: string; internetMessageId: string | null; conversationId: string | null }> {
    const created = await this.post('/v1.0/me/messages', Buffer.from(rfc822).toString('base64'), 'text/plain');
    const m = await created.json() as { id: string; internetMessageId?: string; conversationId?: string };
    await this.post(`/v1.0/me/messages/${encodeURIComponent(m.id)}/send`, '', 'application/json');
    return { id: m.id, internetMessageId: m.internetMessageId ?? null, conversationId: m.conversationId ?? null };
  }
}
