import fs from 'node:fs';
import path from 'node:path';
import { makeInsideCheck } from '../../src/read/identifiers.ts';
import { hashMessageIdKey, linkKeys } from '../../src/read/link.ts';
import { sortMail, type SortFacts, type SortLookups, type SortResult } from '../../src/sort/index.ts';
import { harnessResolver } from './sort-heldout-places.ts';

/**
 * THE HELD-OUT HARNESS (docs/records/SORTER-HELDOUT.md). Each fixture mail goes through `sortMail`, the ONE function the intake (`sortInbound`) and the list route (`marksForPage`) both call, with
 * the inputs those two build: the facts (mailbox kind and address, sender, subject, file names, bulk headers), the lookups (conversation links by the same hashes, known customer and partner senders,
 * colleagues by the company's domains) and the body. Only the lookups' SOURCE differs: the fixture's `context` instead of the database. No model, no attachment text (the sorter never sees it).
 */
export type Class = 'RFQ' | 'POSSIBLE_RFQ' | 'PARTNER_REPLY' | 'ORDINARY';
export const CLASSES: Class[] = ['RFQ', 'POSSIBLE_RFQ', 'PARTNER_REPLY', 'ORDINARY'];
export interface Fixture {
  id: string; mailbox: 'common' | 'personal'; language: 'en' | 'ar'; expected: Class; why: string; kind: string;
  mail: { from: { name: string | null; address: string }; to: string[]; cc: string[]; subject: string; date: string; messageId: string | null; inReplyTo: string | null; references: string[]; headers: Record<string, string>; text: string; attachments: Array<{ filename: string; mime: string; sizeBytes: number; text?: string }> };
  context: { knownCustomerSenders: string[]; knownPartnerSenders: string[]; existingRfqThreadMessageIds: string[]; companyDomains: string[] };
}
export interface Sorted { f: Fixture; result: SortResult; sorted: Class }

const DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'sort-heldout');
export const loadSet = (name: 'a' | 'b'): Fixture[] => JSON.parse(fs.readFileSync(path.join(DIR, `set-${name}.json`), 'utf8')) as Fixture[];

/** The mail's bulk headers, as `toInbound` reads them from the raw headers (names are case-insensitive). */
const headerFlags = (h: Record<string, string>) => {
  const get = (k: string) => Object.entries(h).find(([n]) => n.toLowerCase() === k)?.[1];
  return {
    listUnsubscribe: get('list-unsubscribe') !== undefined, listId: get('list-id') !== undefined,
    precedenceBulk: /^(bulk|list|junk)\b/i.test((get('precedence') ?? '').trim()), autoSubmitted: get('auto-submitted') !== undefined && !/^no\b/i.test((get('auto-submitted') ?? '').trim()),
  };
};

export async function sortFixture(f: Fixture): Promise<Sorted> {
  const m = f.mail, c = f.context;
  const mailboxAddress = (m.to[0] ?? '').toLowerCase() || null;   // the mailbox the mail arrived in: the first recipient (the common mailbox, or the person)
  const held = new Set(c.existingRfqThreadMessageIds.map(hashMessageIdKey));
  const keys = linkKeys({ threadKey: null, messageId: m.messageId, inReplyTo: m.inReplyTo ? [m.inReplyTo] : [], references: m.references });
  const customers = new Set(c.knownCustomerSenders.map((a) => a.toLowerCase())), partners = new Set(c.knownPartnerSenders.map((a) => a.toLowerCase()));
  const inside = makeInsideCheck({ userEmails: [], companyDomains: c.companyDomains });
  const lookups: SortLookups = {
    linkedByKeys: async () => (keys.lookup.some((l) => l.kind === 'message_id' && held.has(l.key)) ? 'rfq-held' : null),
    linkedByRef: async () => null,   // the fixtures hold no RFQ reference
    knownSender: async (a) => (customers.has(a) ? 'customer' : partners.has(a) ? 'partner' : null),
    insideSender: async (a) => inside(a),
  };
  const facts: SortFacts = { mailboxKind: f.mailbox, mailboxAddress, from: m.from.address || null, subject: m.subject, attachmentNames: m.attachments.map((a) => a.filename), ...headerFlags(m.headers) };
  const result = await sortMail({ facts, lookups, body: () => m.text, resolver: harnessResolver() });
  return { f, result, sorted: classOf(result, partners.has(m.from.address.toLowerCase())) };
}

