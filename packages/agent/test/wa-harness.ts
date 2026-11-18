/**
 * Shared by eval's WhatsApp acceptance tests (EV1): a capturing phone, the fixture cases driven through the real
 * webhook parser and handleInbound, and the 8 rules of docs/WHATSAPP-USE-CASES.md as checks on a chat message.
 * Not a test file itself. Nothing here sends anywhere.
 */
import { randomUUID } from 'node:crypto';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { ChannelError, messageProblems, parseWebhook, telegramProblems, toTelegramRequest, type ChannelKind, type InboundMessage, type MediaSource, type OutboundMessage, type PersonChannel } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { handleInbound, pushChat, settleChatBatch, wordingProblems, type ChatOptions, type IntakeWho } from '../src/index.ts';
import { seedCase, type Seeded, type SeedOptions } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';
import { viaTelegram } from './tg-phone.ts';

export const kit = { access, channels, consistency, agent };
export const WEB = 'https://marsa.example';

export interface Sent { to: string; msg: OutboundMessage; providerMessageId: string; turn: number }

/**
 * The channel a walk-through runs on: what a person's messages look like (a parser from the fixtures' Meta webhook
 * bodies) and the fake phone's kind. WhatsApp reads the bodies as they are; Telegram turns each message into a real
 * Telegram update and reads that back with the real parser (tg-phone.ts).
 */
export interface Driver { kind: Extract<ChannelKind, 'whatsapp' | 'telegram'>; parse(body: unknown): InboundMessage[] }
export const whatsapp: Driver = { kind: 'whatsapp', parse: parseWebhook };
export const telegram: Driver = { kind: 'telegram', parse: (body) => viaTelegram(parseWebhook(body)) };

/** A phone: keeps what was sent, with the turn it was sent in (one turn per inbound message or push run). */
export class Phone implements PersonChannel {
  readonly sent: Sent[] = [];
  turn = 0;
  private next = 5000;
  constructor(readonly kind: Driver['kind'] = 'whatsapp') {}
  async send(to: string, msg: OutboundMessage) {
    // The same checks the real adapter makes: WhatsApp's limits, or Telegram's (the request must also build).
    const p = this.kind === 'telegram' ? telegramProblems(msg) : messageProblems(msg);
    if (p.length) throw new ChannelError(`not sendable: ${p.join('; ')}`);
    if (this.kind === 'telegram') toTelegramRequest(to, msg);
    const providerMessageId = this.kind === 'telegram' ? `${to}:${this.next++}` : `wamid.out.${randomUUID()}`;
    this.sent.push({ to, msg, providerMessageId, turn: this.turn });
    return { providerMessageId };
  }
  texts() { return this.sent.map((x) => x.msg).filter((m): m is Extract<OutboundMessage, { type: 'text' }> => m.type === 'text').map((m) => m.text); }
  cards() { return this.sent.filter((x) => x.msg.type === 'card' && x.msg.buttons.some((b) => b.id.startsWith('d:'))); }
}

export const decisionOf = (m: OutboundMessage) => (m.type === 'card' ? /^d:([0-9a-f-]{36}):/.exec(m.buttons[0]!.id)?.[1] ?? null : null);

export interface Run { db: Db; s: Seeded; phone: Phone; opts: ChatOptions; T: string; owner: string; driver: Driver }

export async function start(db: Db, id: string, seed: SeedOptions = {}, driver: Driver = whatsapp): Promise<Run> {
  const s = await seedCase(db, kit, id, { ...seed, channel: driver.kind });
  const media: MediaSource = {
    fetch: async (mediaId) => {
      const f = Object.values(s.files).find((x) => x.mediaId === mediaId);
      if (!f) throw new Error(`no media ${mediaId}`);
      return { bytes: f.bytes, mimeType: f.mimeType };
    },
  };
  const a = s.companies[s.case.companies[0]!.key]!;
  return { db, s, phone: new Phone(driver.kind), driver, T: a.tenantId, owner: a.users.owner!.id, opts: { webOrigin: WEB, now: s.now, media, batchQuietMs: 3000, schedule: () => {} } };
}

