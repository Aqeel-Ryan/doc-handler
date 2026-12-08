import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { can } from '@spot/access';
import { AqeelOff, ask, runDeferred, type AqeelUser, type AskResult, type CardView, type Rec } from '@spot/aqeel/service';
import type { Call } from '@spot/aqeel';
import { withTenant } from '@spot/db';
import { audit } from '@spot/kernel';
import { fetchOriginal as realFetch } from '@spot/mail';
import {
  approvalFor, approvalWords, awaitingReason, claimPress, claimStaffEvents, commandOf, dismissPress, identityByNumber, makePress, parseLinkCode, parseStaffButton, pressButtonId, redeemLinkCode,
  removeIdentity, sendStaff, setReason, setStopped, staffLine, touchIdentity, markUpdatesAsked, nextAlertQuestion, answerAlertQuestion, type AskAnswer, type Identity, type StaffEvent, type StaffMessage,
} from '@spot/intake/staffline';
import { DEPS, type Deps } from '../../common/deps.ts';
import { fakeAqeelEnabled, fakeAqeelReader } from '../aqeel/fake-aqeel.ts';
import { PressRunner, type PressResult } from './press-runner.ts';
import { staffTransport } from './staff-door.ts';

/**
 * THE STAFF LINE'S ANSWERS (decision 67; the owner's order and rulings; WHATSAPP-RECONCILE 4.4). Runs after the webhook committed what it recorded, for that one line:
 *  - an UNLINKED number gets no reply, ever. Only a valid one-time code is answered ("Linked ..."); a wrong, used or expired code is silence (the failed try is counted).
 *  - a linked person: STOP, START and UNLINK; a tapped confirm button (the press runner, as that person, with the app's own checks); and a question, which goes to the SAME Aqeel planner as the app
 *    (the frozen tools, no new prompt) with the person's own role and visibility, cut to the WhatsApp task table (packages/aqeel/src/whatsapp-tasks.ts). Every prepare or act is a confirm button.
 *  - Aqeel switched off for the company (the owner's ruling): no lookup and no task. A question gets one fixed line; alerts the person turned on still arrive (the dispatcher does not look at Aqeel).
 * Every message goes through the staff door to the person's own linked number (packages/intake/src/staffline/door.ts). Nothing here writes to a customer or a partner.
 */
const LINKED_HELP = 'Ask me about your RFQs here. Send STOP to pause updates, START to have them again, UNLINK to remove this number.';
const AQEEL_OFF = 'Aqeel is switched off for your company, so I cannot look anything up or do a task here. The updates you turned on still arrive.';
const PREPARE_WHAT: Record<string, string> = {
  prepare_customer_questions: 'The questions to the customer', prepare_reminder: 'A reminder', prepare_partner_followup: 'A follow-up to the partner', prepare_cover_note: 'The quotation cover message',
};

@Injectable()
export class StaffLineService {
  private readonly runner: PressRunner;
  constructor(@Inject(DEPS) private readonly deps: Deps, @Inject(ModuleRef) refs: ModuleRef) { this.runner = new PressRunner(deps, refs); }

  private aq() { return { db: this.deps.db, reader: fakeAqeelEnabled() ? fakeAqeelReader() : (this.deps.reader ?? null), now: this.deps.now, fetchOriginal: this.deps.fetchOriginal ?? realFetch }; }
  private link(href: string): string { const o = (process.env.WEB_ORIGIN || '').replace(/\/+$/, ''); return /^https?:/.test(href) ? href : `${o}${href}`; }
  private say(tenantId: string, userId: string, message: StaffMessage) {
    return withTenant(this.deps.db, tenantId, (tx) => sendStaff(tx, staffTransport(this.deps), { userId, message, now: this.deps.now(), out: { kind: 'reply' } }));
  }
  private text(tenantId: string, userId: string, text: string) { return this.say(tenantId, userId, { kind: 'text', text }); }

