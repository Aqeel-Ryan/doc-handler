import { makeReadImages } from '@spot/vision';
import { readPartnerReply, totalFor } from '@spot/sourcing/quote';
import { partnerForSender, recordPartnerReply } from '@spot/sourcing/service';
import type { InboundMail } from '@spot/intake';
import type { LinkedMailHook } from '@spot/intake/service';
import type { Deps } from '../../common/deps.ts';

/**
 * The partner reply reader, run when a coordinator LINKS a "Partner reply, not linked" to one of their RFQs (decision 41). It is the same reading the worker does for a partner's mail on an RFQ
 * (apps/worker/src/intake.ts, partnerReplyHook): a sender that could not be verified is never read as a quote. The click is what permits it.
 */
export function linkedPartnerReader(deps: Pick<Deps, 'reader' | 'files' | 'imageReader' | 'now'>): LinkedMailHook {
  return async (tx, mail: InboundMail, rfq) => {
    const p = await partnerForSender(tx, mail.from.address);
    if (!p || !p.active) return null;
    if (!mail.senderCheck.verified) return { reason: `it is from partner ${p.name} but the sender could not be verified, so it was not read as a quote`, intent: 'partner_reply_unverified' };
    const files = deps.files as { store?: unknown; scanner?: unknown } | null | undefined;
    const res = await recordPartnerReply(tx, {
      rfqId: rfq.id, partnerId: p.id, from: mail.from.address, subject: mail.subject, body: mail.text, messageId: mail.messageId ?? `${mail.mailboxId}:${mail.providerId}`, receivedAt: mail.receivedAt,
      attachments: files ? mail.attachments : [],
    }, { readReply: readPartnerReply, totalFor, store: files?.store as never, scanner: files?.scanner as never, reader: deps.reader ?? null, readImages: makeReadImages(deps.imageReader ?? deps.reader ?? null), now: deps.now() });
    return { reason: `a reply from partner ${p.name}: ${res.duplicate ? 'already held' : res.outcome}`, intent: 'partner_reply' };
  };
}
