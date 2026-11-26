import { describe, expect, it } from 'vitest';
import { clampRefs, MAX_REFS, planThreadedSend, stripRe, type JobThread } from '../src/thread.ts';

const thread = (o: Partial<JobThread> = {}): JobThread => ({
  job_id: 'j', owner_mailbox_id: 'mb-sara', owner_user_id: 'sara', provider: 'microsoft', provider_thread_id: 'conv-1', latest_message_id: '<c3@x>', latest_provider_message_id: 'g3',
  refs: ['<c1@x>', '<c2@x>', '<c3@x>'], subject: 'Quotation: Busan → Doha', cc_addrs: [], participants: ['customer@argus.example', 'sara@us.example'], ...o,
});
const sender = (provider: string, id = 'mb-omar') => ({ id, provider, userId: 'omar' });

describe('how an email on a job is threaded', () => {
  it('the first email starts the thread (no record yet): nothing to reply to', () => {
    expect(planThreadedSend({ thread: null, sender: sender('imap'), holding: { holds: false }, holder: null })).toMatchObject({ mode: 'new', inReplyTo: null, references: [] });
  });

  it('Outlook: a mailbox that holds the thread replies with the native reply-all on the latest message', () => {
    const p = planThreadedSend({ thread: thread(), sender: sender('microsoft'), holding: { holds: true, graphMessageId: 'AAMk-omar-copy' }, holder: null });
    expect(p).toMatchObject({ mode: 'reply_all', graphMessageId: 'AAMk-omar-copy', inReplyTo: '<c3@x>', subject: 'Re: Quotation: Busan → Doha' });
  });

  it('Gmail: threadId (that mailbox’s own) plus the headers; IMAP/SMTP: In-Reply-To + References + "Re:"', () => {
    expect(planThreadedSend({ thread: thread(), sender: sender('google'), holding: { holds: true, gmailThreadId: 'gthread-omar' }, holder: null }))
      .toMatchObject({ mode: 'reply_headers', threadId: 'gthread-omar', inReplyTo: '<c3@x>', references: ['<c1@x>', '<c2@x>', '<c3@x>'] });
    const imap = planThreadedSend({ thread: thread({ subject: 'Re: Re: Docs for AB1' }), sender: sender('imap'), holding: { holds: true }, holder: null });
    expect(imap).toMatchObject({ mode: 'reply_headers', threadId: null, inReplyTo: '<c3@x>', subject: 'Re: Docs for AB1' });
  });

  it('after a mailbox switch the NEW owner still carries the stored In-Reply-To / References chain, never an empty one', () => {
    for (const provider of ['google', 'imap']) {
      const p = planThreadedSend({ thread: thread(), sender: sender(provider), holding: { holds: true, gmailThreadId: 't' }, holder: { mailboxId: 'mb-sara', userId: 'sara', usable: true } });
      expect(p).toMatchObject({ inReplyTo: '<c3@x>', references: ['<c1@x>', '<c2@x>', '<c3@x>'] });
    }
  });

  it('a mailbox that does not hold the thread never starts a new one silently: it uses the same person’s other mailbox, or stops', () => {
    expect(planThreadedSend({ thread: thread(), sender: sender('imap', 'mb-b'), holding: { holds: false }, holder: { mailboxId: 'mb-a', userId: 'omar', usable: true } }))
      .toMatchObject({ mode: 'use_mailbox', mailboxId: 'mb-a' });
    const other = planThreadedSend({ thread: thread(), sender: sender('imap'), holding: { holds: false }, holder: { mailboxId: 'mb-sara', userId: 'sara', usable: true, address: 'sara@us.example' } });
    expect(other).toMatchObject({ mode: 'blocked', code: 'thread_not_in_mailbox' });
    expect((other as { reason: string }).reason).toMatch(/sara@us\.example/);
    expect(planThreadedSend({ thread: thread(), sender: sender('imap'), holding: { holds: false }, holder: { mailboxId: 'mb-sara', userId: 'sara', usable: false, address: 'sara@us.example' } }))
      .toMatchObject({ mode: 'blocked', code: 'thread_owner_unavailable' });
  });

  it('a new thread starts only when a person asked for it', () => {
    expect(planThreadedSend({ thread: thread(), sender: sender('imap'), holding: { holds: false }, holder: null, startNew: true })).toMatchObject({ mode: 'new', inReplyTo: null });
  });

  it('keeps the root of the chain and the newest ids, never more than the cap', () => {
    const refs = Array.from({ length: 45 }, (_, i) => `<m${i}@x>`);
    const c = clampRefs(refs);
    expect(c).toHaveLength(MAX_REFS);
    expect(c[0]).toBe('<m0@x>');
    expect(c.at(-1)).toBe('<m44@x>');
    expect(stripRe('RE: Re: رد: Hello')).toBe('Hello');
  });
});
