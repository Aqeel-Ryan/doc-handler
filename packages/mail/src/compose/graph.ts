import { htmlToText } from '../html.ts';
import { ManageDenied } from '../google.ts';
import type { ComposeGrant } from '../grant.ts';
import { GraphHttpError, type Outlook } from '../microsoft.ts';
import { sanitizeMailHtml } from '../html-sanitize.ts';
import { normaliseAddress } from '../parse.ts';
import { checkPatch, firstDraft, forwardSubject, replyRecipients, replySubject } from './build.ts';
import { applyFooter, type FooterContext, type FooterDraftKind } from './footer.ts';
import { buildFirstMime } from './mime-draft.ts';
import { ComposeGone, ComposeInvalid, LIMIT, type ComposeDraft, type ComposePort, type DraftPatch, type StartArgs } from './types.ts';

/**
 * Drafts and sending through Microsoft Graph, in the person's OWN mailbox (Mail.ReadWrite, Mail.Send). Calls (learn.microsoft.com/graph/api/..., checked 5 Dec 2026):
 *   a new draft            POST /me/messages                                (message-post: creates a draft)
 *   reply / reply all / forward of a mail in the SAME mailbox   POST /me/messages/{id}/createReply | createReplyAll | createForward  (a draft, quoted original in it; a forward copies the attachments server-side)
 *   a reply to a mail of ANOTHER mailbox (the common one)       POST /me/messages with the MIME (In-Reply-To and References set by us): Graph cannot reply to a message it does not hold
 *   change a draft         PATCH /me/messages/{id}                          (subject, body, recipients only)
 *   a file                 POST /me/messages/{id}/attachments (3 MB or less), else .../attachments/createUploadSession and PUT in pieces; DELETE .../attachments/{aid}
 *   discard                DELETE /me/messages/{id}
 *   send                   POST /me/messages/{id}/send                      (message-send: sends the draft; it leaves Drafts, so a second call finds nothing: 404 = already sent)
 * Every call is through Outlook.compose (microsoft.ts), which refuses anything outside this list and needs a ComposeGrant a person's click made.
 * The read-state rule (DECISION 31): createReply has been seen to mark the SOURCE read (a Q&A report of May 2026, not in the docs); the source's state is read first and put back if it changed. The
 * original is never marked answered by us (Outlook does that itself when the draft is sent).
 */
const CHUNK = 327_680 * 12;   // an upload piece must be a multiple of 320 KiB
const INLINE_MAX = 3 * 1024 * 1024;
const enc = (id: string) => encodeURIComponent(id);
const rcpt = (xs: string[]) => xs.map((address) => ({ emailAddress: { address } }));
const addrs = (xs: any): string[] => (Array.isArray(xs) ? xs : []).map((r) => normaliseAddress(r?.emailAddress?.address)).filter((a): a is string => !!a);
const headerVal = (list: any, name: string): string | null => (Array.isArray(list) ? list : []).find((h) => String(h?.name).toLowerCase() === name)?.value ?? null;
const ids = (v: string | null) => (v ? [...v.matchAll(/<[^<>\s]+>/g)].map((m) => m[0]) : []);

export class GraphCompose implements ComposePort {
  readonly provider = 'microsoft' as const;
  constructor(private readonly o: Outlook, readonly mailboxId: string, readonly address: string, private readonly grant: ComposeGrant, private readonly userId: string, private readonly footer: FooterContext = {}) {}

  private call(method: 'POST' | 'PATCH' | 'DELETE', path: string, json?: unknown): Promise<any> { return this.o.compose(this.grant, { method, path, json }); }

