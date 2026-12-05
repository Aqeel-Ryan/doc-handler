import type { Tx } from '@spot/db';
import { messageHash, attachmentShaFor } from './hash.ts';

export type SignatureResult = { changed: false } | { changed: true; body: string; hash: string };

/**
 * The sender's own signature (app_user.signature) goes on every mail they send. It is added at send, to the draft, and the person must READ it first: when adding it changes the text that was
 * hashed, nothing is sent; the draft is saved with the signature and this returns the new text and hash (the Send route answers 409 'signature_changed_show_again'). The next click carries the new hash.
 * A body that already holds the signature is left alone (a template put it there). Reusable: the cards of other rounds call this too.
 */
export async function addSignatureForSend(tx: Tx, messageId: string, senderUserId: string): Promise<SignatureResult> {
  const m = (await tx.query(`SELECT id, to_addrs, cc_addrs, subject, body, signature_added, footer_user_id, footer_version, footer_text, footer_html, footer_logo_key, footer_logo_sha256 FROM rfq_message WHERE id = $1 AND status = 'draft' FOR UPDATE`, [messageId])).rows[0];
  if (!m) return { changed: false };
  const sig = String((await tx.query(`SELECT signature FROM app_user WHERE id = $1`, [senderUserId])).rows[0]?.signature ?? '').trim();
  if (!sig) return { changed: false };
  const body = String(m.body);
  if (body.includes(sig)) return { changed: false };
  const next = `${body.trimEnd()}\n\n${sig}`;
  await tx.query(`UPDATE rfq_message SET body = $2, signature_added = true, updated_at = now() WHERE id = $1`, [messageId, next]);
  const hash = messageHash({ ...m, to_addrs: m.to_addrs, cc_addrs: m.cc_addrs, subject: m.subject, body: next, attachment_sha256: await attachmentShaFor(tx, messageId) });
  return { changed: true, body: next, hash };
}
