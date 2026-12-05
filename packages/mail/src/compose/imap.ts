import { imapEndpoint, imapLogin, type ImapMailboxRow } from '../imap-mailbox.ts';
import { findSentFolder, openImap, type Folder, type ImapClient, type ImapOptions } from '../imap.ts';
import { imapFolderId, imapMessageId } from '../inbox/imap.ts';
import { parseRawHeaders } from '../sync/item.ts';
import { ImapSender } from '../send-door.ts';
import type { ApprovalGrant } from '../grant.ts';
import type { MimeStore } from './mime-compose.ts';
import { ComposeGone, ComposeInvalid } from './types.ts';
import { parseDraft } from './mime-draft.ts';

/**
 * Drafts for an IMAP mailbox: a message in the Drafts folder with the \Draft flag. Save = APPEND (RFC 3501 6.3.11; the new UID comes back in APPENDUID, RFC 4315), change = APPEND the new copy then
 * delete the old one (UID STORE \Deleted + UID EXPUNGE of that one UID), discard = the delete. Send = SMTP, exactly as the mail door does (ImapSender: TLS required, From must be the mailbox address),
 * then a copy in Sent when the mailbox keeps one, then the draft is removed. IMAP has no atomic "send this draft", so AT MOST ONCE is held three ways: a lock in this process on the draft, a look in Sent
 * for the draft's own Message-ID before anything goes out (found = already sent, the draft is only tidied away), and the draft's removal right after. Nothing about the mail is kept by MARSA.
 * \Answered is NOT set on the original: the door does not allow it and the brief asks for it only if trivial and safe; the Sent copy carries In-Reply-To, which is what mail programs thread by.
 */
const inFlight = new Set<string>();

export const findDraftsFolder = (folders: Folder[]): string | null => {
  const ok = (f: Folder) => !f.flags.some((x) => /^\\(noselect|nonexistent)$/i.test(x));
  return (folders.find((f) => ok(f) && f.flags.some((x) => x.toLowerCase() === '\\drafts')) ?? folders.find((f) => ok(f) && /^drafts?$/i.test(f.name)))?.name ?? null;
};

/** The message with its Bcc header taken out (a Bcc recipient goes in the SMTP envelope, never in what the others read). */
export function withoutBcc(raw: Uint8Array): Uint8Array {
  const text = Buffer.from(raw).toString('latin1');
  const cut = text.search(/\r?\n\r?\n/);
  if (cut < 0) return raw;
  const head = text.slice(0, cut).replace(/(^|\r?\n)bcc:[^\r\n]*(\r?\n[ \t][^\r\n]*)*/gi, '$1').replace(/^\r?\n/, '');
  return Buffer.from(head + text.slice(cut), 'latin1');
}

export class ImapStore implements MimeStore {
  constructor(private readonly mb: ImapMailboxRow, private readonly opts: ImapOptions, readonly address: string, private readonly userId: string) {}

  private open(): Promise<ImapClient> { return openImap(imapEndpoint(this.mb), imapLogin(this.mb), { ...this.opts, mayAppend: true, mayManage: true }); }
  private async with<T>(f: (c: ImapClient, drafts: string) => Promise<T>): Promise<T> {
    const c = await this.open();
    try {
      const drafts = findDraftsFolder(await c.list());
      if (!drafts) throw new ComposeInvalid('bad_id', 'This mailbox has no Drafts folder.');
      return await f(c, drafts);
    } finally { await c.logout(); }
  }

  /** `<folder>.<UIDVALIDITY>.<UID>` of a draft: it must be in the Drafts folder, or it is not a draft. */
  private parse(id: string, drafts: string): { validity: string; uid: number } {
    const m = /^([A-Za-z0-9_-]{1,400})\.(\d{1,12})\.(\d{1,12})$/.exec(id);
    if (!m) throw new ComposeInvalid('bad_id', 'That is not a draft.');
    if (m[1] !== imapFolderId(drafts)) throw new ComposeInvalid('bad_id', 'That is not a draft.');
    return { validity: m[2]!, uid: Number(m[3]) };
  }

