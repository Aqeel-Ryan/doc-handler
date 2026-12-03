// Runs one synthetic mail through the readers the way the intake does, and says what came of it. Used by the recording run and by the replay test.
import type { JsonReader, PortResolver } from '../../packages/kernel/src/index.ts';
import {
  classifyInside, classifyMail, isOfferOrBill, looksLikeEnquiry, mightBeEnquiry, noiseReason, readEnquiry, readPlainRequest,
  type EnquiryRead, type InboundMail, type MailKind,
} from '../../packages/intake/src/read/index.ts';
import { INSIDE_DOMAIN, isInsideAddress, TODAY, type Case } from './types.ts';

export interface Outcome {
  outcome: 'rfq' | 'noise' | 'card';
  label: 'probably_not_rfq' | null;
  kind: MailKind | null;
  /** Inside mail: what shape the mail was read as. */
  shape: string | null;
  readBy: EnquiryRead['readBy'] | null;
  /** The classifier was asked (and answered, or failed). */
  classifierAsked: boolean; classifierFailed: boolean;
  /** Values the classifier read that are not in the mail (its promotion was refused for them). */
  ungrounded: string[];
  read: EnquiryRead | null;
  customerName: string | null; contactEmail: string | null;
  /** The text handed to the model reader for the enquiry or plain-request call (so the recording run can ask the same question). */
  modelText: { task: 'enquiry' | 'plain-request'; mail: { from: string | null; fromName: string | null; subject: string; body: string } } | null;
}

export const inboundOf = (c: Case): InboundMail => ({
  mailboxId: 'mb1', providerId: `p-${c.id}`, messageId: `<${c.id}@cases.test>`, inReplyTo: [], references: [], threadKey: null, from: { address: c.from, name: c.fromName ?? null }, replyTo: null,
  to: [`rfq@${INSIDE_DOMAIN}`], cc: [], subject: c.subject, receivedAt: TODAY, text: c.body, attachments: [], senderCheck: { verified: true },
});

const base = (o: Partial<Outcome> = {}): Outcome => ({ outcome: 'card', label: null, kind: null, shape: null, readBy: null, classifierAsked: false, classifierFailed: false, ungrounded: [], read: null, customerName: null, contactEmail: null, modelText: null, ...o });

/** What the intake does with an outside mail's text: noise check, the enquiry reader, and for a card the classifier. `reader` null = the rules alone. */
async function outsideFlow(m: { from: string; fromName: string | null; subject: string; body: string }, ctx: { reader: JsonReader | null; resolver: PortResolver }, askClassifier: boolean, where: { mailbox: 'common' | 'personal'; senderKnown: boolean } = { mailbox: 'personal', senderKnown: false }): Promise<Outcome> {
  const ectx = { reader: ctx.reader, resolver: ctx.resolver, companyCountry: 'QA', today: TODAY };
  const text = { from: m.from, fromName: m.fromName, subject: m.subject, body: m.body };
  if (noiseReason(text)) return base({ outcome: 'noise' });
  const res = await readEnquiry(text, ectx);
  if (res.status === 'read') return base({ outcome: 'rfq', read: res.read, readBy: res.read.readBy });
  if (res.status === 'failed') return base({ outcome: 'card' });
  const maybe = res.status === 'not_enquiry' ? (res.by === 'model' ? 'model said no' : mightBeEnquiry(text, ctx.resolver)) : null;
  if (res.status === 'not_enquiry' && !maybe) {
    // no shipping words: where it came from decides (the same rules as the intake): offers and bills are noise; the common mailbox and known senders get a labelled card
    if (isOfferOrBill(`${m.subject}\n${m.body.slice(0, 4000)}`)) return base({ outcome: 'noise' });
    if (where.mailbox === 'common' || where.senderKnown) return base({ outcome: 'card', label: 'probably_not_rfq' });
    return base({ outcome: 'noise' });
  }
  if (!askClassifier) return base({ outcome: 'card' });
  const cls = await classifyMail(text, ectx);
  if (cls.status === 'failed') return base({ outcome: 'card', classifierAsked: true, classifierFailed: true });
  if (cls.read) return base({ outcome: 'rfq', read: cls.read, readBy: 'model', kind: cls.kind, classifierAsked: true });
  return base({ outcome: 'card', label: cls.label, kind: cls.kind, classifierAsked: true, ungrounded: cls.ungrounded });
}

export async function runCase(c: Case, ctx: { reader: JsonReader | null; resolver: PortResolver }, o: { classifier?: boolean } = {}): Promise<Outcome> {
  const askClassifier = (o.classifier ?? true) && !!ctx.reader;
  if (c.reader === 'enquiry') {
    const out = await outsideFlow({ from: c.from, fromName: c.fromName ?? null, subject: c.subject, body: c.body }, ctx, askClassifier, { mailbox: c.mailbox ?? 'personal', senderKnown: !!c.senderKnown });
    return { ...out, modelText: out.outcome === 'noise' && !ctx.reader ? null : { task: 'enquiry', mail: { from: c.from, fromName: c.fromName ?? null, subject: c.subject, body: c.body } } };
  }
  const mail = inboundOf(c);
  if (noiseReason({ from: c.from, subject: c.subject, body: c.body })) return base({ outcome: 'noise' });
  const ic = await classifyInside(mail, { isInsideAddress, commonMailbox: `rfq@${INSIDE_DOMAIN}`, users: [] });
  if (ic.shape === 'other') return base({ outcome: 'card', shape: ic.shape });
  if (ic.shape === 'forward') {
    const orig = ic.original;
    const m = { from: ic.customer?.address ?? orig.from ?? c.from, fromName: ic.customer?.name ?? orig.fromName ?? null, subject: orig.subject ?? c.subject, body: orig.body || c.body };
    const out = await outsideFlow(m, ctx, askClassifier);
    return { ...out, shape: ic.shape, modelText: { task: 'enquiry', mail: m } };
  }
  const pmail = { from: c.from, fromName: c.fromName ?? null, subject: c.subject, body: ic.newText || c.body };
  const pr = await readPlainRequest(pmail, { reader: ctx.reader, resolver: ctx.resolver, companyCountry: 'QA', today: TODAY, isInsideAddress });
  return base({ outcome: 'rfq', shape: ic.shape, read: pr.enquiry, readBy: pr.readBy, customerName: pr.customerName, contactEmail: pr.contactEmail, modelText: { task: 'plain-request', mail: pmail } });
}

export { looksLikeEnquiry };
