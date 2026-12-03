import { parseMailFile, normaliseAddress } from '@spot/mail';
import type { InboundMail, UnwrappedMail } from './types.ts';

/**
 * A forwarded mail: what the person who forwarded it wrote, and the ORIGINAL mail inside (its sender, subject and text). Staff receive enquiries
 * on their own inbox or WhatsApp and forward them to the common mailbox; the enquiry is the original customer's, not the forwarder's.
 * Ported from the old forward.ts, with Outlook blocks in Arabic, French and German widened. The caller must not store `body`.
 */
export interface Forwarded { from: string | null; fromName: string | null; subject: string | null; body: string; note: string }

const SEPARATOR = [
  /^\s*-{2,}\s*(?:forwarded message|original message|message transf[ée]r[ée]|message d['’]origine|weitergeleitete nachricht|urspr[üu]ngliche nachricht)\s*-{0,}\s*$/i,
  /^\s*begin forwarded message:?\s*$/i, /^\s*_{8,}\s*$/, /^\s*(?:-{2,}\s*)?(?:forwarded|fwd)\s*:?\s*-{0,}\s*$/i,
  /^\s*[-]{2,}\s*(?:الرسالة المعاد توجيهها|رسالة محولة|رسالة محوّلة|الرسالة الأصلية|رسالة معاد توجيهها)\s*[-]*\s*$/,
];
const HEAD = /^\s*(?:from|de|von|من|المرسل)\s*[:：]\s*(.*)$/i;
const FOLLOW = /^\s*(?:sent|date|to|cc|subject|envoy[ée]|à|objet|sujet|an|betreff|gesendet|datum|إلى|التاريخ|الموضوع|تم الإرسال|أرسل|نسخة)\s*[:：]/i;
const SUBJECT = /^\s*(?:subject|objet|sujet|betreff|الموضوع)\s*[:：]/i;
const ADDR = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i;

export function parseForward(body: string): Forwarded | null {
  const lines = body.split(/\r?\n/);
  const sep = lines.findIndex((l) => SEPARATOR.some((re) => re.test(l)));
  // Outlook puts the header block straight under a line or two of the forwarder's own words.
  let head = lines.findIndex((l, i) => HEAD.test(l) && lines.slice(i + 1, i + 6).filter((x) => FOLLOW.test(x)).length >= 2);
  if (sep < 0 && head < 0) return null;
  if (head < 0 || (sep >= 0 && sep < head && lines.slice(sep + 1, head).every((l) => !l.trim() || SEPARATOR.some((re) => re.test(l))))) head = lines.findIndex((l, i) => i > sep && HEAD.test(l));
  const start = sep >= 0 && (head < 0 || sep <= head) ? sep : head;
  const note = lines.slice(0, start).join('\n').trim();
  let i = head >= 0 ? head : start + 1;
  let from: string | null = null; let fromName: string | null = null; let subject: string | null = null;
  if (head >= 0) {
    for (; i < lines.length; i++) {
      const l = lines[i]!;
      if (!l.trim() && i > head) { i++; break; }
      const f = HEAD.exec(l);
      if (f && i === head) { from = ADDR.exec(f[1]!)?.[1]?.toLowerCase() ?? null; fromName = f[1]!.replace(/<[^>]*>/g, '').replace(ADDR, '').replace(/["']/g, '').trim() || null; }
      else if (SUBJECT.test(l)) subject = l.replace(/^\s*[^:：]+[:：]\s*/, '').trim() || null;
    }
  } else {
    i = start + 1;
  }
  return { from, fromName, subject, body: lines.slice(i).join('\n').trim(), note };
}

export const hasForwardBlock = (body: string) => parseForward(body) !== null;

/** Forward subjects in English, French, German, Spanish and Arabic ("Fwd:", "FW:", "TR:", "WG:", "RV:", "إعادة توجيه:"). */
export const FORWARD_SUBJECT = /^\s*(?:(?:fwd?|tr|wg|rv|enc|rif)\s*:|(?:إعادة\s*توجيه|إعادة\s*إرسال|إع|محول|محوّل|تحويل|مُعاد\s*توجيهه)\s*[:：])/i;
export const isForwardSubject = (subject: string): boolean => FORWARD_SUBJECT.test(subject);

const isMessageFile = (a: { filename: string; mime: string }) => /\.(eml|msg)$/i.test(a.filename) || /^message\/rfc822$/i.test(a.mime) || a.mime === 'application/vnd.ms-outlook';
/** The attached mails (.eml / .msg), not images or documents. */
export const attachedMessages = (mail: Pick<InboundMail, 'attachments'>) => mail.attachments.filter(isMessageFile);

export interface UnwrapResult {
  /** Outermost first: chain[0] is the mail itself (its body is what the forwarder wrote), then each forwarded mail inside, innermost last. */
  chain: UnwrappedMail[];
  /** The innermost mail whose sender is outside the company; null when there is none ("no outside sender found"). */
  outside: UnwrappedMail | null;
  status: 'found' | 'no_outside_sender';
  /** Layers that were forwards (inline block or attached mail); 0 means the mail forwards nothing. */
  depth: number;
}

const MAX_DEPTH = 6;

/**
 * Peels a forward open: inline blocks ("-- Forwarded message --", Outlook header blocks in English, Arabic, French, German) and attached .eml / .msg,
 * including forwards of forwards. The customer is the INNERMOST sender who is outside the company (`isInside` decides inside). Never throws: an attached
 * mail that cannot be parsed is skipped.
 */
export async function unwrapForwards(mail: Pick<InboundMail, 'from' | 'subject' | 'text' | 'messageId' | 'attachments'>, isInside: (address: string) => boolean): Promise<UnwrapResult> {
  const chain: UnwrappedMail[] = [];
  const outer = parseForward(mail.text);
  chain.push({ from: mail.from.address.toLowerCase(), fromName: mail.from.name, subject: mail.subject, body: outer && !attachedMessages(mail).length ? outer.note : mail.text, messageId: mail.messageId, via: 'outer' });

  // The next layer is an attached mail when there is one, else an inline block.
  let attachments = attachedMessages(mail);
  let body = mail.text;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    let next: UnwrappedMail | null = null;
    let nextAttachments: typeof attachments = [];
    let nextBody = '';
    for (const a of attachments) {
      try {
        const p = await parseMailFile(a.filename, a.bytes);
        const own = parseForward(p.bodyText);
        next = { from: p.from, fromName: p.fromName ?? null, subject: p.subject, body: own ? own.note : p.bodyText, messageId: p.messageId, via: 'attached' };
        nextAttachments = p.attachments.filter((x) => isMessageFile({ filename: x.filename, mime: x.mimeType })).map((x) => ({ filename: x.filename, mime: x.mimeType, bytes: x.bytes }));
        nextBody = p.bodyText;
        break;
      } catch { /* not a readable mail: try the next attachment */ }
    }
    if (!next) {
      const f = parseForward(body);
      if (!f) break;
      const inner = parseForward(f.body);
      next = { from: f.from, fromName: f.fromName, subject: f.subject, body: inner ? inner.note : f.body, messageId: null, via: 'inline' };
      nextBody = f.body;
    }
    chain.push(next);
    attachments = nextAttachments;
    body = nextBody;
  }
  // Layers whose own address is missing cannot be judged; the innermost with an outside address is the customer.
  let outside: UnwrappedMail | null = null;
  for (let i = chain.length - 1; i >= 1; i--) {
    const a = normaliseAddress(chain[i]!.from);
    if (a && !isInside(a)) { outside = chain[i]!; break; }
  }
  // An inline layer that is the last one holds the customer's whole text; for a middle layer the text still holds the inner blocks, which the readers tolerate.
  return { chain, outside, status: outside ? 'found' : 'no_outside_sender', depth: chain.length - 1 };
}