  private async append(c: ImapClient, drafts: string, raw: Uint8Array): Promise<string> {
    const r = await c.appendTo(drafts, ['\\Draft', '\\Seen'], raw);
    if (r) return imapMessageId(drafts, r.uidValidity, r.uid);
    // a server without UIDPLUS: find the copy by its Message-ID among the newest few
    const want = (await parseDraft(raw)).messageId;
    const box = await c.examine(drafts);
    const uids = await c.searchUids({ afterUid: Math.max(0, (box.uidNext ?? 1) - 21) });
    for (const row of (await c.fetchForList(uids, 200)).reverse()) {
      const h = row.header ? parseRawHeaders(row.header) : {};
      if (want && (h['message-id']?.[0] ?? '').trim() === want) return imapMessageId(drafts, box.uidValidity, row.uid);
    }
    throw new ComposeGone('the draft was saved but could not be found again');
  }

  private async deleteIn(c: ImapClient, drafts: string, p: { validity: string; uid: number }): Promise<void> {
    const box = await c.selectForWrite(drafts);
    if (box.uidValidity !== p.validity) throw new ComposeGone('the folder was renumbered');
    await c.deleteOne(p.uid);
  }

  async create(raw: Uint8Array): Promise<string> { return this.with((c, drafts) => this.append(c, drafts, raw)); }

  async fetch(id: string): Promise<{ raw: Uint8Array; threadId: string | null }> {
    return this.with(async (c, drafts) => {
      const p = this.parse(id, drafts);
      const box = await c.examine(drafts);
      if (box.uidValidity !== p.validity) throw new ComposeGone('the folder was renumbered');
      const got = (await c.fetch([p.uid], true))[0];
      if (!got?.body) throw new ComposeGone('no such draft');
      return { raw: got.body, threadId: null };
    });
  }

  async replace(id: string, raw: Uint8Array): Promise<string> {
    return this.with(async (c, drafts) => {
      const p = this.parse(id, drafts);
      const next = await this.append(c, drafts, raw);   // the new copy first: a failure after this leaves two drafts, never none
      await this.deleteIn(c, drafts, p);
      return next;
    });
  }

  async remove(id: string): Promise<void> {
    await this.with(async (c, drafts) => this.deleteIn(c, drafts, this.parse(id, drafts)));
  }

  async sendDraft(id: string, raw: Uint8Array): Promise<void> {
    if (inFlight.has(id)) throw new ComposeGone('this draft is being sent');
    inFlight.add(id);
    try {
      const c = await parseDraft(raw);
      const envelope = { from: this.address, to: [...new Set([...c.to, ...c.cc, ...c.bcc])] };
      // already sent? (a first click that sent, then could not remove the draft)
      if (c.messageId && (await this.sentHas(c.messageId))) {
        await this.remove(id).catch(() => undefined);
        throw new ComposeGone('already sent');
      }
      const sender = new ImapSender(this.mb, this.opts);
      const grant: ApprovalGrant = { kind: 'email', approvalId: `compose:${this.userId}` };
      const out = withoutBcc(raw);
      await sender.sendRaw(grant, out, envelope);
      await sender.saveSentCopy(out);
      await this.remove(id).catch(() => console.error('[compose] the mail was sent, but its draft could not be removed from Drafts'));
    } finally { inFlight.delete(id); }
  }

  private async sentHas(messageId: string): Promise<boolean> {
    const c = await openImap(imapEndpoint(this.mb), imapLogin(this.mb), this.opts);
    try {
      const sent = this.mb.sent_folder ?? findSentFolder(await c.list());
      if (!sent) return false;
      const box = await c.examine(sent).catch(() => null);
      return !!box && (await c.searchThread(messageId)).length > 0;
    } finally { await c.logout(); }
  }
}
