import { createHash } from 'node:crypto';
import { stripQuoted } from '@spot/mail';
import { RFQ_REF, externalIds, extractIds, type MailIds } from './identifiers.ts';

/**
 * Link-first: a mail that belongs to something we already hold never makes a second RFQ. The order the service follows:
 *   1. a reply to something we sent (the mail's In-Reply-To / References hold one of our sent Message-IDs: rfq_mail_link role 'sent')
 *   2. it belongs to an existing RFQ: the conversation (thread key), a reference in the NEW text, or a container / booking / B/L number
 *   3. otherwise a new enquiry
 * This file only produces the keys (hashes, never text). The service queries the database. A reference found only in an inherited subject does not count.
 */
export const LINK_ORDER = ['reply_to_sent', 'existing_rfq', 'new_enquiry'] as const;

const hex = (s: string) => createHash('sha256').update(s).digest('hex');
const angle = (id: string) => { const t = id.trim().toLowerCase(); return t.startsWith('<') ? t : `<${t.replace(/[<>]/g, '')}>`; };
/** sha256 hex of a normalised Message-ID: trimmed, lower case, in angle brackets. Use this for every Message-ID written to or looked up in rfq_mail_link. */
export const hashMessageIdKey = (id: string): string => hex(angle(id));
/** sha256 hex of a normalised conversation id (trimmed, lower case). */
export const hashThreadKey = (id: string): string => hex(id.trim().toLowerCase());

export interface LinkKeys {
  /** rfq_mail_link kind 'thread'. */
  thread: string | null;
  /** this mail's own Message-ID (kind 'message_id'), to be stored when the mail is linked. */
  messageId: string | null;
  inReplyTo: string[];
  /** References, nearest parent last as the header has them. */
  references: string[];
  /** Every key to look up, nearest ancestor first: In-Reply-To, then References from the end, then the thread. Each as rfq_mail_link (kind, key_hash). */
  lookup: Array<{ kind: 'thread' | 'message_id'; key: string }>;
}

export function linkKeys(mail: { threadKey: string | null; messageId: string | null; inReplyTo: string[]; references: string[] }): LinkKeys {
  const inReplyTo = [...new Set(mail.inReplyTo.filter(Boolean).map(hashMessageIdKey))];
  const references = [...new Set(mail.references.filter(Boolean).map(hashMessageIdKey))];
  const thread = mail.threadKey ? hashThreadKey(mail.threadKey) : null;
  const ancestors = [...new Set([...inReplyTo, ...[...references].reverse()])];
  return {
    thread, messageId: mail.messageId ? hashMessageIdKey(mail.messageId) : null, inReplyTo, references,
    lookup: [...ancestors.map((key) => ({ kind: 'message_id' as const, key })), ...(thread ? [{ kind: 'thread' as const, key: thread }] : [])],
  };
}

/** RFQ references found in the NEW text only (the quoted history, signature and footer cut off). A reference only in the subject of a reply does not count. */
export function refsInNewText(text: string): string[] {
  return [...new Set([...stripQuoted(text).matchAll(RFQ_REF)].map((m) => m[0].toUpperCase()))];
}

/** The numbers the NEW text quotes (references, containers, bookings, bills of lading). */
export function idsInNewText(text: string): MailIds { return extractIds(stripQuoted(text)); }
/** Container, booking and B/L numbers in the new text: the keys an RFQ can be matched on beside its reference. */
export const externalIdsInNewText = (text: string): string[] => externalIds(idsInNewText(text));
