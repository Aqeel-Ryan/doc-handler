import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import { CARD_HEADER } from '@spot/aqeel/service';
import { ViaAqeel } from '../aqeel/via-aqeel.interceptor.ts';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant } from '@spot/db';
import { applyFirstPassedOnAnswer } from '@spot/outcome/service';
import { askable, choiceIsFor, choiceOf, CHOICES, isWaAlertKey, saveChoice, savedChoice, type ChoiceDef } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

/**
 * ASK-ONCE CHOICES (decision 18; step 3d). Every route is the signed-in person's own: the row is looked up by THEIR user id, there is no user id in any path, so nobody can read or change another person's answer.
 * Only the people who write mail (a coordinator, or an Owner the Admin marked as also a coordinator) have choices: everyone else gets 404.
 *   GET /me/choices/pending?keys=a,b   which of the named choices the screen is about to need and the person has not answered, with their words in both languages (nothing is returned for an answered one)
 *   PUT /me/choices/:key               the person's answer to one inline question (a key and an option of the fixed list; anything else is 422)
 * There is no list of answers for a settings page: they are not shown anywhere but in the question, and they are changed by asking Aqeel (the same saveChoice).
 */
const answer = z.object({ value: z.string().min(1).max(64) }).strict();
const changeBody = z.object({ key: z.string().min(1).max(64), value: z.string().min(1).max(64) }).strict();
const keysQuery = z.object({ keys: z.string().max(400).optional() }).strict();

/** Has THIS person made a quotation on an LCL lane? Only then is the weekly list asked about (decisions 50 and 51). */
const hasLclQuotation = async (tx: import('@spot/db').Tx, userId: string): Promise<boolean> => (await tx.query(`SELECT 1 FROM customer_quote q JOIN rfq_lane l ON l.rfq_id = q.rfq_id AND l.tenant_id = q.tenant_id AND l.mode = 'LCL' WHERE q.created_by = $1 LIMIT 1`, [userId])).rowCount! > 0;

/**
 * Has what this choice controls come up for THIS person? (decisions 18 and 51: a choice is asked only when it applies, and the server enforces it, not the page.) Round 2.3:
 *   passed_on_moment            the person holds an RFQ that was won;
 *   shipper_details_in_booking  the person holds a won RFQ with a booking step (the booking confirmation is about to be written);
 *   plain_yes_from_customer     a customer's plain yes has come in on an RFQ the person holds;
 *   whatsapp_follow_up          the person holds an RFQ that came on WhatsApp (round 4.3).
 */
async function appliesTo(tx: import('@spot/db').Tx, userId: string, key: string): Promise<boolean> {
  switch (key) {
    case 'passed_on_moment': return (await tx.query(`SELECT 1 FROM rfq WHERE assignee_id = $1 AND status = 'won' LIMIT 1`, [userId])).rowCount! > 0;
    case 'shipper_details_in_booking': return (await tx.query(`SELECT 1 FROM booking_leg l JOIN rfq r ON r.id = l.rfq_id AND r.tenant_id = l.tenant_id WHERE r.assignee_id = $1 AND l.cancelled_at IS NULL LIMIT 1`, [userId])).rowCount! > 0;
    case 'plain_yes_from_customer': return (await tx.query(`SELECT 1 FROM customer_answer a JOIN rfq r ON r.id = a.rfq_id AND r.tenant_id = a.tenant_id WHERE r.assignee_id = $1 AND a.plain_yes LIMIT 1`, [userId])).rowCount! > 0;
    // round 4.3 (decision 69): the WhatsApp follow-up is asked once the person holds an RFQ that came on WhatsApp (its quotation can go there)
    case 'whatsapp_follow_up': return (await tx.query(`SELECT 1 FROM rfq WHERE assignee_id = $1 AND wa_party_id IS NOT NULL LIMIT 1`, [userId])).rowCount! > 0;
    // round 5.0 (decision 51): the WhatsApp updates are asked once the person has linked their number on the staff line (and they are asked there, on WhatsApp)
    default: return isWaAlertKey(key) ? (await tx.query(`SELECT 1 FROM whatsapp_identity WHERE user_id = $1`, [userId])).rowCount! > 0 : true;
  }
}

