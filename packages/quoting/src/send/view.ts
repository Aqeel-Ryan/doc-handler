import type { Tx } from '@spot/db';
import { attachmentShaFor, messageHash } from './hash.ts';
import { isStuckSending, stuckAfterMs } from './stuck.ts';
import { sanctionsLines, type SanctionsLines } from './lines.ts';
import { draftApproval, type DraftApproval } from '../approval/state.ts';
import { footerChanged, footerOf, htmlToPlain, type ClaimedFooter } from './prepare.ts';
import { assertNoCustomer, SourcingError } from '@spot/sourcing/service';
import { isPartnerKind } from '../quotation/templates.ts';
import { digitsOf, draftCheck, optInStands, QUOTE_BUTTONS, sendTarget, templateWords, windowOf, type WindowState } from '@spot/intake/whatsapp';

/**
 * Round 4.3 (decision 68): how a draft would go on WhatsApp, shown EXACTLY as it will be sent: the words, the PDF, the two buttons, and whether it goes inside the 24-hour window or as the approved template
 * (and if neither, why not). Present only for a message to the customer of an RFQ that came on WhatsApp.
 */
export interface WhatsAppView {
  /** The draft is set to go on WhatsApp (else it goes by email and this only says WhatsApp is possible). */
  chosen: boolean;
  body: string; template: string | null; templateWords: string | null; buttons: string[];
  window: WindowState; as: 'free' | 'template' | null; refusal: string | null;
  optIn: boolean; stopped: boolean; numberLast4: string | null;
}

export interface DraftView {
  id: string; rfqId: string; kind: string; status: string; to: string[]; cc: string[]; subject: string; body: string; language: string; recipientBasis: string;
  /** The hash of what is shown: the Send click returns it. */
  hash: string;
  attachment: { filename: string; sha256: string } | null;
  sanctions: SanctionsLines;
  error: string | null; sentAt: Date | null; signatureAdded: boolean;
  /** Round 7.5: a sample company's "sent" message (provider id `sample:not-sent`): it went nowhere, and the screen says so. */
  sample: boolean;
  /** 'sending' for longer than the wait: the page asks the person whether it went. */
  stuck: boolean; claimedAt: Date | null; stuckAfterSeconds: number;
  /** A quotation that needs a manager's approval: blocked until every needed kind is approved for the terms now (null for any other message). */
  approval: DraftApproval | null;
  /** The footer stored with this draft (read-only below the words): its text, its HTML (the logo is `cid:marsa-footer-logo`) and the version it was taken at; null for a draft without one. */
  footer: (ClaimedFooter & { version: number; userId: string; readAt: Date | null; hasLogo: boolean }) | null;
  /** The viewer's own footer is not the one this draft carries: Send is refused (409 footer_changed) until `POST .../footer/refresh` puts the current one on it. Only for a draft the viewer may send. */
  footerChanged: boolean;
  /** A PARTNER draft whose stored footer names the customer: shown as a warning the moment the draft opens (with "Edit my footer"), so the person finds out before Send. The block at Send stays. */
  footerNamesCustomer: boolean;
  /** 'email' or 'whatsapp' (round 4.3: the channel is a field of the draft; both go through the one Send route). */
  channel: 'email' | 'whatsapp';
  /** How it would go on WhatsApp, or null when WhatsApp is not possible for this message. */
  whatsapp: WhatsAppView | null;
}

