import { normaliseAddress, stripQuoted } from '@spot/mail';

/**
 * Who a mail was allotted to, by an inside sender: an allot line on the first line of the new text ("allot: sara", "allotted to: sara@x.com", "@sara"),
 * matched against email, display name or a short handle on the user; or a coordinator in To or Cc beside the common mailbox.
 * A name that matches nobody, or two people, is NOT matched: the RFQ stays unassigned and the reason is shown. Only INSIDE senders count.
 */
export interface AllotUser { id: string; email: string; name: string; handle?: string | null; active?: boolean }

export type AllotResult =
  | { status: 'matched'; userId: string; by: 'email' | 'name' | 'handle' }
  | { status: 'none' }
  | { status: 'unknown'; written: string }
  | { status: 'ambiguous'; written: string; candidates: string[] };

const NONE: AllotResult = { status: 'none' };
const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const LINE = /^\s*(?:allot(?:ted)?(?:\s+to)?|assign(?:ed)?\s+to|assign|(?:تخصيص|إسناد|تكليف)(?:\s*(?:إلى|الى|ل))?)\s*[:\-–=]?\s*(.+?)\s*$/iu;
const AT = /^\s*@([\p{L}\p{N}._-]+)/u;

/** The name or address an allot line names, from the first non-empty line of the new text; null when the line is not one. */
export function allotWritten(text: string): string | null {
  const first = stripQuoted(text).split(/\r?\n/).find((l) => l.trim()) ?? '';
  const m = LINE.exec(first);
  if (m) {
    const email = /[^\s<>,;]+@[^\s<>,;]+\.[^\s<>,;]+/.exec(m[1]!)?.[0];
    return (email ?? m[1]!.split(/[,;]/)[0]!.replace(/^[@"']+|["'.]+$/g, '').trim()) || null;
  }
  const a = AT.exec(first);
  return a ? a[1]!.replace(/[.]+$/, '') : null;
}

/** Which user a written name or address means. Tiers, first with any match decides: exact email, handle, full name, first name or the part of the address before the @. */
export function matchUser(written: string, users: AllotUser[]): AllotResult {
  const live = users.filter((u) => u.active !== false);
  const w = written.trim();
  const addr = normaliseAddress(w);
  const one = (hits: AllotUser[], by: 'email' | 'name' | 'handle'): AllotResult | null =>
    hits.length === 1 ? { status: 'matched', userId: hits[0]!.id, by } : hits.length > 1 ? { status: 'ambiguous', written: w, candidates: hits.map((u) => u.id) } : null;
  if (addr) return one(live.filter((u) => u.email.toLowerCase() === addr), 'email') ?? { status: 'unknown', written: w };
  const k = fold(w);
  if (!k) return { status: 'unknown', written: w };
  const tiers: Array<[AllotUser[], 'email' | 'name' | 'handle']> = [
    [live.filter((u) => !!u.handle && fold(u.handle) === k), 'handle'],
    [live.filter((u) => fold(u.name) === k), 'name'],
    [live.filter((u) => fold(u.name).split(' ')[0] === k), 'name'],
    [live.filter((u) => fold(u.email.split('@')[0]!) === k), 'email'],
  ];
  for (const [hits, by] of tiers) { const r = one(hits, by); if (r) return r; }
  return { status: 'unknown', written: w };
}

/** `senderIsInside`: only an inside sender's allot line counts; an outsider's is ignored (none). */
export function parseAllot(text: string, users: AllotUser[], senderIsInside: boolean): AllotResult {
  if (!senderIsInside) return NONE;
  const written = allotWritten(text);
  return written ? matchUser(written, users) : NONE;
}

/**
 * "A coordinator is in To or Cc beside the common mailbox": the mail went to the common mailbox and to one or more users. One user is allotted by email;
 * several are ambiguous (unassigned, with the reason). A mail not addressed to the common mailbox is not an allotment (it arrived in a personal mailbox).
 */
export function allotFromRecipients(to: string[], cc: string[], commonMailboxAddress: string, users: AllotUser[], senderIsInside: boolean): AllotResult {
  if (!senderIsInside) return NONE;
  const all = [...to, ...cc].map((a) => normaliseAddress(a)).filter((a): a is string => !!a);
  const common = commonMailboxAddress.toLowerCase().trim();
  if (!all.includes(common)) return NONE;
  const hits = users.filter((u) => u.active !== false && all.includes(u.email.toLowerCase()));
  if (hits.length === 1) return { status: 'matched', userId: hits[0]!.id, by: 'email' };
  if (hits.length > 1) return { status: 'ambiguous', written: hits.map((u) => u.email).join(', '), candidates: hits.map((u) => u.id) };
  return NONE;
}

/** The two readings together, as the assignment rule uses them: the allot line first, then the recipients. */
export function allotOf(text: string, to: string[], cc: string[], commonMailboxAddress: string, users: AllotUser[], senderIsInside: boolean): AllotResult {
  const line = parseAllot(text, users, senderIsInside);
  return line.status !== 'none' ? line : allotFromRecipients(to, cc, commonMailboxAddress, users, senderIsInside);
}
