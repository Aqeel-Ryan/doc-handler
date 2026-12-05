import type { Gmail } from '../google.ts';
import { MailNotFound } from '../google.ts';
import type { ComposeGrant } from '../grant.ts';
import type { MimeStore } from './mime-compose.ts';
import { ComposeGone, ComposeInvalid } from './types.ts';

/**
 * Gmail drafts (developers.google.com/workspace/gmail/api/reference/rest/v1/users.drafts, checked 5 Dec 2026): create (POST), update (PUT), delete (DELETE), send (POST .../drafts/send), list and get (GET).
 * All four writes need gmail.modify (or gmail.compose), which "Allow managing mail" asks for. A draft's public id here is its MESSAGE id (what the Drafts label shows); Google's draft id is found
 * with drafts.list, and a message that is not in that list is not a draft: nothing else is ever updated, deleted or sent. drafts.send consumes the draft: a second call finds nothing (404) = already sent.
 */
const B64 = (raw: Uint8Array) => Buffer.from(raw).toString('base64url');

export class GmailStore implements MimeStore {
  constructor(private readonly g: Gmail, private readonly grant: ComposeGrant) {}

  /** Google's draft id for a message id, or ComposeGone. */
  private async draftIdOf(messageId: string): Promise<string> {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(messageId)) throw new ComposeInvalid('bad_id', 'That is not a draft.');
    let page: string | undefined;
    for (let i = 0; i < 10; i++) {
      const r = await this.g.readJson(`/gmail/v1/users/me/drafts?${new URLSearchParams({ maxResults: '100', ...(page ? { pageToken: page } : {}) })}`);
      const hit = (r.drafts ?? []).find((d: { id: string; message?: { id: string } }) => d.message?.id === messageId);
      if (hit) return String(hit.id);
      page = r.nextPageToken;
      if (!page) break;
    }
    throw new ComposeGone('no such draft');
  }

  async create(raw: Uint8Array, threadId: string | null): Promise<string> {
    const d = await this.g.compose(this.grant, 'POST', '/gmail/v1/users/me/drafts', { message: { raw: B64(raw), ...(threadId ? { threadId } : {}) } });
    return String(d.message.id);
  }

  async fetch(id: string): Promise<{ raw: Uint8Array; threadId: string | null }> {
    await this.draftIdOf(id);
    const m = await this.g.raw(id).catch((e) => { if (e instanceof MailNotFound) throw new ComposeGone('no such draft'); throw e; });
    return { raw: m.raw, threadId: m.threadId ?? null };
  }

  async replace(id: string, raw: Uint8Array, threadId: string | null): Promise<string> {
    const did = await this.draftIdOf(id);
    const d = await this.g.compose(this.grant, 'PUT', `/gmail/v1/users/me/drafts/${did}`, { id: did, message: { raw: B64(raw), ...(threadId ? { threadId } : {}) } });
    return String(d.message.id);
  }

  async remove(id: string): Promise<void> {
    const did = await this.draftIdOf(id);
    await this.g.compose(this.grant, 'DELETE', `/gmail/v1/users/me/drafts/${did}`);
  }

  async sendDraft(id: string): Promise<void> {
    const did = await this.draftIdOf(id);
    await this.g.compose(this.grant, 'POST', '/gmail/v1/users/me/drafts/send', { id: did }).catch((e) => { if (e instanceof MailNotFound) throw new ComposeGone('the draft is gone'); throw e; });
  }
}