/** One message as the person reads it, with the hash to send, its file and the sanctions lines. */
export async function draftView(tx: Tx, rfqId: string, messageId: string, now: Date = new Date(), viewerId: string | null = null): Promise<DraftView | null> {
  const m = (await tx.query(`SELECT m.*, r.reference, r.wa_party_id FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id WHERE m.id = $1 AND m.rfq_id = $2`, [messageId, rfqId])).rows[0];
  if (!m) return null;
  const sha = await attachmentShaFor(tx, m.id);
  const q = sha ? (await tx.query(`SELECT version FROM customer_quote WHERE message_id = $1 ORDER BY version DESC LIMIT 1`, [m.id])).rows[0] : null;
  const file = sha && !q ? (await tx.query(`SELECT filename FROM message_file WHERE message_id = $1`, [m.id])).rows[0] : null;   // a company document attached to a partner message (the protection document)
  return {
    id: m.id, rfqId, kind: m.kind, status: m.status, to: m.to_addrs, cc: m.cc_addrs, subject: m.subject, body: m.body, language: m.language, recipientBasis: m.recipient_basis,
    hash: messageHash({ ...m, to_addrs: m.to_addrs, cc_addrs: m.cc_addrs, subject: m.subject, body: m.body, attachment_sha256: sha }),
    attachment: sha ? { filename: file?.filename ?? `Quotation-${m.reference}-v${q?.version ?? 1}.pdf`, sha256: sha } : null,
    sanctions: await sanctionsLines(tx, rfqId, now), error: m.error, sentAt: m.sent_at, signatureAdded: m.signature_added, sample: typeof m.provider_message_id === 'string' && m.provider_message_id.startsWith('sample:'),
    stuck: isStuckSending(m.status, m.claimed_at, now), claimedAt: m.claimed_at ?? null, stuckAfterSeconds: Math.round(stuckAfterMs() / 1000),
    approval: m.kind === 'quotation' ? await draftApproval(tx, m.id) : null,
    footer: m.footer_version == null ? null : { ...footerOf(m)!, version: m.footer_version, userId: m.footer_user_id, readAt: m.footer_read_at ?? null, hasLogo: !!m.footer_logo_key },
    footerChanged: m.status === 'draft' && viewerId !== null ? await footerChanged(tx, m, viewerId) : false,
    footerNamesCustomer: m.status === 'draft' && isPartnerKind(m.kind) && !!(m.footer_text || m.footer_html) ? await namesCustomer(tx, rfqId, m) : false,
    channel: m.channel === 'whatsapp' ? 'whatsapp' : 'email',
    whatsapp: await whatsappView(tx, m, now),
  };
}

const CUSTOMER_KINDS = new Set(['quotation', 'customer_questions', 'customer_reminder', 'customer_reply']);
async function whatsappView(tx: Tx, m: Record<string, any>, now: Date): Promise<WhatsAppView | null> {
  if (!CUSTOMER_KINDS.has(m.kind)) return null;
  const partyId = (await tx.query(`SELECT wa_party_id FROM rfq WHERE id = $1`, [m.rfq_id])).rows[0]?.wa_party_id as string | null | undefined;
  if (!partyId) return null;
  const target = await sendTarget(tx, partyId);
  if (!target || !target.lineOn) return null;
  const words = await templateWords(tx, m as { rfq_id: string; id: string; wa_template: string | null });
  const check = await draftCheck(tx, target, m.wa_template ?? null, now);
  return {
    chosen: m.channel === 'whatsapp', body: m.wa_body ?? words?.text ?? '', template: m.wa_template ?? null, templateWords: words?.text ?? null,
    buttons: m.kind === 'quotation' ? QUOTE_BUTTONS.map((b) => b.title) : [], window: windowOf(target.state.lastInboundAt, now),
    as: check.ok ? check.as : null, refusal: check.ok ? null : check.code, optIn: optInStands(target.state),
    stopped: !!target.state.stoppedAt, numberLast4: digitsOf(target.number).slice(-4) || null,
  };
}

/** The same check Send makes, on the footer alone (the words are the person's to write; the footer is the part that arrives by itself). */
async function namesCustomer(tx: Tx, rfqId: string, m: { footer_text: string | null; footer_html: string | null }): Promise<boolean> {
  try { await assertNoCustomer(tx, rfqId, [m.footer_text ?? '', m.footer_html ? htmlToPlain(m.footer_html) : ''], []); return false; } catch (e) {
    if (e instanceof SourcingError) return true;
    throw e;
  }
}
