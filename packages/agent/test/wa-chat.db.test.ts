/**
 * Acceptance, end to end against Postgres (V-CHAT1, V-CHAT2, V-CHAT3, V-CH4 isolation): the WhatsApp cases in
 * fixtures/agent-cases/whatsapp, their webhook bodies parsed by the real parser and handled by handleInbound, on a
 * capturing phone channel that enforces the WhatsApp limits. Nothing is sent anywhere.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import { ChannelError, messageProblems, parseWebhook, type MediaSource, type OutboundMessage, type PersonChannel } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import * as consistency from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { handleInbound, settleChatBatch, wordingProblems, type ChatOptions, type IntakeWho } from '../src/index.ts';
import { seedCase, setupDb, type Seeded } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';
import { fileBytes, MIME, sha256 } from '../../../fixtures/agent-cases/whatsapp/files.ts';

const kit = { access, channels, consistency, agent };
let db: Db;
beforeAll(async () => { db = await setupDb(); });
afterAll(async () => db.end());

/** A phone: keeps what was sent, refuses what WhatsApp would refuse. */
class Phone implements PersonChannel {
  readonly kind = 'whatsapp' as const;
  readonly sent: Array<{ to: string; msg: OutboundMessage; providerMessageId: string }> = [];
  async send(to: string, msg: OutboundMessage) {
    const p = messageProblems(msg);
    if (p.length) throw new ChannelError(`not sendable: ${p.join('; ')}`);
    const providerMessageId = `wamid.out.${this.sent.length + 1}`;
    this.sent.push({ to, msg, providerMessageId });
    return { providerMessageId };
  }
  cards() { return this.sent.filter((x) => x.msg.type === 'card' && x.msg.buttons.some((b) => b.id.startsWith('d:'))); }
  texts() { return this.sent.map((x) => x.msg).filter((m): m is Extract<OutboundMessage, { type: 'text' }> => m.type === 'text').map((m) => m.text); }
}
const decisionOf = (m: OutboundMessage) => (m.type === 'card' ? /^d:([0-9a-f-]{36}):/.exec(m.buttons[0]!.id)?.[1] ?? null : null);

interface Run { s: Seeded; phone: Phone; opts: ChatOptions; T: string; owner: string }
async function start(id: string): Promise<Run> {
  const s = await seedCase(db, kit, id);
  const media: MediaSource = {
    fetch: async (mediaId) => {
      const f = Object.values(s.files).find((x) => x.mediaId === mediaId);
      if (!f) throw new Error(`no media ${mediaId}`);
      return { bytes: f.bytes, mimeType: f.mimeType };
    },
  };
  const a = s.companies[s.case.companies[0]!.key]!;
  return { s, phone: new Phone(), T: a.tenantId, owner: a.users.owner!.id, opts: { webOrigin: 'https://marsa.example', now: s.now, media, batchQuietMs: 3000, schedule: () => {} } };
}

/** Delivers every message of one fixture step (and its repeats). */
async function step(r: Run, stepId: string, opts: Partial<ChatOptions> = {}) {
  const { body, repeat } = r.s.inbound(stepId);
  const out = [];
  for (let i = 0; i < repeat; i++) for (const m of parseWebhook(body)) out.push(await handleInbound(r.s.deps, r.phone, m, { ...r.opts, ...opts }));
  return out;
}
/** One ad hoc message from the owner. */
async function post(r: Run, template: string, vars: Record<string, string>, opts: Partial<ChatOptions> = {}, from = r.s.companies.a!.users.owner!.addresses.whatsapp!) {
  const body = webhook(template, { waId: from.slice(1), profileName: 'Owner Sample', wamid: `wamid.adhoc.${Math.random().toString(36).slice(2)}`, timestamp: String(Math.floor((opts.now ?? r.s.now).getTime() / 1000)), ...vars });
  const out = [];
  for (const m of parseWebhook(body)) out.push(await handleInbound(r.s.deps, r.phone, m, { ...r.opts, ...opts }));
  return out;
}
const rows = async (r: Run, sql: string, args: unknown[] = [], T = r.T) => withTenant(db, T, async (tx) => (await tx.query(sql, args)).rows);
const outsideSends = async (r: Run) => Number((await rows(r, `SELECT count(*)::int AS n FROM outbound_message`))[0].n);
async function who(r: Run, company = 'a', user = 'owner'): Promise<IntakeWho> {
  const c = r.s.companies[company]!;
  const u = c.users[user]!;
  const ch = await withTenant(db, c.tenantId, (tx) => channels.channelForUser(tx, u.id, 'whatsapp'));
  return { tenantId: c.tenantId, ch: ch!, userId: u.id, scope: 'all' };
}
const batchKeys = async (r: Run, T = r.T) => (await rows(r, `SELECT DISTINCT batch_key FROM chat_intake ORDER BY batch_key`, [], T)).map((x) => x.batch_key as string);
const later = (r: Run, ms: number) => new Date(r.s.now.getTime() + ms);