  /** The draft as it is now. A message that is not a draft is never touched by this port. */
  async get(id: string): Promise<ComposeDraft> {
    const q = new URLSearchParams({ $select: 'id,subject,body,toRecipients,ccRecipients,bccRecipients,conversationId,internetMessageId,isDraft,internetMessageHeaders', $expand: 'attachments($select=id,name,contentType,size,isInline,contentId)' });
    const m = await this.o.readJson(`/v1.0/me/messages/${enc(id)}?${q}`).catch((e) => { if (e instanceof GraphHttpError && e.status === 404) throw new ComposeGone('no such draft'); throw e; });
    if (!m.isDraft) throw new ComposeInvalid('bad_id', 'That is not a draft.');
    const html = m.body?.contentType === 'html' ? sanitizeMailHtml(String(m.body.content ?? '')) : '';
    const text = m.body?.contentType === 'html' ? htmlToText(html) : String(m.body?.content ?? '');
    const atts = (Array.isArray(m.attachments) ? m.attachments : []).map((a: any) => ({ id: String(a.id), name: String(a.name ?? 'attachment'), type: String(a.contentType ?? 'application/octet-stream'), size: Number(a.size ?? 0), inline: !!a.isInline }));
    return {
      id: String(m.id), mailboxId: this.mailboxId, from: this.address, to: addrs(m.toRecipients), cc: addrs(m.ccRecipients), bcc: addrs(m.bccRecipients), subject: String(m.subject ?? ''),
      html: html || (text ? `<div dir="auto">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</div>` : ''), text, attachments: atts, attachmentBytes: atts.filter((a: { inline: boolean }) => !a.inline).reduce((n: number, a: { size: number }) => n + a.size, 0),   // an inline picture (the footer's logo) is not one of the person's files
      inReplyTo: ids(headerVal(m.internetMessageHeaders, 'in-reply-to'))[0] ?? null, references: ids(headerVal(m.internetMessageHeaders, 'references')), threadId: m.conversationId ? String(m.conversationId) : null,
      messageIdHeader: m.internetMessageId ? String(m.internetMessageId) : null,
    };
  }

  private kindOf(a: StartArgs): FooterDraftKind { return a.kind === 'new' ? 'plain.new' : a.kind === 'reply' ? 'plain.reply' : a.kind === 'replyAll' ? 'plain.replyAll' : 'plain.forward'; }

  async start(a: StartArgs): Promise<ComposeDraft> {
    if (a.kind === 'new') {
      const parts = await applyFooter(this.kindOf(a), this.userId, { text: a.initial?.text ?? '', html: a.initial?.html ?? '', inline: [] }, this.footer);
      const made = await this.call('POST', '/v1.0/me/messages', { subject: '', body: { contentType: 'html', content: parts.html }, toRecipients: [] });
      await this.addInline(String(made.id), parts.inline);
      return this.get(String(made.id));
    }
    if (!a.source.sameMailbox) {
      // another mailbox's mail (the common mailbox): Graph cannot reply to a message it does not hold, so the draft is made from MIME with the thread headers set
      const first = firstDraft(a, this.address);
      const parts = await applyFooter(this.kindOf(a), this.userId, { text: first.text, html: first.html, inline: [] }, this.footer);
      const mime = await buildFirstMime({ from: this.address, first, parts, source: a.kind === 'forward' ? a.source : null });
      const created = await this.o.compose(this.grant, { method: 'POST', path: '/v1.0/me/messages', mimeBase64: Buffer.from(mime.bytes).toString('base64') });
      return this.get(String(created.id));
    }
    const verb = a.kind === 'reply' ? 'createReply' : a.kind === 'replyAll' ? 'createReplyAll' : 'createForward';
    const wasUnread = a.source.message.read === false;
    const made = await this.call('POST', `/v1.0/me/messages/${enc(a.source.id)}/${verb}`, {});
    if (wasUnread) await this.restoreUnread(a.source.id);
    const id = String(made.id);
    const m = a.source.message;
    const plan = a.kind === 'forward' ? { to: [] as string[], cc: [] as string[] } : replyRecipients(a.kind, m, { own: this.address, common: a.commonAddress, fromCommon: a.source.fromCommon, ccCommon: a.ccCommon });
    const patch: Record<string, unknown> = { subject: a.kind === 'forward' ? forwardSubject(m.subject) : replySubject(m.subject) };
    if (a.kind !== 'forward') { patch.toRecipients = rcpt(plan.to); patch.ccRecipients = rcpt(plan.cc); }
    const html = made.body?.contentType === 'html' ? String(made.body.content ?? '') : '';
    const parts = await applyFooter(this.kindOf(a), this.userId, { text: htmlToText(html), html, inline: [] }, this.footer);
    if (parts.html !== html) patch.body = { contentType: 'html', content: parts.html };
    await this.call('PATCH', `/v1.0/me/messages/${enc(id)}`, patch);
    await this.addInline(id, parts.inline);
    return this.get(id);
  }