export const at = (r: Run, ms: number) => new Date(r.s.now.getTime() + ms);

/** Every message of one fixture step (and its repeats). */
export async function step(r: Run, stepId: string, opts: Partial<ChatOptions> = {}) {
  const { body, repeat } = r.s.inbound(stepId);
  const out = [];
  for (let i = 0; i < repeat; i++) for (const m of r.driver.parse(body)) { r.phone.turn++; out.push(await handleInbound(r.s.deps, r.phone, m, { ...r.opts, ...opts })); }
  return out;
}

/** One ad hoc webhook from a person (the owner by default). */
export async function post(r: Run, template: string, vars: Record<string, string>, opts: Partial<ChatOptions> = {}, from = r.s.companies.a!.users.owner!.addresses[r.driver.kind]!) {
  const now = opts.now ?? r.s.now;
  const body = webhook(template, { waId: from.replace(/^\+/, ''), profileName: 'Sample', wamid: `wamid.adhoc.${randomUUID()}`, timestamp: String(Math.floor(now.getTime() / 1000)), ...vars });
  const out = [];
  for (const m of r.driver.parse(body)) { r.phone.turn++; out.push(await handleInbound(r.s.deps, r.phone, m, { ...r.opts, ...opts })); }
  return out;
}

/** A tap on a button of a message this phone received. */
export const tap = (r: Run, sent: Sent, buttonTitle: string, opts: Partial<ChatOptions> = {}) => {
  const b = (sent.msg as Extract<OutboundMessage, { type: 'card' }>).buttons.find((x) => x.title === buttonTitle);
  if (!b) throw new Error(`no button "${buttonTitle}" on ${JSON.stringify(sent.msg)}`);
  return post(r, 'button-reply', { buttonId: b.id, buttonTitle: b.title, contextId: sent.providerMessageId }, opts);
};

export async function rows(r: Run, sql: string, args: unknown[] = [], T = r.T) {
  return withTenant(r.db, T, async (tx) => (await tx.query(sql, args)).rows);
}

export async function whoFor(r: Run, company = 'a', user = 'owner'): Promise<IntakeWho> {
  const c = r.s.companies[company]!;
  const u = c.users[user]!;
  const ch = await withTenant(r.db, c.tenantId, (tx) => channels.channelForUser(tx, u.id, r.driver.kind));
  return { tenantId: c.tenantId, ch: ch!, userId: u.id, scope: 'all' };
}

/** Settles every batch this person has (as the timer would), at `ms` after the case's clock. */
export async function settleAll(r: Run, ms: number, company = 'a', user = 'owner') {
  const who = await whoFor(r, company, user);
  const keys = (await rows(r, `SELECT DISTINCT batch_key FROM chat_intake WHERE person_channel_id = $1`, [who.ch.id], who.tenantId)).map((x) => x.batch_key as string);
  r.phone.turn++;
  for (const k of keys) await settleChatBatch(r.s.deps, r.phone, who, k, { ...r.opts, now: at(r, ms) });
}

/** One run of the worker's push loop for this person's chat. */
export async function push(r: Run, ms: number, company = 'a', user = 'owner') {
  const who = await whoFor(r, company, user);
  r.phone.turn++;
  await pushChat(r.s.deps, who.tenantId, { ...who.ch, scope: 'all' }, r.phone, { webOrigin: WEB, now: at(r, ms), batchQuietMs: 3000 });
}

// ───────────────────────── the 8 rules (WHATSAPP-USE-CASES, "The rules every WhatsApp feature must pass") ─────────────────────────

/** The fixed lines that are about no shipment (rule 5 asks a reference only of messages about one). */
const REFERENCE = /\bMRS-\d{4}\b/;
/** A currency next to a number, a margin, or an IBAN-shaped value. Naming a changed field ("changes the IBAN") is allowed. */
const MONEY = /\b(?:USD|QAR|AED|EUR|SAR|OMR|KWD|BHD)\s?\d|\d\s?(?:USD|QAR|AED|EUR|SAR|OMR|KWD|BHD)\b|\bmargin\b|\b[A-Z]{2}\d{2}\s?[A-Z]{4}\s?\d{4}/i;

