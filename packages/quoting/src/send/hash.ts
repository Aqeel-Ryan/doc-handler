import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { footerHashPart, type FooterColumns } from '@spot/kernel';

/** What a person READS on a draft: who it goes to, the subject, the text and the file that goes with it. */
export interface HashedMessage extends Partial<FooterColumns> { to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; attachment_sha256?: string | null }

/**
 * THE one hash of a message. The draft view hands it out, the Send click sends it back, and the Send route refuses (409 'changed_read_again') unless it still matches what is stored:
 * the person sends exactly what they read. Any edit to a recipient, the subject, the text, the PDF or the FOOTER (its words, its HTML, its logo's key and the sha256 of the logo's bytes, whose it is and which version)
 * changes it. A draft with no footer hashes exactly as before. (Aqeel's cards use this same function.)
 */
export const messageHash = (m: HashedMessage): string => {
  const footer = footerHashPart(m);
  return createHash('sha256').update(JSON.stringify([m.to_addrs.map((x) => x.toLowerCase()), m.cc_addrs.map((x) => x.toLowerCase()), m.subject, m.body, m.attachment_sha256 ?? null, ...(footer ? [footer] : [])])).digest('hex');
};

/** The sha256 of the file a draft carries (the company document attached to it, else the quotation PDF whose message it is), or null. */
export async function attachmentShaFor(tx: Tx, messageId: string): Promise<string | null> {
  // the company document attached to a partner message (the protection document): its sha256 is part of what the person read, so a replaced document changes the hash
  const f = (await tx.query(`SELECT sha256 FROM message_file WHERE message_id = $1`, [messageId])).rows[0];
  if (f?.sha256) return String(f.sha256).trim();
  const r = (await tx.query(`SELECT pdf_sha256 FROM customer_quote WHERE message_id = $1 AND status IN ('draft', 'sent') ORDER BY version DESC LIMIT 1`, [messageId])).rows[0];
  return r?.pdf_sha256 ? String(r.pdf_sha256).trim() : null;
}