  /** The footer's logo (and any other cid picture the body uses) goes in as an INLINE attachment with its Content-ID, so the HTML's cid: reference is inside the mail (Graph: fileAttachment with isInline and contentId). */
  private async addInline(id: string, inline: Array<{ contentId: string; type: string; name: string; bytes: Uint8Array }>): Promise<void> {
    for (const i of inline) await this.call('POST', `/v1.0/me/messages/${enc(id)}/attachments`, { '@odata.type': '#microsoft.graph.fileAttachment', name: i.name, contentType: i.type, contentBytes: Buffer.from(i.bytes).toString('base64'), isInline: true, contentId: i.contentId });
  }

  /** Puts the source back to unread when createReply may have changed it (see the class comment): one PATCH of isRead only, sent only for a mail that was unread. Best effort: a failure never fails the draft. */
  private async restoreUnread(sourceId: string): Promise<void> {
    await this.call('PATCH', `/v1.0/me/messages/${enc(sourceId)}`, { isRead: false }).catch(() => undefined);
  }

  async save(id: string, patch: DraftPatch): Promise<ComposeDraft> {
    await this.get(id);   // refuses anything that is not a draft
    const p = checkPatch(patch);
    const json: Record<string, unknown> = {};
    if (p.subject !== undefined) json.subject = p.subject;
    if (p.to) json.toRecipients = rcpt(p.to);
    if (p.cc) json.ccRecipients = rcpt(p.cc);
    if (p.bcc) json.bccRecipients = rcpt(p.bcc);
    if (p.body) json.body = { contentType: 'html', content: p.body.html };
    if (Object.keys(json).length) await this.call('PATCH', `/v1.0/me/messages/${enc(id)}`, json);
    return this.get(id);
  }

  async addAttachment(id: string, f: { name: string; type: string; bytes: Uint8Array }): Promise<ComposeDraft> {
    const cur = await this.get(id);
    if (f.bytes.length > LIMIT.fileBytes) throw new ComposeInvalid('too_big', 'That file is larger than 20 MB.');
    if (cur.attachmentBytes + f.bytes.length > LIMIT.totalBytes) throw new ComposeInvalid('too_big', 'The files together would be larger than 25 MB.');
    if (f.bytes.length <= INLINE_MAX) {
      await this.call('POST', `/v1.0/me/messages/${enc(id)}/attachments`, { '@odata.type': '#microsoft.graph.fileAttachment', name: f.name, contentType: f.type, contentBytes: Buffer.from(f.bytes).toString('base64') });
    } else {
      const s = await this.call('POST', `/v1.0/me/messages/${enc(id)}/attachments/createUploadSession`, { AttachmentItem: { attachmentType: 'file', name: f.name, size: f.bytes.length, contentType: f.type } });
      const url = String(s?.uploadUrl ?? '');
      if (!url) throw new ManageDenied('Graph gave no upload address');
      for (let from = 0; from < f.bytes.length; from += CHUNK) {
        const to = Math.min(from + CHUNK, f.bytes.length) - 1;
        await this.o.composeUploadChunk(this.grant, url, f.bytes.subarray(from, to + 1), { from, to, total: f.bytes.length });
      }
    }
    return this.get(id);
  }

  async removeAttachment(id: string, attachmentId: string): Promise<ComposeDraft> {
    await this.get(id);
    await this.call('DELETE', `/v1.0/me/messages/${enc(id)}/attachments/${enc(attachmentId)}`).catch((e) => { if (e instanceof GraphHttpError && e.status === 404) throw new ComposeGone('no such file'); throw e; });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    await this.call('DELETE', `/v1.0/me/messages/${enc(id)}`).catch((e) => { if (e instanceof GraphHttpError && e.status === 404) throw new ComposeGone('no such draft'); throw e; });
  }

  async sendDraft(id: string): Promise<void> {
    await this.get(id);   // a draft only (and a missing one is ComposeGone: already sent)
    await this.call('POST', `/v1.0/me/messages/${enc(id)}/send`).catch((e) => { if (e instanceof GraphHttpError && e.status === 404) throw new ComposeGone('the draft is gone'); throw e; });
  }
}
