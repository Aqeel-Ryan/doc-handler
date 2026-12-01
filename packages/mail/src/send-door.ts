import { requireGrant, type ApprovalGrant } from '@marsa/kernel';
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
  async sendRaw(grant: ApprovalGrant, rfc822: Uint8Array, envelope: { from: string; to: string[] }): Promise<void> {
    requireGrant(grant, ['email', 'job_message']);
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
 * Sending from an Outlook / Microsoft 365 mailbox through Graph, with only the Mail.Send consent. One POST, to the configured Graph
 * host only: sendMail with the MIME we built (so From, Message-ID and attachments are exactly what the person saw). Graph answers
 * 202 with no body. (Creating a message first, POST /me/messages, would need Mail.ReadWrite, which MARSA does not ask for: with
 * Mail.Send alone that call is refused with 403, and treating that as "reconnect" made sending impossible.) The sent copy is then
 * looked up in Sent Items with Mail.Read, to learn the ids replies will name; if it cannot be found the message-id we wrote is used,
 * and the message is still reported as sent. Called only after a person pressed Send.
 */
export class OutlookSender {
  constructor(private readonly cfg: MicrosoftConfig, private tokens: Tokens, private readonly onTokens: (t: Tokens) => Promise<void>, private readonly lookup = { tries: 5, waitMs: 1500 }) {
    if (!tokens.scope.split(/\s+/).includes(MICROSOFT_SEND_SCOPE)) throw new ForbiddenMailboxWrite('this mailbox has not allowed sending');
  }

  private async access(): Promise<string> {
    this.tokens = await freshMicrosoftTokens(this.cfg, this.tokens, this.onTokens);
    return this.tokens.access_token;
  }

  private async post(path: string, body: string, contentType: string): Promise<Response> {
    const url = `${this.cfg.apiBase}${path}`;
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${await this.access()}`, 'content-type': contentType }, body });
    // 401: the sign-in is no longer accepted. 403: the consent was withdrawn, or an administrator's policy forbids sending.
    if (r.status === 401 || r.status === 403) throw new ReconnectNeeded(`Graph refused ${r.status} on ${path}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
    if (!r.ok) throw new Error(`Graph POST ${path} ${r.status}`);
    return r;
  }

  /** Finds the copy in Sent Items (needs Mail.Read, which every connected mailbox has). Never throws: the message is already sent. */
  private async findSent(messageId: string | null, subject: string | null): Promise<{ id: string; internetMessageId: string | null; conversationId: string | null } | null> {
    const q = (s: string) => s.replace(/'/g, "''");
    const filters = [messageId ? `internetMessageId eq '${q(messageId)}'` : null, subject ? `subject eq '${q(subject)}'` : null].filter(Boolean) as string[];
    for (let attempt = 0; attempt < this.lookup.tries; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, this.lookup.waitMs));
      for (const f of filters) {
        try {
          const url = `${this.cfg.apiBase}/v1.0/me/mailFolders/sentitems/messages?${new URLSearchParams({ $filter: f, $select: 'id,internetMessageId,conversationId', $top: '1', ...(f.startsWith('subject') ? { $orderby: 'sentDateTime desc' } : {}) })}`;
          const r = await fetch(url, { headers: { authorization: `Bearer ${await this.access()}` } });
          if (!r.ok) continue;
          const hit = ((await r.json()) as { value?: Array<{ id: string; internetMessageId?: string; conversationId?: string }> }).value?.[0];
          if (hit) return { id: hit.id, internetMessageId: hit.internetMessageId ?? null, conversationId: hit.conversationId ?? null };
        } catch { /* try again, then give up quietly */ }
      }
    }
    return null;
  }

  /**
   * The native reply-all on a message in this mailbox (POST /me/messages/{id}/replyAll, which needs only Mail.Send, unlike createReplyAll). The thread, its
   * References and the subject are Outlook's own. `to` and `cc` replace the default recipients so the stored CC list is exactly what the person approved.
   * English goes as the plain-text `comment`. Arabic and two-language replies pass `html`, the HTML form of the SAME approved text (renderEmailHtml of the body), sent as the `message.body`
   * with contentType "html": the docs of message: replyAll say to give "either a comment or the body property of the message parameter" (both is a 400), under Mail.Send alone. Graph then
   * carries one body (HTML), not a text and an HTML part.
   * Returns the copy found in Sent Items (its Message-ID and conversation id), or the id of the message answered when it cannot be found.
   */
  async replyAll(grant: ApprovalGrant, graphMessageId: string, a: { comment: string; html?: string; to: string[]; cc: string[]; conversationId: string | null; exclude?: string[] }): Promise<{ id: string; internetMessageId: string | null; conversationId: string | null }> {
    requireGrant(grant, ['email', 'job_message']);
    const rcpt = (xs: string[]) => xs.map((address) => ({ emailAddress: { address } }));
    const startedAt = Date.now() - 2000;
    await this.post(`/v1.0/me/messages/${encodeURIComponent(graphMessageId)}/replyAll`, JSON.stringify(a.html === undefined
      ? { message: { toRecipients: rcpt(a.to), ccRecipients: rcpt(a.cc) }, comment: a.comment }
      : { message: { toRecipients: rcpt(a.to), ccRecipients: rcpt(a.cc), body: { contentType: 'html', content: a.html } } }), 'application/json');
    for (let attempt = 0; attempt < this.lookup.tries && a.conversationId; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, this.lookup.waitMs));
      try {
        const url = `${this.cfg.apiBase}/v1.0/me/mailFolders/sentitems/messages?${new URLSearchParams({ $filter: `conversationId eq '${a.conversationId.replace(/'/g, "''")}'`, $select: 'id,internetMessageId,conversationId,sentDateTime', $top: '10' })}`;
        const r = await fetch(url, { headers: { authorization: `Bearer ${await this.access()}` } });
        if (!r.ok) continue;
        const hits = ((await r.json()) as { value?: Array<{ id: string; internetMessageId?: string; conversationId?: string; sentDateTime?: string }> }).value ?? [];
        const mine = hits.filter((h) => h.sentDateTime && Date.parse(h.sentDateTime) >= startedAt && !(a.exclude ?? []).includes(h.internetMessageId ?? '')).sort((x, y) => Date.parse(y.sentDateTime!) - Date.parse(x.sentDateTime!))[0];
        if (mine) return { id: mine.id, internetMessageId: mine.internetMessageId ?? null, conversationId: mine.conversationId ?? a.conversationId };
      } catch { /* try again, then give up quietly: the message is already sent */ }
    }
    return { id: graphMessageId, internetMessageId: null, conversationId: a.conversationId };
  }

  /** Returns the internet message id and conversation id Graph recorded. Called only after a person pressed Send. */
  async sendRaw(grant: ApprovalGrant, rfc822: Uint8Array): Promise<{ id: string; internetMessageId: string | null; conversationId: string | null }> {
    requireGrant(grant, ['email', 'job_message']);
    const head = Buffer.from(rfc822.subarray(0, 8192)).toString('utf8');
    const messageId = head.match(/^Message-ID:\s*(.+)$/im)?.[1]?.trim() ?? null;
    const subject = head.match(/^Subject:\s*(.+)$/im)?.[1]?.trim() ?? null;
    await this.post('/v1.0/me/sendMail', Buffer.from(rfc822).toString('base64'), 'text/plain');
    const sent = await this.findSent(messageId, subject && !/[=]\?/.test(subject) ? subject : null);
    return { id: sent?.id ?? messageId ?? '', internetMessageId: sent?.internetMessageId ?? messageId, conversationId: sent?.conversationId ?? null };
  }
}
