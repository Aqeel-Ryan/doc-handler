import type { MailItem } from '@spot/mail';
import type { InboundMail } from '../read/index.ts';

const EML = /\.(eml|msg)$/i;

/**
 * A mailbox read item as the intake wants it. In memory only. Every real (not inline) file is loaded: mail attached to mail (a forward, up to 15 MB) and the other files the intake and
 * the partner-reply hook read (a PDF, Word or Excel enquiry, a partner's rate sheet or scan). The mailbox reader already refuses a mail over 40 MB; each reader applies its own limits.
 * (Until Round 11 only attached mail was loaded, so a partner's files and a scanned enquiry that came through a mailbox never reached the readers.)
 */
export async function toInbound(i: MailItem): Promise<InboundMail> {
  const attachments: InboundMail['attachments'] = [];
  for (const a of i.attachments) {
    if (a.inline) continue;
    const isMail = a.mime === 'message/rfc822' || EML.test(a.filename) || a.mime === 'application/vnd.ms-outlook';
    if (isMail && a.size > 15 * 1024 * 1024) continue;
    attachments.push({ filename: a.filename, mime: a.mime, bytes: await a.bytes() });
  }
  return {
    mailboxId: i.mailboxId, providerId: i.providerId, messageId: i.messageId, inReplyTo: i.inReplyTo ? [i.inReplyTo] : [], references: i.references, threadKey: i.threadKey,
    from: { address: i.from.address ?? '', name: i.from.name }, replyTo: i.replyTo, to: i.to, cc: i.cc, subject: i.subject, receivedAt: i.receivedAt ?? new Date(),
    text: i.text, attachments,
    headers: {
      listUnsubscribe: !!i.rawHeaders['list-unsubscribe']?.length,
      listId: !!i.rawHeaders['list-id']?.length,
      precedenceBulk: (i.rawHeaders.precedence ?? []).some((v) => /^(bulk|list|junk)\b/i.test(v.trim())),
      autoSubmitted: (i.rawHeaders['auto-submitted'] ?? []).some((v) => !/^no\b/i.test(v.trim())),
    }, senderCheck: { verified: i.senderCheck.verified, ...(i.senderCheck.note ? { note: i.senderCheck.note } : {}) },
  };
}