/** The part of a message that says what happened: the card's own lines, without the "Recommended:" hint the chat adds. */
export function happened(msg: OutboundMessage): string {
  const t = 'text' in msg ? msg.text : '';
  return t.split('\n').filter((l) => l.trim() && !/^Recommended: /.test(l)).join('\n');
}

/** The case's money and bank values as printed (and their number part), which no chat text may carry (rule 6). */
export function moneyValues(s: Seeded): string[] {
  const out = new Set<string>();
  const docs = s.case.companies.flatMap((c) => c.shipments.flatMap((x) => x.documents)).concat((s.case.corrections ?? []).map((c) => c.document));
  for (const d of docs) for (const [, [raw, type]] of Object.entries(d.fields)) {
    if (type !== 'money' && type !== 'iban') continue;
    out.add(raw);
    const num = raw.match(/\d[\d,]*(?:\.\d+)?/)?.[0];
    if (type === 'money' && num) out.add(num.replace(/\.\d+$/, ''));
    if (type === 'iban') out.add(raw.slice(0, 9));
  }
  return [...out];
}

/**
 * Everything wrong with one chat message against the 8 rules, as "rule N: …". Rules 3, 4 and 8 also need the
 * database (see the tests); here they are checked as far as one message shows them.
 */
export function ruleProblems(msg: OutboundMessage, opts: { forbidden?: string[] } = {}): string[] {
  const out: string[] = [];
  const text = happened(msg);
  const words = text.split(/\s+/).filter(Boolean).length;
  const lines = text.split('\n').length;
  // 1. 40 seconds: at most 2 lines (about 50 words) of what happened.
  if (lines > 2) out.push(`rule 1: ${lines} lines`);
  if (words > 50) out.push(`rule 1: ${words} words`);
  // 2. Quick actions only: at most 3 buttons, or one list of up to 10 rows; a decision has buttons, never typing.
  if (msg.type === 'card' && (msg.buttons.length < 1 || msg.buttons.length > 3)) out.push(`rule 2: ${msg.buttons.length} buttons`);
  if (msg.type === 'list' && (msg.rows.length < 1 || msg.rows.length > 10)) out.push(`rule 2: ${msg.rows.length} rows`);
  // 3. No comparing documents in the chat: never asks the person to compare.
  if (/\bcompare\b/i.test(text)) out.push('rule 3: asks to compare documents');
  // 4. Nothing leaves the company from the chat: no outside address in a chat text; a link goes only to the web app.
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) out.push('rule 4: an email address in the text');
  if (msg.type === 'link' && !msg.url.startsWith(WEB)) out.push(`rule 4: a link outside the web app (${msg.url})`);
  // 5. Shipment first: a message about a shipment starts with its reference.
  const ref = REFERENCE.exec(text)?.[0];
  if (ref && !text.startsWith(ref)) out.push(`rule 5: mentions ${ref} but does not start with it`);
  if (msg.type === 'card' && decisionOf(msg) && !ref) out.push('rule 5: a decision card without a reference');
  // 6. Safe on a lock screen: no prices, margins or bank details.
  if (MONEY.test(text)) out.push(`rule 6: money or bank details ("${MONEY.exec(text)![0]}")`);
  for (const f of opts.forbidden ?? []) if (text.includes(f)) out.push(`rule 6: a money or bank value of the shipment ("${f}")`);
  // 7. Nothing to learn: no command to type.
  if (/\b(?:type|send|reply)\s+["“]?(?:status|help|start|stop)\b/i.test(text)) out.push('rule 7: asks for a typed command');
  // 8 is the record (tests check the timeline); the wording rules every chat text passes too (WORDING.md, D-37).
  for (const p of wordingProblems(text.replace(/https?:\/\/\S+/g, 'link'), { allowFirstPerson: true })) out.push(`wording: ${p}`);
  return out;
}
