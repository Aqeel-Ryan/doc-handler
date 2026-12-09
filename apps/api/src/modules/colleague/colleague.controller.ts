import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { audit, addTimeline, recordFieldSources } from '@spot/kernel';
import { CARGO_LIMITS, CARGO_FACT_KEYS, cargoFactLines, cargoFlags, cleanCargoFacts, type CargoFactKey, FLAG_KINDS } from '@spot/kernel/cargo';
import { cargoCheckViews, CargoCheckError, colleagueQuestions, ColleagueError, confirmCargoCheck, draftColleagueQuestion, enterAnswer, removeCargoCheck, TEMPLATES, STRUCTURED, ANSWER_MAX, NOTE_MAX } from '@spot/intake/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { mustEdit, UUID, visibleRfq } from '../quotation/rfq-access.ts';

/**
 * ASK A COLLEAGUE (decision 48) and CARGO FIT (decision 49), the two screens of an RFQ that hang on one RFQ.
 *   GET  /rfqs/:id/colleague-questions               the questions asked about this RFQ and where each stands (draft, waiting, replied, answered); reads only
 *   POST /rfqs/:id/colleague-questions               DRAFTS the mail to an INSIDE address (anything else is refused, 422 outside_address); sends nothing: a person reads the draft and presses Send (the Send route)
 *   POST /rfqs/:id/colleague-questions/:qid/answer   the coordinator ENTERS the answer (text up to 500 characters, a yes/no or a figure where the template has one); nothing reads the colleague's mail
 *   GET  /rfqs/:id/cargo-flags                       the cargo facts the customer stated and the flags worked out from them (arithmetic only); reads only
 *   POST /rfqs/:id/cargo-facts/remove                a person takes off a fact that was read wrongly ({ key }; recorded as the person's own act)
 *   POST /rfqs/:id/cargo-checks/confirm              a fact the model and the rules did not agree on: the person keeps one reading ({ key, source: model|rules }); it becomes the fact (round 3.3)
 *   POST /rfqs/:id/cargo-checks/remove               the same item, removed: no reading becomes a fact ({ key })
 * Only a person who may edit the RFQ writes; a Manager reads the RFQ and nothing else here (403); an RFQ nobody may see is 404.
 */
const ask = z.object({
  template: z.enum(TEMPLATES), to: z.string().trim().toLowerCase().max(320), note: z.string().max(NOTE_MAX).optional(),
  flagKind: z.enum(FLAG_KINDS).optional(),
}).strict();
const answerBody = z.object({
  text: z.string().max(ANSWER_MAX * 4), yesNo: z.enum(['yes', 'no']).nullable().optional(), figure: z.number().nullable().optional(), unit: z.string().max(40).nullable().optional(),
}).strict();

/** A Manager reads the RFQ, never its mail: who was asked, the state and the entered answer come from mail, so for a Manager this is not there (404, like the bunch of an RFQ). */
const noManager = (req: AuthedRequest): void => { if (req.session.role === 'manager') throw notFound(); };

const asHttp = (e: unknown): never => {
  if (e instanceof ColleagueError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'already_answered' || e.code === 'not_sent' || e.code === 'closed' ? 409 : 422, e.code, e.message, e.params);
  throw e;
};

const checkHttp = (e: unknown): never => {
  if (e instanceof CargoCheckError) throw new Coded(409, e.code === 'not_found' ? 'not_to_check' : 'no_reading', e.message);
  throw e;
};

