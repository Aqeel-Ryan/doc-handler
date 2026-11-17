/**
 * TELEGRAM T7, the walk-through: the 10 steps of "Done looks like" in docs/TELEGRAM-PLAN.md, one after another, through
 * Telegram updates (each fixture message becomes a real update that the real parser reads back, with Telegram's ids and
 * packed button data), handleInbound, the intake and the worker's push loop, with a capturing phone that holds every
 * message to Telegram's own limits and builds its Bot API request. It is the WhatsApp walk-through (wa-check.db.test.ts)
 * with the channel as an input. The poll loop's own order (a tap answered first, /start) is unit-tested in apps/worker.
 *
 * Every message sent in the walk is checked against the 8 rules (ruleProblems) and measured. The measurements are
 * printed as one "TG-CHECK" JSON line.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as consistency from '@marsa/module-consistency';
import { toTelegramRequest, type OutboundMessage } from '@marsa/channels';
import { type Db } from '@marsa/db';
import * as agent from '../src/index.ts';
import type { CardPictures } from '../src/build.ts';
import { setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';
import { at, decisionOf, happened, moneyValues, post, push, rows, ruleProblems, settleAll, start, step, tap, telegram, WEB, type Run } from './wa-harness.ts';

let db: Db;
beforeAll(async () => { db = await setupDb(); });

interface Seen { step: number; msg: OutboundMessage }
const seen: Seen[] = [];
const taps: Record<string, number> = {};
const problems: string[] = [];

/** Takes every message this run's phone received since `from`, checks it against the rules and keeps it for the measurements. */
function collect(stepNo: number, r: Run, from = 0) {
  const forbidden = moneyValues(r.s);
  for (const x of r.phone.sent.slice(from)) {
    seen.push({ step: stepNo, msg: x.msg });
    for (const p of ruleProblems(x.msg, { forbidden })) problems.push(`step ${stepNo}: ${p} in ${JSON.stringify(happened(x.msg))}`);
  }
}
const status = async (r: Run, id: string) => (await rows(r, `SELECT status FROM agent_decision WHERE id = $1`, [id]))[0]?.status as string | undefined;
const live = (r: Run) => { r.s.deps.queue.handler = async (job) => { r.s.deps.jobs.push(job.type); await consistency.handleJob(r.s.deps, job); }; };

afterAll(async () => {
  const per = seen.map(({ msg }) => {
    const t = happened(msg);
    return { lines: t ? t.split('\n').length : 0, words: t.split(/\s+/).filter(Boolean).length, buttons: msg.type === 'card' ? msg.buttons.length : msg.type === 'link' ? 1 : 0, rows: msg.type === 'list' ? msg.rows.length : 0 };
  });
  const max = (k: keyof (typeof per)[number]) => Math.max(0, ...per.map((p) => p[k]));
  const mean = (k: keyof (typeof per)[number]) => Math.round((per.reduce((a, p) => a + p[k], 0) / Math.max(1, per.length)) * 10) / 10;
  console.log(`TG-CHECK ${JSON.stringify({ messages: per.length, lines: { max: max('lines'), mean: mean('lines') }, words: { max: max('words'), mean: mean('words') }, buttons: { max: max('buttons'), mean: mean('buttons') }, listRows: { max: max('rows') }, taps, ruleProblems: problems })}`);
  await db.end();
});