/** Sorter outcome to class: rfq_linked from a known partner = PARTNER_REPLY (how the intake tells it: the linked-mail hook finds the sender is a partner); other rfq_linked and every settled mail = RFQ; a sign (quiet marks too) = POSSIBLE_RFQ; none = ORDINARY. */
export function classOf(r: SortResult, senderIsPartner: boolean): Class {
  if (r.class === 'rfq_linked') return senderIsPartner ? 'PARTNER_REPLY' : 'RFQ';
  if (r.class === 'none') return 'ORDINARY';
  return r.settled && !r.quiet ? 'RFQ' : 'POSSIBLE_RFQ';
}

export const runSet = async (name: 'a' | 'b'): Promise<Sorted[]> => { const out: Sorted[] = []; for (const f of loadSet(name)) out.push(await sortFixture(f)); return out; };

export type Matrix = Record<Class, Record<Class, number>>;
const empty = (): Matrix => Object.fromEntries(CLASSES.map((e) => [e, Object.fromEntries(CLASSES.map((s) => [s, 0]))])) as Matrix;
export const matrixOf = (rows: Sorted[]): Matrix => { const m = empty(); for (const r of rows) m[r.f.expected][r.sorted]++; return m; };
export const accuracy = (rows: Sorted[]): { right: number; of: number } => ({ right: rows.filter((r) => r.f.expected === r.sorted).length, of: rows.length });

const pad = (s: string | number, n: number) => String(s).padStart(n);
export function tableText(title: string, rows: Sorted[]): string {
  const out: string[] = [title];
  const block = (label: string, rs: Sorted[]) => {
    const m = matrixOf(rs), a = accuracy(rs);
    out.push(`  ${label}  (${a.right}/${a.of} as expected)`);
    out.push(`    ${'expected \\ sorted'.padEnd(18)}${CLASSES.map((c) => pad(c, 14)).join('')}`);
    for (const e of CLASSES) if (CLASSES.some((s) => m[e][s])) out.push(`    ${e.padEnd(18)}${CLASSES.map((s) => pad(m[e][s], 14)).join('')}`);
  };
  block('ALL', rows);
  for (const mb of ['common', 'personal'] as const) block(`${mb.toUpperCase()} mailbox`, rows.filter((r) => r.f.mailbox === mb));
  for (const l of ['en', 'ar'] as const) {
    for (const mb of ['common', 'personal'] as const) block(`language ${l}, ${mb} mailbox`, rows.filter((r) => r.f.language === l && r.f.mailbox === mb));
  }
  return out.join('\n');
}
export const ruleOf = (r: SortResult): string => `${r.rule}${r.path ? ` [${r.path}]` : ''}`;
export function mismatchText(rows: Sorted[]): string {
  const bad = rows.filter((r) => r.f.expected !== r.sorted);
  if (!bad.length) return '  no mismatch';
  return bad.map((r) => `  ${r.f.id.padEnd(5)} ${r.f.mailbox.padEnd(8)} ${r.f.language} ${r.f.kind.padEnd(18)} expected ${r.f.expected.padEnd(13)} sorted ${r.sorted.padEnd(13)} rule ${r.result.class === 'none' && r.result.rule === 'body_words' ? 'no rule matched (body_words found nothing)' : ruleOf(r.result)}  signs [${r.result.signs.join(', ')}]`).join('\n');
}