@Controller('rfqs/:id')
export class ColleagueController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('colleague-questions')
  async list(@Req() req: AuthedRequest, @Param('id') id: string) {
    noManager(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await visibleRfq(req, tx, id);
      return { questions: await colleagueQuestions(tx, id), templates: TEMPLATES.map((t) => ({ key: t, structured: STRUCTURED[t] })), answerMax: ANSWER_MAX, noteMax: NOTE_MAX };
    });
  }

  @Post('colleague-questions') @HttpCode(201)
  async ask(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    noManager(req);
    const b = parse(ask, body, 'Choose a question and a colleague.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to ask about.');
      let context: string | null = null;
      if (b.flagKind) {
        const f = (await this.flags(tx, id)).flags.find((x) => x.kind === b.flagKind);
        if (f) context = `${f.figure.value}${f.figure.unit ? ` ${f.figure.unit}` : ''}${f.limit ? `; limit ${f.limit.value} ${f.limit.unit} (${f.against})` : ''}.`;
      }
      try { return await draftColleagueQuestion(tx, { rfqId: id, userId: req.session.id, actor: req.actor, template: b.template, toAddress: b.to, note: b.note ?? null, flagKind: b.flagKind ?? null, context }); } catch (e) { return asHttp(e); }
    });
  }

  @Post('colleague-questions/:qid/answer') @HttpCode(200)
  async answer(@Req() req: AuthedRequest, @Param('id') id: string, @Param('qid') qid: string, @Body() body: unknown) {
    noManager(req);
    if (!UUID.test(qid)) throw notFound();
    const b = parse(answerBody, body, 'Write the answer in a few words.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to answer for.');
      try { return await enterAnswer(tx, { rfqId: id, questionId: qid, userId: req.session.id, actor: req.actor, text: b.text, yesNo: b.yesNo ?? null, figure: b.figure ?? null, unit: b.unit ?? null, now: this.deps.now() }); } catch (e) { return asHttp(e); }
    });
  }

  private async flags(tx: import('@spot/db').Tx, id: string) {
    const r = (await tx.query(
      `SELECT r.cargo_facts, r.pieces, l.mode, l.equipment FROM rfq r LEFT JOIN LATERAL (SELECT mode, equipment FROM rfq_lane WHERE rfq_id = r.id ORDER BY seq LIMIT 1) l ON true WHERE r.id = $1`, [id])).rows[0];
    const facts = cleanCargoFacts(r?.cargo_facts);
    const count = (Array.isArray(r?.pieces) ? r.pieces : []).reduce((n: number, p: any) => n + (Number(p?.qty) > 0 ? Number(p.qty) : 0), 0) || null;
    const eq = (r?.equipment ?? {}) as Record<string, unknown>;
    const containerType = typeof eq.container_type === 'string' ? eq.container_type : typeof eq.containerType === 'string' ? eq.containerType : null;
    return { lclCold: r?.mode === 'LCL' && !!facts.temperature, facts, flags: cargoFlags(facts, { mode: r?.mode ?? null, containerType }, { count: count ?? undefined }), checks: cargoCheckViews(r?.cargo_facts).map((c) => ({ ...c, readings: c.readings.map((x) => ({ ...x, line: cargoFactLines({ [c.key]: x.fact }) })) })) };
  }

  @Get('cargo-flags')
  async cargo(@Req() req: AuthedRequest, @Param('id') id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      await visibleRfq(req, tx, id);
      const { facts, flags, checks, lclCold } = await this.flags(tx, id);
      return { facts, flags, checks, lclCold, limits: CARGO_LIMITS };
    });
  }

  @Post('cargo-facts/remove') @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { key } = parse(z.object({ key: z.enum(CARGO_FACT_KEYS) }).strict(), body, 'Say which detail to remove.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to change.');
      const had = (await tx.query(`UPDATE rfq SET cargo_facts = cargo_facts - $2::text, updated_at = now() WHERE id = $1 AND cargo_facts ? $2::text RETURNING id`, [id, key])).rowCount;
      if (!had) throw new Coded(409, 'not_stated', 'The customer did not state this, so there is nothing to remove.');
      await recordFieldSources(tx, { rfqId: id, fields: [`cargo_${key as CargoFactKey}`], how: 'typed', actor: req.actor, evidence: 'removed by a person' });
      await addTimeline(tx, { rfqId: id, actor: req.actor, kind: 'cargo.fact_removed', data: { key } });
      await audit(tx, { actor: req.actor, action: 'rfq.cargo_fact_removed', entity: 'rfq', entityId: id, data: { key } });
      return { ok: true };
    });
  }

  @Post('cargo-checks/confirm') @HttpCode(200)
  async confirmCheck(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ key: z.enum(CARGO_FACT_KEYS), source: z.enum(['model', 'rules']) }).strict(), body, 'Say which detail and which reading to keep.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to change.');
      try { return await confirmCargoCheck(tx, { rfqId: id, key: b.key, source: b.source, actor: req.actor }); } catch (e) { return checkHttp(e); }
    });
  }

  @Post('cargo-checks/remove') @HttpCode(200)
  async removeCheck(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const { key } = parse(z.object({ key: z.enum(CARGO_FACT_KEYS) }).strict(), body, 'Say which detail to remove.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rfq = await visibleRfq(req, tx, id);
      mustEdit(req, rfq, 'This RFQ is not yours to change.');
      try { return await removeCargoCheck(tx, { rfqId: id, key, actor: req.actor }); } catch (e) { return checkHttp(e); }
    });
  }
}