  /** Answers what the line recorded and nobody has answered yet, oldest first. One failing answer never stops the others. */
  async answer(tenantId: string, connectionId: string): Promise<void> {
    const events = await withTenant(this.deps.db, tenantId, (tx) => claimStaffEvents(tx, connectionId, this.deps.now()));
    for (const e of events) {
      try { await this.one(tenantId, connectionId, e); } catch (err) { console.error(`[staff-line] an answer failed: ${err instanceof Error ? err.name : 'failed'}`); }
    }
  }

  private async one(tenantId: string, connectionId: string, e: StaffEvent): Promise<void> {
    const now = this.deps.now();
    const who = await withTenant(this.deps.db, tenantId, async (tx) => {
      const line = await staffLine(tx);
      if (!line?.enabled || line.id !== connectionId) return null;
      // a CODE first (W3 4.4): from any number, a valid code links that number to the code's person (moved from whoever had it); a wrong code is silence (the try is counted).
      // An ALREADY linked number's code must be written as one ("link ABCD-EFGH", or 4+4 with a dash or a space): a plain word such as TRANSFER is a question (W3 4.4, 2nd pass)
      const linkedNow = !!(await tx.query(`SELECT 1 FROM whatsapp_identity WHERE connection_id = $1 AND number_hmac = $2`, [connectionId, e.hmac])).rowCount;
      const code = e.kind === 'text' ? parseLinkCode(e.text, { strict: linkedNow }) : null;
      if (code && e.number) {
        const linked = await redeemLinkCode(tx, line, e.number, code, now);
        if (!linked) return null;
        return { linked: { ...linked, aqeelOn: (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled === true } };
      }
      const me = await identityByNumber(tx, connectionId, e.hmac, now);
      if (me) { await touchIdentity(tx, me.id, e.at); return { me: { ...me, lastInboundAt: e.at } as Identity }; }
      return null;   // NOT linked: anything but a valid code is silence
    });
    if (!who) return;
    if ('linked' in who && who.linked) {
      await this.text(tenantId, who.linked.userId, `Linked to MARSA Spot as ${who.linked.displayName}. ${who.linked.aqeelOn ? LINKED_HELP : LINKED_HELP.replace('Ask me about your RFQs here. ', '')}`);
      await withTenant(this.deps.db, tenantId, (tx) => markUpdatesAsked(tx, who.linked!.userId, now));
      await this.askNext(tenantId, who.linked.userId, null);   // round 5.0 (decision 51): the updates are asked once, now, one question at a time
      return;
    }
    const me = (who as { me: Identity }).me;
    // W3 5.0: a person linked before round 5.0 was never asked: the unanswered update kinds are asked ONCE, after the answer to their next message (not after UNLINK)
    const askNow = e.kind === 'text' && commandOf(e.text) === 'unlink' ? false : await withTenant(this.deps.db, tenantId, (tx) => markUpdatesAsked(tx, me.userId, now));
    try { await this.handle(tenantId, me, e, now); } finally { if (askNow) await this.askNext(tenantId, me.userId, null); }
  }

  private async handle(tenantId: string, me: Identity, e: StaffEvent, now: Date): Promise<void> {
    if (e.kind === 'tap') return this.tap(tenantId, me, e.buttonId);
    if (e.kind !== 'text' || !e.text) { await this.text(tenantId, me.userId, 'I read text only here. Type your question.'); return; }
    const cmd = commandOf(e.text);
    if (cmd === 'stop') { await withTenant(this.deps.db, tenantId, (tx) => setStopped(tx, me.id, true, now)); await this.text(tenantId, me.userId, 'Updates are paused. Send START to have them again.'); return; }
    if (cmd === 'start') { await withTenant(this.deps.db, tenantId, (tx) => setStopped(tx, me.id, false, now)); await this.text(tenantId, me.userId, 'Updates are on again for the kinds you said yes to.'); return; }
    if (cmd === 'unlink') {
      await this.text(tenantId, me.userId, 'This number is unlinked from MARSA Spot. Link it again from your account page.');
      await withTenant(this.deps.db, tenantId, (tx) => removeIdentity(tx, me.userId, `user:${me.userId}`, 'by_message'));
      return;
    }
    // a Manager who pressed Decline: their next message is the reason, shown back with the button that declines with it
    const waiting = await withTenant(this.deps.db, tenantId, (tx) => awaitingReason(tx, me.userId, now));
    if (waiting) {
      const reason = e.text.trim();
      if (reason.length < 10 || reason.length > 500) { await this.text(tenantId, me.userId, 'Give a reason of 10 to 500 characters for declining.'); return; }
      await withTenant(this.deps.db, tenantId, (tx) => setReason(tx, waiting.id, reason));
      await this.say(tenantId, me.userId, { kind: 'buttons', text: `Decline with this reason?\n"${reason}"`, buttons: [{ id: pressButtonId(waiting.id, 'decline'), title: 'Decline with reason' }, { id: pressButtonId(waiting.id, 'cancel'), title: 'Cancel' }] });
      return;
    }
    await this.question(tenantId, me, e.text);
  }

  /** A question to Aqeel, as the person, on the staff line. */
  private async question(tenantId: string, me: Identity, question: string): Promise<void> {
    const now = this.deps.now();
    const on = await withTenant(this.deps.db, tenantId, async (tx) => (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled === true);
    if (!on) {
      await withTenant(this.deps.db, tenantId, (tx) => audit(tx, { actor: 'system:whatsapp', action: 'whatsapp.aqeel_off_answered', entity: 'user', entityId: me.userId, data: { channel: 'whatsapp' } }));
      await this.text(tenantId, me.userId, AQEEL_OFF);
      return;
    }
    const s = await this.runner.session(tenantId, me.userId);
    if (!s || !can(s, 'aqeel.whatsapp')) return;
    const user: AqeelUser = { id: s.id, role: s.role, alsoCoordinator: s.alsoCoordinator, sanctionsReviewer: s.sanctionsReviewer, language: s.language };
    let r: AskResult;
    try { r = await ask(this.aq(), tenantId, user, { question: question.slice(0, 20_000), channel: 'whatsapp' }); } catch (err) {
      if (err instanceof AqeelOff) { await this.text(tenantId, me.userId, AQEEL_OFF); return; }
      throw err;
    }
    const links = r.records.slice(0, 3).map((x: Rec) => `${x.label}: ${this.link(x.href)}`);
    await this.text(tenantId, me.userId, [r.answer, ...links].filter(Boolean).join('\n'));
    for (const c of r.cards.slice(0, 2)) await this.cardButton(tenantId, me.userId, c, now);
    for (const d of r.deferred.slice(0, 2)) await this.prepareButton(tenantId, me.userId, d, now);
  }

  private async cardButton(tenantId: string, userId: string, c: CardView, now: Date): Promise<void> {
    if (c.action === 'send') return;   // never on WhatsApp (the planner's send was cut before; a card of it is never shown here)
    const body = c.action === 'create_rfq' ? (c.route?.body ?? null) : null;
    if (c.action === 'create_rfq' && !body) return;
    const press = await withTenant(this.deps.db, tenantId, (tx) => makePress(tx, { userId, kind: 'card', cardId: c.id, body: body ? JSON.stringify(body) : null, now }));
    const lines = [c.title + (c.rfq ? `: ${c.rfq.reference}` : ''), ...c.facts.map((f) => `${f.label}: ${f.value}`)];
    if (body) {
      const b = body as { lane?: { mode?: string; originText?: string | null; destText?: string | null } };
      lines.push(`Read: ${[b.lane?.mode, b.lane?.originText && b.lane?.destText ? `${b.lane.originText} to ${b.lane.destText}` : null].filter(Boolean).join(', ')}`);
    }
    lines.push('Nothing happens until you press Confirm.');
    await this.say(tenantId, userId, { kind: 'buttons', text: lines.join('\n'), buttons: [{ id: pressButtonId(press, 'confirm'), title: 'Confirm' }, { id: pressButtonId(press, 'dismiss'), title: 'Dismiss' }] });
  }

  private async prepareButton(tenantId: string, userId: string, d: Call, now: Date): Promise<void> {
    // W3 4.4: the person's own words (a follow-up note) never go into the plain args: they are sealed on the button and wiped at the press; the args keep ids, names and fixed words only
    const { note, ...args } = d.args;
    const press = await withTenant(this.deps.db, tenantId, (tx) => makePress(tx, { userId, kind: 'prepare', tool: d.tool, args, body: typeof note === 'string' && note ? JSON.stringify({ note }) : null, now }));
    const ref = typeof d.args.ref === 'string' ? ` on ${d.args.ref}` : '';
    await this.say(tenantId, userId, { kind: 'buttons', text: `${PREPARE_WHAT[d.tool] ?? 'A draft'}${ref}: press Prepare to write the draft. Nothing is sent: you read it and send it in MARSA Spot.`, buttons: [{ id: pressButtonId(press, 'confirm'), title: 'Prepare the draft' }, { id: pressButtonId(press, 'dismiss'), title: 'Dismiss' }] });
  }

  /** A tapped button. A press is the person's own only from their own linked number, pending and within 30 minutes; it is used up before anything runs. */
  private async tap(tenantId: string, me: Identity, buttonId: string | null): Promise<void> {
    const now = this.deps.now();
    const b = parseStaffButton(buttonId);
    if (!b) return;
    if (b.kind === 'show') return this.showRequest(tenantId, me, b.requestId);
    if (b.kind === 'ask') return this.answerAsk(tenantId, me, b.alert, b.answer);
    const c = await withTenant(this.deps.db, tenantId, (tx) => claimPress(tx, b.pressId, me.userId, now));
    if (!c.ok) {
      if (c.why === 'expired') await this.text(tenantId, me.userId, 'This button expired. Ask again.');
      else if (c.why === 'used') await this.text(tenantId, me.userId, 'This button was already used.');
      return;   // another person's button: nothing
    }
    const p = c.press;
    if (b.verb === 'dismiss' || b.verb === 'cancel') {
      await withTenant(this.deps.db, tenantId, (tx) => dismissPress(tx, p.id, now));
      if (p.cardId) await withTenant(this.deps.db, tenantId, (tx) => tx.query(`UPDATE aqeel_card SET state = 'dismissed' WHERE id = $1 AND user_id = $2 AND state = 'pending'`, [p.cardId, me.userId]));
      await this.text(tenantId, me.userId, 'Dismissed. Nothing was changed.');
      return;
    }
    // W3 4.4: an Aqeel button (a card, a draft to prepare) shown while Aqeel was on does nothing once the Admin switched Aqeel off: the button and its card are dismissed
    if ((p.kind === 'card' || p.kind === 'prepare') && b.verb === 'confirm') {
      const on = await withTenant(this.deps.db, tenantId, async (tx) => (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled === true);
      if (!on) {
        await withTenant(this.deps.db, tenantId, async (tx) => {
          await tx.query(`UPDATE wa_staff_press SET state = 'dismissed', body_sealed = NULL WHERE id = $1`, [p.id]);
          if (p.cardId) await tx.query(`UPDATE aqeel_card SET state = 'dismissed' WHERE id = $1 AND user_id = $2 AND state = 'pending'`, [p.cardId, me.userId]);
        });
        await this.text(tenantId, me.userId, AQEEL_OFF);
        return;
      }
    }
    let r: PressResult | null = null;
    if (p.kind === 'card' && b.verb === 'confirm') r = await this.runner.card(tenantId, me.userId, p.cardId!, p.body ? JSON.parse(p.body) as Record<string, unknown> : null);
    else if (p.kind === 'prepare' && b.verb === 'confirm') {
      const s = await this.runner.session(tenantId, me.userId);
      if (!s || !can(s, 'aqeel.whatsapp')) return;
      try {
        const sealed = p.body ? (JSON.parse(p.body) as { note?: string }) : {};
        const note = typeof sealed.note === 'string' && sealed.note ? sealed.note : null;
        const out = await runDeferred(this.aq(), tenantId, { id: s.id, role: s.role, alsoCoordinator: s.alsoCoordinator, language: s.language }, { tool: p.tool as Call['tool'], args: note ? { ...p.args, note } : p.args }, { own: note ?? '' });
        const draft = out.drafts[0];
        await this.text(tenantId, me.userId, [out.answer, draft ? `Read it and send it in MARSA Spot: ${this.link(draft.href)}` : null].filter(Boolean).join('\n'));
      } catch (err) { if (err instanceof AqeelOff) await this.text(tenantId, me.userId, AQEEL_OFF); else throw err; }
      return;
    } else if (p.kind === 'approval' && b.verb === 'approve') r = await this.runner.approval(tenantId, me.userId, p.approvalId!, 'approve', null);
    else if (p.kind === 'approval' && b.verb === 'decline') {
      const id = await withTenant(this.deps.db, tenantId, (tx) => makePress(tx, { userId: me.userId, kind: 'decline', approvalId: p.approvalId, awaitingText: true, now }));
      void id;
      await this.text(tenantId, me.userId, 'Type the reason for declining (10 to 500 characters).');
      return;
    } else if (p.kind === 'decline' && b.verb === 'decline' && p.body) r = await this.runner.approval(tenantId, me.userId, p.approvalId!, 'decline', p.body);
    if (!r) return;
    await this.text(tenantId, me.userId, r.ok ? r.message : `Not done: ${r.message}`);
  }

  /**
   * The next unanswered question about the person's WhatsApp updates (round 5.0; decision 51: asked once, when the person links WhatsApp), or, when every one is answered and `done` is given, that line.
   * Asked whether or not Aqeel is on: answering a question MARSA asks once is not an Aqeel task.
   */
  private async askNext(tenantId: string, userId: string, done: string | null): Promise<void> {
    const q = await withTenant(this.deps.db, tenantId, async (tx) => {
      const u = (await tx.query(`SELECT role, also_coordinator FROM app_user WHERE id = $1`, [userId])).rows[0];
      return u ? nextAlertQuestion(tx, userId, { role: u.role, alsoCoordinator: u.also_coordinator === true }) : null;
    });
    if (q) { await this.say(tenantId, userId, q.message); return; }
    if (done) await this.text(tenantId, userId, done);
  }

  /** A tapped quick reply of an update question: the person's own first answer (a given answer is changed through Aqeel, or on the account page while Aqeel is off), then the next question. */
  private async answerAsk(tenantId: string, me: Identity, kind: string, answer: AskAnswer): Promise<void> {
    const r = await withTenant(this.deps.db, tenantId, async (tx) => ({
      saved: await answerAlertQuestion(tx, me.userId, { role: me.role, alsoCoordinator: me.alsoCoordinator }, kind, answer, this.deps.now()),
      aqeelOn: (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled !== false,
    }));
    if (r.saved === 'not_yours') return;
    const change = r.aqeelOn ? 'To change an answer, ask me here or ask Aqeel in MARSA Spot.' : 'To change an answer, use your account page in MARSA Spot.';
    if (r.saved === 'answered_before') await this.text(tenantId, me.userId, `You answered this already. ${change}`);
    await this.askNext(tenantId, me.userId, r.saved === 'saved' ? `Thank you: your updates are set. ${change}` : null);
  }

  /** "Show the request" (the approval templates' quick reply): the request in the window, with Approve and Decline only where the Owner allows prices on WhatsApp; otherwise a link. */
  private async showRequest(tenantId: string, me: Identity, requestId: string): Promise<void> {
    const now = this.deps.now();
    const out = await withTenant(this.deps.db, tenantId, async (tx) => {
      const a = await approvalFor(tx, requestId, me.userId);
      if (!a) return null;
      const prices = (await tx.query(`SELECT whatsapp_prices_enabled FROM company_setting`)).rows[0]?.whatsapp_prices_enabled === true;
      return { a, press: prices ? await makePress(tx, { userId: me.userId, kind: 'approval', approvalId: a.id, now }) : null };
    });
    if (!out) { await this.text(tenantId, me.userId, 'This request no longer waits on you.'); return; }
    const link = this.link(`/rfqs/${out.a.rfqId}`);
    if (!out.press) { await this.text(tenantId, me.userId, `RFQ ${out.a.reference} needs your approval. The request is shown in MARSA Spot: ${link}`); return; }
    await this.say(tenantId, me.userId, { kind: 'buttons', text: `${approvalWords(out.a)}\n${link}`, buttons: [{ id: pressButtonId(out.press, 'approve'), title: 'Approve' }, { id: pressButtonId(out.press, 'decline'), title: 'Decline' }] });
  }
}
