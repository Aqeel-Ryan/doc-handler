import { Body, Controller, Get, HttpCode, Inject, Param, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant } from '@spot/db';
import { choiceOf, CHOICES, saveChoice, savedChoice } from '@spot/kernel';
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
const keysQuery = z.object({ keys: z.string().max(400).optional() }).strict();

@Controller('me/choices')
export class ChoicesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private may(req: AuthedRequest): void { if (!can({ role: req.session.role, alsoCoordinator: req.session.alsoCoordinator }, 'footer.own')) throw notFound(); }

  @Get('pending')
  async pending(@Req() req: AuthedRequest, @Query() query: unknown) {
    this.may(req);
    const q = parse(keysQuery, query);
    const asked = [...new Set((q.keys ?? '').split(',').map((k) => k.trim()).filter(Boolean))].map((k) => choiceOf(k)).filter((c): c is NonNullable<typeof c> => !!c);
    const values: Record<string, string> = {};
    const out = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const list: typeof asked = [];
      const hasFooter = (await tx.query(`SELECT 1 FROM user_footer WHERE user_id = $1`, [req.session.id])).rowCount! > 0;
      for (const c of asked) {
        const have = await savedChoice(tx, req.session.id, c.key);
        values[c.key] = have ?? c.fallback;   // what the screen uses now: the answer, or what the product did before the choice existed
        if (have) continue;
        if (c.key === 'footer_on_replies' && !hasFooter) continue;   // nothing to decide until there is a footer
        list.push(c);
      }
      return list;
    });
    return { choices: out.map((c) => ({ key: c.key, n: c.n, question: c.question, options: c.options })), values };
  }

  @Put(':key') @HttpCode(200)
  async set(@Req() req: AuthedRequest, @Param('key') key: string, @Body() body: unknown) {
    this.may(req);
    const def = choiceOf(key);
    if (!def) throw notFound();
    const b = parse(answer, body);
    if (!def.options.some((o) => o.value === b.value)) throw new Coded(422, 'bad_choice', 'That is not one of the choices.');
    await withTenant(this.deps.db, req.tenantId, (tx) => saveChoice(tx, { userId: req.session.id, key, value: b.value, actor: `user:${req.session.id}` }));
    return { ok: true, key, value: b.value };
  }
}
export const CHOICE_COUNT = CHOICES.length;
