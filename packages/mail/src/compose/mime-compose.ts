import { checkPatch, firstDraft } from './build.ts';
import { applyFooter, type FooterContext, type FooterDraftKind } from './footer.ts';
import { buildFirstMime, checkRoom, draftMime, parseDraft, toDraft, type DraftContent } from './mime-draft.ts';
import { attachmentIndex } from '../inbox/mime.ts';
import { ComposeGone, ComposeInvalid, type ComposeDraft, type ComposePort, type DraftPatch, type StartArgs } from './types.ts';

/**
 * Where a MIME draft lives: the provider's Drafts. `create` and `replace` return the draft's id (a replace changes it on Gmail and IMAP); `fetch` refuses anything that is not a draft
 * (ComposeGone when it is not there); `sendDraft` consumes the draft (ComposeGone when it was already consumed).
 */
export interface MimeStore {
  create(raw: Uint8Array, threadId: string | null): Promise<string>;
  fetch(id: string): Promise<{ raw: Uint8Array; threadId: string | null }>;
  replace(id: string, raw: Uint8Array, threadId: string | null): Promise<string>;
  remove(id: string): Promise<void>;
  sendDraft(id: string, raw: Uint8Array): Promise<void>;
}

/** Gmail and IMAP: the whole draft is one MIME message, so every change is read, changed and written back. */
export class MimeCompose implements ComposePort {
  constructor(readonly provider: 'google' | 'imap', readonly mailboxId: string, readonly address: string, private readonly store: MimeStore, private readonly userId: string, private readonly footer: FooterContext = {}) {}

  private async load(id: string): Promise<{ c: DraftContent; threadId: string | null }> {
    const { raw, threadId } = await this.store.fetch(id);
    return { c: await parseDraft(raw), threadId };
  }

  private kindOf(a: StartArgs): FooterDraftKind { return a.kind === 'new' ? 'plain.new' : a.kind === 'reply' ? 'plain.reply' : a.kind === 'replyAll' ? 'plain.replyAll' : 'plain.forward'; }

  async get(id: string): Promise<ComposeDraft> {
    const { c, threadId } = await this.load(id);
    return toDraft(id, this.mailboxId, this.address, c, threadId);
  }

  async start(a: StartArgs): Promise<ComposeDraft> {
    if (a.kind === 'new') {
      const parts = await applyFooter(this.kindOf(a), this.userId, { text: a.initial?.text ?? '', html: a.initial?.html ?? '', inline: [] }, this.footer);
      const content: DraftContent = { to: [], cc: [], bcc: [], subject: '', html: parts.html, text: parts.text, messageId: null, inReplyTo: null, references: [], files: parts.inline.map((i) => ({ name: i.name, type: i.type, bytes: i.bytes, inline: true, contentId: i.contentId })) };
      const mime = draftMime(this.address, content);
      const id = await this.store.create(mime.bytes, null);
      return toDraft(id, this.mailboxId, this.address, { ...content, messageId: mime.messageId }, null);
    }
    const first = firstDraft(a, this.address);
    const parts = await applyFooter(this.kindOf(a), this.userId, { text: first.text, html: first.html, inline: [] }, this.footer);
    const built = await buildFirstMime({ from: this.address, first, parts, source: a.kind === 'forward' ? a.source : null });
    // the thread id of Gmail exists only inside the mailbox that owns it: a reply to a mail of another mailbox is threaded by its headers alone
    const threadId = a.source.sameMailbox ? a.source.message.threadId : null;
    const id = await this.store.create(built.bytes, threadId);
    return toDraft(id, this.mailboxId, this.address, built.content, threadId);
  }

  private async write(id: string, c: DraftContent, threadId: string | null): Promise<ComposeDraft> {
    const mime = draftMime(this.address, c);
    const next = await this.store.replace(id, mime.bytes, threadId);
    return toDraft(next, this.mailboxId, this.address, { ...c, messageId: mime.messageId }, threadId);
  }

  async save(id: string, patch: DraftPatch): Promise<ComposeDraft> {
    const { c, threadId } = await this.load(id);
    const p = checkPatch(patch);
    return this.write(id, { ...c, ...(p.to ? { to: p.to } : {}), ...(p.cc ? { cc: p.cc } : {}), ...(p.bcc ? { bcc: p.bcc } : {}), ...(p.subject !== undefined ? { subject: p.subject } : {}), ...(p.body ?? {}) }, threadId);
  }

  async addAttachment(id: string, f: { name: string; type: string; bytes: Uint8Array }): Promise<ComposeDraft> {
    const { c, threadId } = await this.load(id);
    checkRoom(c, f);
    return this.write(id, { ...c, files: [...c.files, { name: f.name, type: f.type, bytes: f.bytes, inline: false, contentId: null }] }, threadId);
  }

  async removeAttachment(id: string, attachmentId: string): Promise<ComposeDraft> {
    const { c, threadId } = await this.load(id);
    const i = attachmentIndex(attachmentId);
    if (i === null || !c.files[i]) throw new ComposeGone('no such file');
    return this.write(id, { ...c, files: c.files.filter((_f, k) => k !== i) }, threadId);
  }

  async remove(id: string): Promise<void> { await this.store.fetch(id); await this.store.remove(id); }

  async sendDraft(id: string): Promise<void> {
    const { raw } = await this.store.fetch(id);
    const c = await parseDraft(raw);
    if (!c.to.length && !c.cc.length && !c.bcc.length) throw new ComposeInvalid('no_recipient', 'Add an address to send this to.');
    await this.store.sendDraft(id, raw);
  }
}