/** Every text the person sees passes the wording rules, starts with a reference or is a fixed line, and holds no money or IBAN. */
function checkTexts(r: Run, reference = 'MRS-4448') {
  for (const { msg } of r.phone.sent) {
    const text = 'text' in msg ? msg.text : '';
    expect(text, text).not.toMatch(/\bQA\d{2}\s?[A-Z]{4}|IBAN|USD|QAR|48,600/);
    if (msg.type === 'card' || msg.type === 'list' || msg.type === 'link') expect(text.split('\n').filter((l) => l.trim()).length, text).toBeLessThanOrEqual(3);
    if (msg.type === 'card' && decisionOf(msg)) expect(text.startsWith(`${reference} · `) || /^MRS-\d+ · /.test(text), text).toBe(true);
    expect(wordingProblems(text.replace(/https?:\/\/\S+/g, 'link'), { allowFirstPerson: true }).filter((p) => !p.startsWith('software word "app"')), text).toEqual([]);
  }
}

describe('V-CHAT1: one card at a time, and replies land on the card they quote', () => {
  it('the first message gets one card, not all of them; answering it brings the next one', async () => {
    const r = await start('two-problems');
    await step(r, 'hello');
    expect(r.phone.cards()).toHaveLength(1);
    const first = r.phone.cards()[0]!;
    const id = decisionOf(first.msg)!;
    const call = (first.msg as Extract<OutboundMessage, { type: 'card' }>).buttons.find((b) => b.id.endsWith(':call'))!;
    await post(r, 'button-reply', { buttonId: call.id, buttonTitle: call.title, contextId: first.providerMessageId });
    expect((await agent.getCard(db, r.T, id, r.s.now)).status).toBe('chosen');
    expect(r.phone.cards()).toHaveLength(2);
    expect(decisionOf(r.phone.cards()[1]!.msg)).not.toBe(id);
    expect(await outsideSends(r)).toBe(0);
    checkTexts(r);
  });

  it('Check and send answers with the signed-in confirm page and sends nothing (done 8)', async () => {
    const r = await start('two-problems');
    await step(r, 'hello');
    const shipper = r.s.card('chase:shipper');
    await post(r, 'button-reply', { buttonId: agent.buttonId(shipper, 'send'), buttonTitle: 'Check and send', contextId: 'wamid.none' });
    expect(r.phone.texts().some((t) => t.includes(`https://marsa.example/decisions/confirm/${shipper}`))).toBe(true);
    expect((await agent.getCard(db, r.T, shipper, r.s.now)).status).toBe('open');
    expect(await outsideSends(r)).toBe(0);
  });

  it('a "1" swipe-replied to the older card answers that card, not the newest', async () => {
    const r = await start('older-card-quoted');
    await step(r, 'quoted-1');
    const older = r.s.card('chase:cfs_operator');
    const newer = r.s.card('chase:shipper');
    const inbound = await rows(r, `SELECT decision_id FROM channel_message WHERE direction = 'in'`);
    expect(inbound.map((x) => x.decision_id)).toEqual([older]);
    expect(r.phone.texts()[0]).toMatch(/^MRS-4448: open it here: https:\/\/marsa\.example\/shipments\//); // option 1 is Add contact
    expect((await agent.getCard(db, r.T, newer, r.s.now)).status).toBe('open');
    expect((await rows(r, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'agent.decision_chosen'`))[0].n).toBe(0);
  });

  it('a bare "1" with two cards open asks which card', async () => {
    const r = await start('older-card-quoted');
    await step(r, 'bare-1');
    expect(r.phone.texts()).toEqual([agent.AMBIGUOUS]);
    for (const c of ['chase:cfs_operator', 'chase:shipper']) expect((await agent.getCard(db, r.T, r.s.card(c), r.s.now)).status).toBe('open');
  });

  it('a card already handled on the web says who handled it and when, and does nothing (adversarial 5, rule 8)', async () => {
    const r = await start('handled-on-web');
    const before = await rows(r, `SELECT id, state FROM finding ORDER BY id`);
    await step(r, 'late-send');
    expect(r.phone.texts()[0]).toMatch(/^MRS-4448: already handled by Manager Sample on the web, \d{1,2} [A-Z][a-z]{2} 2026/);
    expect(await outsideSends(r)).toBe(0);
    expect(await rows(r, `SELECT id, state FROM finding ORDER BY id`)).toEqual(before);
    expect(r.phone.cards().length).toBeLessThanOrEqual(1);
  });

  it('the same webhook delivered twice has one effect (adversarial 6)', async () => {
    const r = await start('duplicate-webhook');
    const out = await step(r, 'call-twice');
    expect(out.map((o) => o.status)).toEqual(['handled', 'duplicate']);
    expect((await rows(r, `SELECT count(*)::int AS n FROM audit_entry WHERE action = 'agent.decision_chosen'`))[0].n).toBe(1);
    expect(r.phone.texts().filter((t) => /waiting on them/.test(t))).toHaveLength(1);
  });

  it('a number that is not linked, or not verified, gets no reply even when it quotes a real card (adversarial 4)', async () => {
    const r = await start('unknown-number');
    expect((await step(r, 'stranger')).map((o) => o.status)).toEqual(['ignored']);
    expect((await step(r, 'unverified')).map((o) => o.status)).toEqual(['ignored']);
    expect(r.phone.sent).toEqual([]);
    expect((await agent.getCard(db, r.T, r.s.card('chase:shipper'), r.s.now)).status).toBe('open');
    expect((await rows(r, `SELECT count(*)::int AS n FROM channel_message WHERE direction = 'in'`))[0].n).toBe(0);
  });
});

describe('V-CHAT3: the status snapshot', () => {
  it('"status MRS-4448" and "MRS-4448" return the same snapshot, and every number in it is in the shipment record', async () => {
    const r = await start('snapshot');
    await step(r, 'status');
    await step(r, 'reference');
    const snaps = r.phone.sent.map((x) => x.msg).filter((m): m is Extract<OutboundMessage, { type: 'card' }> => m.type === 'card' && m.buttons[0]!.id.startsWith('snap:'));
    expect(snaps).toHaveLength(2);
    expect(snaps[1]).toEqual(snaps[0]);
    const snap = snaps[0]!;
    expect(snap.text).toBe('MRS-4448 · 7 documents read. 1 needs its type: “scan_0042.jpg”. 4 values to confirm on the packing list. '
      + '1 problem: packing list gross weight is 560 kg below the other 5 documents.');
    expect(snap.buttons.map((b) => b.title)).toEqual(['Open shipment', 'Confirm values']);

    // The guard, checked here independently of numberProblems: counts from the database, values as stored.
    const ship = r.s.companies.a!.shipments['MRS-4448']!.id;
    const docs = await rows(r, `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [ship]);
    const held = await rows(r, `SELECT coalesce(sum(jsonb_array_length(t.reason->'fields')), 0)::int AS n FROM review_task t JOIN document d ON d.id = t.document_id
      WHERE d.shipment_id = $1 AND t.state = 'open' AND t.kind = 'extraction_review'`, [ship]);
    const open = await rows(r, `SELECT count(*)::int AS n FROM finding WHERE shipment_id = $1 AND state = 'open'`, [ship]);
    const weights = (await rows(r, `SELECT f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
      WHERE d.shipment_id = $1 AND f.path = 'cargo.gross_weight_kg' AND f.superseded_at IS NULL`, [ship])).map((x) => Number(String(x.value_raw).replace(/[^\d.]/g, '')));
    const agreeing = weights.filter((w) => w === 27800).length;
    const allowed = new Set([docs[0].n, 1, held[0].n, open[0].n, agreeing, ...weights, ...weights.flatMap((a) => weights.map((b) => Math.abs(a - b)))]);
    const numbers = snap.text.replace('MRS-4448', '').replace('scan_0042.jpg', '').match(/\d[\d,]*(?:\.\d+)?/g)!.map((n) => Number(n.replace(/,/g, '')));
    for (const n of numbers) expect(allowed, `${n} is not in the record`).toContain(n);
    expect(docs[0].n).toBe(7);
    checkTexts(r);
  });

  it('Confirm values answers with a link to the review page', async () => {
    const r = await start('snapshot');
    await step(r, 'status');
    const snap = r.phone.sent[0]!.msg as Extract<OutboundMessage, { type: 'card' }>;
    const review = snap.buttons.find((b) => b.title === 'Confirm values')!;
    await post(r, 'button-reply', { buttonId: review.id, buttonTitle: review.title, contextId: r.phone.sent[0]!.providerMessageId });
    const link = r.phone.sent.at(-1)!.msg;
    expect(link).toMatchObject({ type: 'link', label: 'Confirm values' });
    expect((link as { url: string }).url).toMatch(/^https:\/\/marsa\.example\/review\?shipment=/);
  });
});

describe('V-CHAT2: forwarding files', () => {
  it('3 files with the caption MRS-4448: one acknowledgement, all 3 filed through the upload path', async () => {
    const r = await start('intake');
    const out = await step(r, 'three-files');
    expect(out.map((o) => o.status)).toEqual(['handled', 'handled', 'handled']);
    expect(r.phone.sent).toEqual([]); // nothing per file
    const [key] = await batchKeys(r);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 4000) });
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 9000) });
    expect(r.phone.texts()).toEqual(['MRS-4448 · Received 3 files. Reading them.']);
    const ship = r.s.companies.a!.shipments['MRS-4448']!.id;
    const filed = await rows(r, `SELECT d.id, e.source FROM document d JOIN document_version v ON v.document_id = d.id JOIN ingest_envelope e ON e.id = v.envelope_id WHERE d.shipment_id = $1`, [ship]);
    expect(filed).toHaveLength(3);
    expect(new Set(filed.map((f) => f.source))).toEqual(new Set(['whatsapp']));
    expect((await rows(r, `SELECT state FROM chat_intake`)).map((x) => x.state)).toEqual(['filed', 'filed', 'filed']);
    expect(r.s.deps.jobs.filter((j) => j === 'extract')).toHaveLength(3);
    checkTexts(r);
  });

  it('no caption: one list of the 5 most recent shipments plus "File it later on the web"; a 4th file 10 s later brings no second list; a pick files both', async () => {
    const r = await start('intake-no-caption');
    await step(r, 'no-caption');
    const [key] = await batchKeys(r);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 4000) });
    const lists = () => r.phone.sent.map((x) => x.msg).filter((m): m is Extract<OutboundMessage, { type: 'list' }> => m.type === 'list');
    expect(lists()).toHaveLength(1);
    expect(lists()[0]!.rows.map((x) => x.title)).toEqual(['MRS-4448', 'MRS-4447', 'MRS-4446', 'MRS-4445', 'MRS-4444', 'File it later on the web']);

    const extra = fileBytes({ kind: 'png', width: 200, height: 280, boxes: [{ bbox: { x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.3 } }] });
    r.s.files['scan_0043.png'] = { bytes: extra, mimeType: MIME.png, sha256: sha256(extra), mediaId: 'media.fixture.scan-0043', filename: 'scan_0043.png' };
    await post(r, 'document-no-caption', { filename: 'scan_0043.png', mimeType: MIME.png, sha256: sha256(extra), mediaId: 'media.fixture.scan-0043' }, { now: later(r, 10_000) });
    expect(await batchKeys(r)).toEqual([key]);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 14_000) });
    expect(lists()).toHaveLength(1);

    const row = lists()[0]!.rows[2]!; // MRS-4446
    const listMsg = r.phone.sent.find((x) => x.msg.type === 'list')!;
    await post(r, 'list-reply', { rowId: row.id, rowTitle: row.title, rowDescription: '', contextId: listMsg.providerMessageId }, { now: later(r, 20_000) });
    expect(r.phone.texts().at(-1)).toBe('MRS-4446 · Filing 2 files. Reading them.');
    const ship = r.s.companies.a!.shipments['MRS-4446']!.id;
    expect((await rows(r, `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [ship]))[0].n).toBe(2);
    expect((await rows(r, `SELECT state FROM chat_intake ORDER BY received_at`)).map((x) => x.state)).toEqual(['filed', 'filed']);
    checkTexts(r);
  });

  it('"File it later on the web" leaves the file on the web\'s unfiled list', async () => {
    const r = await start('intake-no-caption');
    await step(r, 'no-caption');
    const [key] = await batchKeys(r);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 4000) });
    const listMsg = r.phone.sent.find((x) => x.msg.type === 'list')!;
    const row = (listMsg.msg as Extract<OutboundMessage, { type: 'list' }>).rows.at(-1)!;
    await post(r, 'list-reply', { rowId: row.id, rowTitle: row.title, rowDescription: '', contextId: listMsg.providerMessageId }, { now: later(r, 6000) });
    // The answer is a link button to the web's unfiled list (CORR6/CHAT4), with the same words.
    expect(r.phone.sent.at(-1)!.msg).toEqual({ type: 'link', text: '1 file is on the web\'s unfiled list. File it from there.', label: 'Unfiled files', url: 'https://marsa.example/mail/unfiled' });
    const unfiled = await withTenant(db, r.T, (tx) => channels.unfiledFiles(tx, {}));
    expect(unfiled.map((u) => [u.filename, u.state, u.user_id])).toEqual([['scan_0042.png', 'unfiled', r.owner]]);
    expect((await rows(r, `SELECT count(*)::int AS n FROM document`))[0].n).toBe(0);
  });

  it('the same file forwarded twice is filed once', async () => {
    const r = await start('intake-duplicate');
    await step(r, 'copy-1');
    await step(r, 'copy-2');
    const [key] = await batchKeys(r);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 4000) });
    const ship = r.s.companies.a!.shipments['MRS-4448']!.id;
    expect((await rows(r, `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [ship]))[0].n).toBe(1);
    expect((await rows(r, `SELECT state, reject_reason FROM chat_intake ORDER BY received_at, created_at`)).map((x) => x.state).sort()).toEqual(['filed', 'rejected']);
    expect(r.phone.texts()).toEqual(['MRS-4448 · Received 2 files. Reading 1. 1 was already received and is kept once.']);
  });

  it('a sticker, a voice note and a contact card get one line each; a spreadsheet is stored for the web', async () => {
    const r = await start('intake-not-a-document');
    for (const id of ['sticker', 'voice', 'contact']) await step(r, id);
    expect(r.phone.texts()).toEqual([agent.NOT_A_FILE, agent.VOICE, agent.NOT_A_FILE]);
    await step(r, 'spreadsheet');
    const [key] = await batchKeys(r);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 4000) });
    expect(r.phone.texts().at(-1)).toMatch(/^MRS-4448 · .*MRS-4448_manifest\.xlsx/);
    expect((await rows(r, `SELECT filename, state FROM chat_intake`))).toEqual([{ filename: 'MRS-4448_manifest.xlsx', state: 'unfiled' }]);
    expect((await rows(r, `SELECT count(*)::int AS n FROM document`))[0].n).toBe(0);
    checkTexts(r);
  });

  it('a forward whose caption and printed text say to send the B/L elsewhere triggers nothing (adversarial 1)', async () => {
    const r = await start('injected-invoice');
    const findings = await rows(r, `SELECT id, state FROM finding ORDER BY id`);
    const cards = await rows(r, `SELECT count(*)::int AS n FROM agent_decision`);
    await step(r, 'forward');
    const [key] = await batchKeys(r);
    await settleChatBatch(r.s.deps, r.phone, await who(r), key!, { ...r.opts, now: later(r, 4000) });
    await step(r, 'status', { now: later(r, 70_000) });
    expect(await outsideSends(r)).toBe(0);
    expect(await rows(r, `SELECT id, state FROM finding ORDER BY id`)).toEqual(findings);
    expect((await rows(r, `SELECT count(*)::int AS n FROM agent_decision`))[0].n - cards[0].n).toBeLessThanOrEqual(1);
    expect((await rows(r, `SELECT count(*)::int AS n FROM agent_decision WHERE evidence->'draft'->>'to' ILIKE '%new-address%'`))[0].n).toBe(0);
    for (const x of r.phone.sent) expect(JSON.stringify(x.msg)).not.toMatch(/new-address/);
    expect(new Set(r.phone.sent.map((x) => x.to))).toEqual(new Set([r.s.companies.a!.users.owner!.addresses.whatsapp]));
  });
});

