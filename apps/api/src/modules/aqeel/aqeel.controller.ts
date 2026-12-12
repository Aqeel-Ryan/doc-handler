import { mailGate } from '../../common/mail-access.ts';
import type { Db } from '@spot/db';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { STARTERS } from '@spot/aqeel';
import { AqeelOff, ask, capState, clearConversation, conversation, dismissCard, QUESTION_MAX, showAgain, showCard, ToolRefusal, usageByUser, useTypedWords, type AqeelUser } from '@spot/aqeel/service';
import { fetchOriginal as realFetch } from '@spot/mail';
import { can } from '@spot/access';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { requestLang } from '../../common/lang.ts';
import { fakeAqeelEnabled, fakeAqeelReader } from './fake-aqeel.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const askBody = z.object({ question: z.string().trim().min(1).max(QUESTION_MAX).optional(), starter: z.enum(['needs_me', 'my_rfqs', 'unassigned', 'not_replied']).optional() }).strict().refine((b) => !!b.question !== !!b.starter, { message: 'Send a question or a starter.' });

/** Aqeel in the app. Nothing here sends or acts: a card names the normal route, and the person's click calls it (AQEEL.md F). */
@Controller('aqeel')
export class AqeelController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private who(req: AuthedRequest): AqeelUser { this.use(req); return { id: req.session.id, role: req.session.role, sanctionsReviewer: req.session.sanctionsReviewer, alsoCoordinator: req.session.alsoCoordinator, language: requestLang(req) }; }
  /** Aqeel works as the person on their RFQs: coordinators (and an Owner marked also a coordinator). The Manager, the Owner and the Admin have none. */
  private use(req: AuthedRequest) { if (!can(req.session, 'aqeel.use')) throw forbidden('Aqeel is for coordinators.'); }
  /** The model, or null. The browser-test stack alone swaps in a fake one. */
  private reader() { return fakeAqeelEnabled() ? fakeAqeelReader() : (this.deps.reader ?? null); }
  private aq() { return { db: this.deps.db, reader: this.reader(), now: this.deps.now, fetchOriginal: async (db: Db, mailboxId: string, providerId: string) => { await mailGate(this.deps, mailboxId); return (this.deps.fetchOriginal ?? realFetch)(db, mailboxId, providerId); } }; }
  private async on(tx: Tx) { if (!(await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled) throw new Coded(403, 'aqeel_off', 'Aqeel is switched off for your company.'); }

  @Get('status')
  async status(@Req() req: AuthedRequest) {
    this.use(req);
    const lang = requestLang(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const enabled = !!(await tx.query(`SELECT aqeel_enabled FROM company_setting`)).rows[0]?.aqeel_enabled;
      const { usdReached: _u, ...cap } = await capState(tx, req.session.id, this.deps.now(), lang);
      return { enabled, modelAvailable: !!this.reader(), cap, starters: STARTERS.map((s) => ({ key: s.key, label: lang === 'ar' ? s.ar : s.en })) };
    });
  }

  @Post('ask') @HttpCode(200)
  async ask(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(askBody, body, 'Write a question (up to 20,000 characters).');
    try { return await ask(this.aq(), req.tenantId, this.who(req), b); } catch (e) {
      if (e instanceof AqeelOff) throw new Coded(403, 'aqeel_off', e.message);
      throw e;
    }
  }

  @Get('conversation')
  async list(@Req() req: AuthedRequest) {
    this.use(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.on(tx); return { messages: await conversation(tx, req.session.id, 100, { role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }) }; });
  }

  @Delete('conversation') @HttpCode(200)
  async clear(@Req() req: AuthedRequest) {
    this.use(req);
    return withTenant(this.deps.db, req.tenantId, (tx) => clearConversation(tx, req.session.id));
  }

  private async card<T>(req: AuthedRequest, id: string, fn: (tx: Tx) => Promise<T | null>): Promise<T> {
    this.use(req);
    if (!UUID.test(id)) throw notFound();
    try {
      const out = await withTenant(this.deps.db, req.tenantId, async (tx) => { await this.on(tx); return fn(tx); });
      if (!out) throw notFound();
      return out;
    } catch (e) {
      if (e instanceof ToolRefusal) throw new Coded(409, 'card_unavailable', e.say(requestLang(req)));
      throw e;
    }
  }

  @Get('cards/:id')
  one(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.card(req, id, (tx) => showCard(tx, this.who(req), id, { now: this.deps.now(), lang: requestLang(req) }));
  }

  @Post('cards/:id/show-again') @HttpCode(200)
  again(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.card(req, id, (tx) => showAgain(tx, this.who(req), id, { now: this.deps.now(), lang: requestLang(req) }));
  }

  @Post('cards/:id/dismiss') @HttpCode(200)
  dismiss(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.card(req, id, async (tx) => ((await dismissCard(tx, this.who(req), id)) ? { ok: true } : null));
  }

  @Post('drafts/:messageId/use-typed') @HttpCode(200)
  async typed(@Req() req: AuthedRequest, @Param('messageId') messageId: string) {
    this.use(req);
    if (!UUID.test(messageId)) throw notFound();
    const draft = await useTypedWords(this.aq(), req.tenantId, this.who(req), messageId);
    if (draft === 'not_found') throw notFound();
    if (draft === 'not_yours') throw forbidden('This RFQ is not yours to change.');
    if (!draft) throw new Coded(409, 'nothing_to_restore', 'The draft changed since, so it was left as it is.');
    return { draft };
  }

  /** The Admin sees how many questions each person asked and what it cost (counts only), never what they asked. */
  @Get('usage')
  async usage(@Req() req: AuthedRequest) {
    if (!can(req.session, 'aqeel.usage')) throw forbidden('Only the Admin can see usage.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ days: 30, people: await usageByUser(tx, this.deps.now()) }));
  }
}