@Controller('me/choices')
export class ChoicesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private may(req: AuthedRequest): void { if (!can({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }, 'footer.own')) throw notFound(); }
  /**
   * Round 5.0: a CHANGE is also open to a Manager who may have a staff line (aqeel.whatsapp), for a Manager's own choices only (the two approval updates, decision 51): the card Aqeel shows on the staff line
   * runs this route as them. Every other route stays the coordinator's, and a choice that is not the person's kind is 404 for anyone.
   */
  private mayChange(req: AuthedRequest, def: ChoiceDef | undefined): void {
    const who = { role: req.session.role, alsoCoordinator: req.session.alsoCoordinator };
    if (!can(who, 'footer.own') && !(req.session.role === 'manager' && can(who, 'aqeel.whatsapp'))) throw notFound();
    if (def && !choiceIsFor(def, who)) throw notFound();
  }

  private async aqeelOn(req: AuthedRequest): Promise<boolean> {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled !== false);
  }

  /**
   * "My choices" (decision 39): the answers this person has already given, with the words of the question, for the plain page under their own account. It exists ONLY while Aqeel is switched off for the company
   * (409 while Aqeel is on; 404 for everyone who writes no mail): with Aqeel on, an answer is changed by asking Aqeel. Nobody else's answers are ever returned.
   */
  @Get()
  async mine(@Req() req: AuthedRequest) {
    this.may(req);
    if (await this.aqeelOn(req)) throw new Coded(409, 'aqeel_on', 'Aqeel is on: ask Aqeel to change an answer.');
    const list = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const out: Array<{ key: string; n: number; question: ChoiceDef['question']; options: ChoiceDef['options']; value: string }> = [];
      // the WhatsApp updates (round 5.0) are switched on the account page's WhatsApp card while Aqeel is off, not listed here twice
      for (const c of CHOICES.filter((x) => askable(x) && choiceIsFor(x, req.session) && x.asked !== 'whatsapp_link')) { const v = await savedChoice(tx, req.session.id, c.key); if (v) out.push({ key: c.key, n: c.n, question: c.question, options: c.options, value: v }); }
      return out;
    });
    return { choices: list };
  }

  @Get('pending')
  async pending(@Req() req: AuthedRequest, @Query() query: unknown) {
    this.may(req);
    const q = parse(keysQuery, query);
    const asked = [...new Set((q.keys ?? '').split(',').map((k) => k.trim()).filter(Boolean))].map((k) => choiceOf(k)).filter((c): c is NonNullable<typeof c> => !!c && askable(c) && choiceIsFor(c, req.session));   // a choice whose consumer is not built is never offered
    const values: Record<string, string> = {};
    const out = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const list: typeof asked = [];
      const hasFooter = (await tx.query(`SELECT 1 FROM user_footer WHERE user_id = $1`, [req.session.id])).rowCount! > 0;
      for (const c of asked) {
        const have = await savedChoice(tx, req.session.id, c.key);
        values[c.key] = have ?? c.fallback;   // what the screen uses now: the answer, or what the product did before the choice existed
        if (have) continue;
        if (c.key === 'footer_on_replies' && !hasFooter) continue;   // nothing to decide until there is a footer
        // the LCL digest (decision 50) is asked only once THIS person has made a quotation on an LCL lane: until then what it controls does not exist for them
        if (c.key === 'lcl_digest' && !(await hasLclQuotation(tx, req.session.id))) continue;
        if (!(await appliesTo(tx, req.session.id, c.key))) continue;   // asked only when what it controls exists for this person (decision 51)
        list.push(c);
      }
      return list;
    });
    return { choices: out.map((c) => ({ key: c.key, n: c.n, question: c.question, options: c.options })), values };
  }

  /** The FIRST answer, from the inline question. An answer that exists is changed through `POST /me/choices/change` (the "My choices" page, or the card Aqeel shows). */
  @Put(':key') @HttpCode(200)
  async set(@Req() req: AuthedRequest, @Param('key') key: string, @Body() body: unknown) {
    this.may(req);
    const def = choiceOf(key);
    if (!def || !askable(def) || !choiceIsFor(def, req.session)) throw notFound();   // not on the list, not asked yet (its consumer is not built), or not this person's kind
    const b = parse(answer, body);
    if (!def.options.some((o) => o.value === b.value)) throw new Coded(422, 'bad_choice', 'That is not one of the choices.');
    const done = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      // asked only when what it controls exists (decision 51): the server refuses an answer to a question this person has not been asked yet
      if (key === 'lcl_digest' && !(await hasLclQuotation(tx, req.session.id))) throw new Coded(409, 'not_asked_yet', 'This question is asked after your first quotation on an LCL lane.');
      if (!(await appliesTo(tx, req.session.id, key))) throw new Coded(409, 'not_asked_yet', 'This question is asked when what it controls first comes up for you.');
      if (await savedChoice(tx, req.session.id, key)) return false;
      await saveChoice(tx, { userId: req.session.id, key, value: b.value, actor: `user:${req.session.id}`, at: this.deps.now() });
      if (key === 'passed_on_moment') await applyFirstPassedOnAnswer(tx, req.session.id, b.value, this.deps.now());   // the won RFQ that made the question come up takes the answer (decision 38)
      return true;
    });
    if (!done) throw new Coded(409, 'answered', 'You have answered this already. To change it, ask Aqeel (or use My choices when Aqeel is off).');
    return { ok: true, key, value: b.value };
  }

  /**
   * CHANGING an answer: from the "My choices" page (only while Aqeel is off: decision 39) or by the card Aqeel shows (@ViaAqeel: the person's own click calls this route with the card's header).
   * Without the card header the route is open only while Aqeel is off, so with Aqeel on the one way to change an answer is to ask Aqeel.
   */
  @Post('change') @HttpCode(200) @ViaAqeel('change_choice')
  async change(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.mayChange(req, undefined);
    const b = parse(changeBody, body);
    const def = choiceOf(b.key);
    this.mayChange(req, def);
    if (!def || !askable(def) || !def.options.some((o) => o.value === b.value)) throw new Coded(422, 'bad_choice', 'That is not one of the choices.');
    if (req.headers[CARD_HEADER] === undefined && await this.aqeelOn(req)) throw new Coded(409, 'ask_aqeel', 'To change an answer, ask Aqeel.');
    await withTenant(this.deps.db, req.tenantId, (tx) => saveChoice(tx, { userId: req.session.id, key: b.key, value: b.value, actor: `user:${req.session.id}`, at: this.deps.now() }));
    return { ok: true, key: b.key, value: b.value };
  }
}
export const CHOICE_COUNT = CHOICES.length;