describe('TG T7: the walk-through of "Done looks like" on Telegram', () => {
  it('1. one waiting card arrives, not all of them; answering it brings the next one', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    await post(r, 'text', { text: 'Hi' });
    expect(r.phone.cards()).toHaveLength(1);
    const first = r.phone.cards()[0]!;
    await tap(r, first, 'I’ll call them');
    const cards = r.phone.cards();
    expect(cards).toHaveLength(2);
    expect(decisionOf(cards[1]!.msg)).not.toBe(decisionOf(first.msg));
    expect(await status(r, decisionOf(first.msg)!)).toBe('chosen');
    taps['answer a card'] = 1;
    collect(1, r);
  });

  it('2. a swipe-reply "1" to an older card lands on that card, not the newest one', async () => {
    const r = await start(db, 'older-card-quoted', {}, telegram);
    const cards = r.s.companies.a!.cards;
    await step(r, 'quoted-1');
    // Option 1 on the older card is Add contact (it opens the web, so the card stays open); what matters is which card it answered.
    const inbound = await rows(r, `SELECT decision_id FROM channel_message WHERE direction = 'in'`);
    expect(inbound.map((x) => x.decision_id)).toEqual([cards['chase:cfs_operator']]);
    expect(r.phone.texts()[0]).toMatch(/^MRS-4448: open it here: https:\/\/marsa\.example\/shipments\//);
    expect(await status(r, cards['chase:shipper']!)).toBe('open');
    const before = r.phone.sent.length;
    await step(r, 'bare-1'); // a bare "1" with more than one card waiting applies to none
    expect(await status(r, cards['chase:shipper']!)).toBe('open');
    taps['answer an older card'] = 1;
    collect(2, r, 0);
    expect(r.phone.sent.length).toBeGreaterThan(before);
  });

  it('3. three files with the caption MRS-4448: one "Received 3 files. Reading them."; the snapshot once all 3 are read', async () => {
    const r = await start(db, 'intake', {}, telegram);
    await step(r, 'three-files');
    await settleAll(r, 4000);
    expect(r.phone.texts()).toEqual(['MRS-4448 · Received 3 files. Reading them.']);
    await push(r, 10_000); // not read yet: no snapshot
    expect(r.phone.sent.filter((x) => x.msg.type === 'card')).toHaveLength(0);
    await rows(r, `UPDATE document SET status = 'applied' WHERE shipment_id = $1`, [r.s.companies.a!.shipments['MRS-4448']!.id]);
    await push(r, 20_000);
    await push(r, 30_000);
    const snaps = r.phone.sent.filter((x) => x.msg.type === 'card' && x.msg.buttons.some((b) => b.id.startsWith('snap:')));
    expect(snaps).toHaveLength(1);
    expect(happened(snaps[0]!.msg)).toMatch(/^MRS-4448 · 3 documents read\./);
    taps['forward 3 files and get the snapshot'] = 0;
    collect(3, r);
  });

  it('4. a file with no caption: recent shipments plus "File it later on the web"; a pick files it there, "later" puts it on the unfiled list', async () => {
    for (const choice of ['shipment', 'later'] as const) {
      const r = await start(db, 'intake-no-caption', {}, telegram);
      await step(r, 'no-caption');
      await settleAll(r, 4000);
      const list = r.phone.sent.find((x) => x.msg.type === 'list')!;
      expect(list).toBeDefined();
      const rowsOf = (list.msg as Extract<OutboundMessage, { type: 'list' }>).rows;
      expect(rowsOf.length).toBeLessThanOrEqual(6);
      expect(rowsOf.at(-1)!.title).toMatch(/later/i);
      const row = choice === 'later' ? rowsOf.at(-1)! : rowsOf[0]!;
      await post(r, 'list-reply', { rowId: row.id, rowTitle: row.title, rowDescription: row.description ?? '', contextId: list.providerMessageId }, { now: at(r, 6000) });
      const intake = (await rows(r, `SELECT state, shipment_id FROM chat_intake`))[0]!;
      if (choice === 'later') {
        expect(intake.state).toBe('unfiled');
        expect(r.phone.sent.at(-1)!.msg).toMatchObject({ type: 'link', url: `${WEB}/mail/unfiled` });
      } else {
        expect(intake.state).toBe('filed');
        expect(intake.shipment_id).toBe(/:([0-9a-f-]{36})$/.exec(row.id)![1]);
      }
      collect(4, r);
    }
    taps['file a forward with no caption'] = 1;
  });

  it('5. a correction that fixes the gross weight (1 change): Accept replaces it, reconciliation closes the problem, the card goes', async () => {
    const r = await start(db, 'correction-one-change', {}, telegram);
    live(r);
    const pid = r.s.companies.a!.corrections['pl-v2']!.proposalId!;
    const card = (await agent.waitingCards(db, r.T, r.owner, r.s.now, 50)).cards.find((c) => c.subject_key === `replace:${pid}`)!;
    expect(card.question).toMatch(/^MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800\.00 kg, matching the other \d+ documents\.\nAccepting it closes the problem\.$/);
    expect(card.options.map((o) => o.label)).toEqual(['Accept', 'Open document', 'Not now']);
    await post(r, 'button-reply', { buttonId: agent.buttonId(card.id, 'accept'), buttonTitle: 'Accept', contextId: 'wamid.card' });
    expect(r.phone.texts().at(-1)).toBe('MRS-4448: packing list replaced. Checking it again.');
    const target = r.s.companies.a!.shipments['MRS-4448']!.docs.pl!.documentId;
    expect((await rows(r, `SELECT count(*)::int AS n FROM document_version WHERE document_id = $1`, [target]))[0].n).toBe(2);
    expect((await rows(r, `SELECT state FROM finding WHERE rule_id = 'R6.gross_weight'`))[0].state).toBe('resolved');
    const open = (await agent.waitingCards(db, r.T, r.owner, at(r, 60_000), 50)).cards.map((c) => c.subject_key);
    expect(open).not.toContain(`replace:${pid}`);
    expect(open).not.toContain('chase:shipper');
    taps['accept a correction'] = 1;
    seen.push({ step: 5, msg: { type: 'card', text: card.question, buttons: card.options.map((o) => ({ id: o.id, title: o.label })) } });
    collect(5, r);
  });

  it('6. a correction that changes 5 values, or the consignee, gets Open document · Not now and no Accept', async () => {
    for (const id of ['correction-five-changes', 'correction-consignee']) {
      const r = await start(db, id, {}, telegram);
      const pid = r.s.companies.a!.corrections['pl-v2']!.proposalId!;
      const card = (await agent.waitingCards(db, r.T, r.owner, r.s.now, 50)).cards.find((c) => c.subject_key === `replace:${pid}`)!;
      expect(card.options.map((o) => o.label), id).toEqual(['Open document', 'Not now']);
      expect(card.question, id).toMatch(/^MRS-4448 · /);
      seen.push({ step: 6, msg: { type: 'card', text: card.question, buttons: card.options.map((o) => ({ id: o.id, title: o.label })) } });
      for (const p of ruleProblems({ type: 'card', text: card.question, buttons: card.options.map((o) => ({ id: o.id, title: o.label })) }, { forbidden: moneyValues(r.s) })) problems.push(`step 6 (${id}): ${p}`);
    }
  });

  it('7. "status MRS-4448" returns the snapshot, and every number in it exists in the shipment record', async () => {
    const r = await start(db, 'snapshot', {}, telegram);
    await post(r, 'text', { text: 'status MRS-4448' });
    await post(r, 'text', { text: 'MRS-4448' });
    const [a, b] = r.phone.sent.map((x) => x.msg);
    expect(a).toEqual(b);
    const data = await agent.snapshotData(db, r.T, r.s.companies.a!.shipments['MRS-4448']!.id);
    expect(agent.numberProblems(happened(a!), data!)).toEqual([]);
    expect(happened(a!)).not.toBe('MRS-4448 · Open the shipment for its status.');
    taps['ask for a status'] = 0;
    collect(7, r);
  });

  it('8. Check and send opens the signed-in confirm page; nothing is sent from the chat', async () => {
    const r = await start(db, 'correction-still-wrong', {}, telegram);
    const pid = r.s.companies.a!.corrections['pl-v2']!.proposalId!;
    const card = (await agent.waitingCards(db, r.T, r.owner, r.s.now, 50)).cards.find((c) => c.subject_key === `replace:${pid}`)!;
    await post(r, 'button-reply', { buttonId: agent.buttonId(card.id, 'send'), buttonTitle: 'Check and send', contextId: 'wamid.card' });
    expect(r.phone.texts().at(-1)).toBe(`MRS-4448: check the message, then send it here: ${WEB}/decisions/confirm/${card.id}`);
    expect((await rows(r, `SELECT count(*)::int AS n FROM outbound_message`))[0].n).toBe(0);
    expect(await status(r, card.id)).toBe('open');
    taps['check and send (to the confirm page)'] = 1;
    collect(8, r);
  });

  it('9. a number that is not linked gets no reply; the same webhook twice has one effect', async () => {
    const u = await start(db, 'unknown-number', {}, telegram);
    await step(u, 'stranger');
    await step(u, 'unverified');
    expect(u.phone.sent).toEqual([]);
    expect(await status(u, u.s.companies.a!.cards['chase:shipper']!)).toBe('open');

    const d = await start(db, 'duplicate-webhook', {}, telegram);
    await step(d, 'call-twice');
    expect((await rows(d, `SELECT count(*)::int AS n FROM agent_decision WHERE status = 'chosen'`))[0].n).toBe(1);
    expect(d.phone.texts().filter((t) => !t.startsWith('Tap an option'))).toHaveLength(1);
    collect(9, d);
  });

  it('10. a "Check this reading" card arrives with a picture of the printed value; money and bank readings go to the web with no value', async () => {
    // A stand-in for storedCrops: the real crop is checked pixel by pixel in apps/api/test/wa-unfiled.db.test.ts (V-CORR5).
    const pictures: CardPictures = { crop: async (src) => ({ objectKey: `tenants/${src.tenantId}/card-images/${src.versionId}-${src.fieldId}-x.png`, mimeType: 'image/png' }) };
    const r = await start(db, 'reading-check', { pictures: () => pictures }, telegram);
    const { cards } = await agent.waitingCards(db, r.T, r.owner, r.s.now, 50, { pictures });
    const reading = cards.filter((c) => c.subject_key.startsWith('read:') || /reads|needs a check/.test(c.question));
    const withImage = reading.filter((c) => (c.evidence as { image?: unknown }).image);
    expect(withImage.length).toBeGreaterThanOrEqual(1);
    for (const c of withImage) expect(c.options.map((o) => o.label)).toEqual(['Reading is right', 'Not on document', 'Open document']);
    for (const c of reading.filter((x) => /needs a check on the web\.$/.test(x.question))) {
      expect((c.evidence as { image?: unknown }).image).toBeUndefined();
      expect(c.options.map((o) => o.label)).toEqual(['Open document', 'Not now']);
    }
    // The delivered card carries the picture on the message itself (Telegram: one sendPhoto with the caption and the buttons).
    await post(r, 'text', { text: 'Hi' }, { pictures });
    const delivered = r.phone.sent.filter((x) => x.msg.type === 'card');
    let pictured = delivered.find((x) => x.msg.type === 'card' && x.msg.image);
    for (let i = 0; i < 6 && !pictured; i++) {
      const last = delivered.at(-1)!;
      const b = (last.msg as Extract<OutboundMessage, { type: 'card' }>).buttons.find((x) => x.title === 'Not now' || x.title === 'Reading is right');
      if (!b) break;
      await tap(r, last, b.title, { pictures });
      delivered.splice(0, delivered.length, ...r.phone.sent.filter((x) => x.msg.type === 'card'));
      pictured = delivered.find((x) => x.msg.type === 'card' && x.msg.image);
    }
    expect(pictured).toBeDefined();
    // Picture and buttons in ONE message: a sendPhoto whose caption is the card's text and whose keyboard is its buttons.
    const req = toTelegramRequest(pictured!.to, pictured!.msg);
    const card = pictured!.msg as Extract<OutboundMessage, { type: 'card' }>;
    expect(req.method).toBe('sendPhoto');
    expect(req.params.caption).toBe(card.text);
    expect((req.params.reply_markup as { inline_keyboard: unknown[][] }).inline_keyboard).toHaveLength(card.buttons.length);
    expect(req.photo).toEqual({ objectKey: card.image!.objectKey, mimeType: 'image/png' });
    taps['answer a reading check'] = 1;
    collect(10, r);
  });

  it('every message goes to the person’s own chat id, and its provider id is <chat>:<message> (unique across chats)', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    await post(r, 'text', { text: 'Hi' });
    const owner = r.s.companies.a!.users.owner!.addresses.telegram!;
    expect(owner).toMatch(/^[1-9][0-9]{0,19}$/);
    expect(r.phone.sent.length).toBeGreaterThan(0);
    for (const x of r.phone.sent) {
      expect(x.to).toBe(owner);
      expect(x.providerMessageId).toMatch(new RegExp(`^${owner}:\\d+$`));
    }
    const logged = await rows(r, `SELECT kind, direction, provider_message_id FROM channel_message`);
    expect(new Set(logged.map((l) => l.kind))).toEqual(new Set(['telegram']));
    expect(logged.filter((l) => l.direction === 'in').map((l) => l.provider_message_id)[0]).toMatch(new RegExp(`^${owner}:\\d+$`));
  });

  it('a tap is recorded as telegram on the card, and the pushed cards need no 24-hour window', async () => {
    const r = await start(db, 'two-problems', {}, telegram);
    await post(r, 'text', { text: 'Hi' });
    await tap(r, r.phone.cards()[0]!, 'I’ll call them');
    expect((await rows(r, `SELECT chosen_via FROM agent_decision WHERE status = 'chosen'`)).map((x) => x.chosen_via)).toEqual(['telegram']);
    // Months later with no message from the person since: the next card still goes (WhatsApp would need a template).
    await rows(r, `UPDATE person_channel SET last_inbound_at = $1 WHERE kind = 'telegram'`, [new Date(r.s.now.getTime() - 90 * 86_400_000)]);
    const before = r.phone.sent.length;
    await push(r, 30 * 86_400_000);
    expect(r.phone.sent.slice(before).filter((x) => x.msg.type === 'template')).toEqual([]);
  });

  it('every message in the walk passes the 8 rules', () => {
    expect(problems).toEqual([]);
  });
});