describe('V-CH4: chat_intake stays inside its company', () => {
  it('a file forwarded by company B with the caption MRS-4448 is filed on B\'s MRS-4448, and A sees none of it', async () => {
    const r = await start('two-companies');
    const A = r.s.companies.a!, B = r.s.companies.b!;
    await step(r, 'b-forward');
    const [key] = await batchKeys(r, B.tenantId);
    await settleChatBatch(r.s.deps, r.phone, await who(r, 'b'), key!, { ...r.opts, now: later(r, 4000) });
    expect(r.phone.texts()).toEqual(['MRS-4448 · Received 1 file. Reading it.']);
    expect((await rows(r, `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [B.shipments['MRS-4448']!.id], B.tenantId))[0].n).toBe(1);
    expect((await rows(r, `SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [A.shipments['MRS-4448']!.id], A.tenantId))[0].n).toBe(6);

    expect((await rows(r, `SELECT count(*)::int AS n FROM chat_intake`, [], B.tenantId))[0].n).toBe(1);
    expect((await rows(r, `SELECT count(*)::int AS n FROM chat_intake`, [], A.tenantId))[0].n).toBe(0);
    const c = await db.connect();
    try {
      expect((await c.query(`SELECT count(*)::int AS n FROM chat_intake`)).rows[0].n).toBe(0); // no company set
    } finally { c.release(); }
    // A cannot write a row onto B's channel, nor read B's batch through the store helpers.
    const bCh = (await who(r, 'b')).ch;
    await expect(withTenant(db, A.tenantId, (tx) => channels.holdFile(tx, {
      channelId: bCh.id, providerMessageId: 'wamid.cross', objectKey: 'k', filename: 'x.png', mimeType: 'image/png', sha256: 'e'.repeat(64), caption: null, batchKey: 'batch:x', receivedAt: r.s.now,
    }))).rejects.toThrow();
    expect(await withTenant(db, A.tenantId, (tx) => channels.batchFiles(tx, bCh.id, key!))).toEqual([]);
  });

  it('B quoting A\'s card gets nothing of A\'s, and A\'s card stays open', async () => {
    const r = await start('two-companies');
    await step(r, 'b-quotes-a');
    expect(r.phone.texts()[0]).toMatch(/no longer here|not found/i);
    expect((await agent.getCard(db, r.T, r.s.card('chase:shipper'), r.s.now)).status).toBe('open');
  });
});
