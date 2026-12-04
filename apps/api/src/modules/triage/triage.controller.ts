import { Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { withTenant } from '@spot/db';
import { fetchOriginal as realFetch } from '@spot/mail';
import { cardVisibleSql, ignoredVisibleSql, makeRfqFromCard, makeRfqFromNoise, toInbound } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';
import { addTimeline, audit } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * "Mail that needs a person": sender, subject, time and why. The text is never kept; it is fetched from the mailbox when someone opens the card.
 * Who sees what is in cardVisibleSql / ignoredVisibleSql (@spot/intake): a card or row that is not the person's to see answers 404 on every route, as one that is not there.
 */
@Controller('triage')
export class TriageController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async list(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT t.id, t.kind, t.from_addr, t.from_name, t.subject, t.received_at, t.reason, t.label, t.model_kind, m.address AS mailbox
         FROM triage_item t LEFT JOIN mailbox m ON m.id = t.mailbox_id AND m.tenant_id = t.tenant_id WHERE t.state = 'open' AND ${cardVisibleSql('t', 1)} ORDER BY (t.label IS NOT NULL), t.created_at DESC LIMIT 200`, [req.session.id])).rows;
      return { items: rows.map((r) => ({ id: r.id, kind: r.kind, from: r.from_addr, fromName: r.from_name, subject: r.subject, receivedAt: r.received_at, reason: r.reason, label: r.label, modelKind: r.model_kind, mailbox: r.mailbox })), count: rows.length };
    });
  }

  /**
   * "Not read as RFQs": mail the intake called noise in the last 14 days, so a person can check it. Sender, subject, time and why; never the text. Searchable.
   * Rows of the common mailbox are everyone's; rows of a personal mailbox are that person's only. The Owner also gets `othersCounts`: how many each other person has, with no sender or subject.
   */
  @Get('ignored')
  async ignored(@Req() req: AuthedRequest, @Query('q') q = '') {
    const term = String(q).trim().slice(0, 100);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const rows = (await tx.query(
        `SELECT l.id, l.from_addr, l.subject, l.received_at, l.reason, (l.provider_ref IS NOT NULL AND l.mailbox_id IS NOT NULL) AS can_make
         FROM inbound_ledger l WHERE l.outcome = 'noise' AND l.created_at > now() - interval '14 days'
           AND ($1 = '' OR l.from_addr ILIKE $2 OR l.subject ILIKE $2 OR l.reason ILIKE $2) AND ${ignoredVisibleSql('l', 3)}
         ORDER BY l.created_at DESC LIMIT 200`, [term, like, req.session.id])).rows;
      const items = rows.map((r) => ({ id: r.id, from: r.from_addr, subject: r.subject, receivedAt: r.received_at, reason: r.reason, canMake: r.can_make }));
      if (req.session.role !== 'owner') return { items, count: rows.length };
      // counts only, never narrowed by the search (a search must not tell what a colleague's mail says)
      const others = (await tx.query(
        `SELECT u.display_name AS name, count(*)::int AS n FROM inbound_ledger l
         JOIN mailbox m ON m.id = l.mailbox_id AND m.tenant_id = l.tenant_id AND m.kind = 'personal' AND m.user_id <> $1
         JOIN app_user u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
         WHERE l.outcome = 'noise' AND l.created_at > now() - interval '14 days' GROUP BY u.id, u.display_name ORDER BY u.display_name, u.id`, [req.session.id])).rows;
      return { items, count: rows.length, othersCounts: others.map((r) => ({ userName: r.name as string, count: r.n as number })) };
    });
  }

  /** "Make an RFQ from it" on a row of that list. The mail is fetched again (never stored). */
  @Post('ignored/:id/make-rfq') @HttpCode(200)
  async makeFromIgnored(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    const row = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT mailbox_id, provider_ref FROM inbound_ledger l WHERE id = $1 AND outcome = 'noise' AND created_at > now() - interval '14 days' AND ${ignoredVisibleSql('l', 2)}`, [id, req.session.id])).rows[0]);
    if (!row || !row.mailbox_id || !row.provider_ref) throw notFound();
    const item = await (this.deps.fetchOriginal ?? realFetch)(this.deps.db, row.mailbox_id, row.provider_ref).catch(() => null);
    if (!item) throw new Coded(404, 'mail_gone', 'The mailbox no longer has this mail, so an RFQ cannot be made from it. Use the New RFQ form.');
    const inbound = await toInbound(item);
    const made = await runWithUsage({ tenantId: req.tenantId }, () => makeRfqFromNoise(this.deps.db, req.tenantId, id, inbound, req.session.id, { reader: this.deps.reader ?? null, now: this.deps.now() }))
      .catch((e: unknown) => { throw new Coded(409, 'not_made', e instanceof Error ? e.message : 'No RFQ could be made.'); });
    return { id: made.rfqId, reference: made.reference };
  }

  /** The original, fetched from its mailbox now. It is shown, not kept. Only mail from the common mailbox or the person's own: the Owner, who sees a colleague's card, is refused its mail; anyone else gets 404. */
  @Get(':id/mail')
  async mail(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    const card = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT t.mailbox_id, t.provider_ref, (m.kind = 'common' OR m.user_id = $2) AS may_open FROM triage_item t JOIN mailbox m ON m.id = t.mailbox_id AND m.tenant_id = t.tenant_id
       WHERE t.id = $1 AND t.state = 'open' AND ${cardVisibleSql('t', 2)}`, [id, req.session.id])).rows[0]);
    if (!card || !card.mailbox_id || !card.provider_ref) throw notFound();
    if (!card.may_open) throw new Coded(403, 'not_your_mailbox', 'This mail is in a colleague’s own mailbox. Only they can open it.');
    const item = await (this.deps.fetchOriginal ?? realFetch)(this.deps.db, card.mailbox_id, card.provider_ref).catch(() => null);
    if (!item) throw new Coded(404, 'mail_gone', 'The mailbox no longer has this mail.');
    const text = item.text.length > 20000 ? item.text.slice(0, 20000) : item.text;
    return { subject: item.subject, from: item.from.address, fromName: item.from.name, date: item.receivedAt, text, truncated: item.text.length > 20000 };
  }

  /** "Make an RFQ from it": the person decides. The mail is fetched again (never stored), read as far as it can be, and the RFQ is theirs. */
  @Post(':id/make-rfq') @HttpCode(200)
  async makeRfq(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    const card = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT mailbox_id, provider_ref FROM triage_item t WHERE id = $1 AND state = 'open' AND ${cardVisibleSql('t', 2)}`, [id, req.session.id])).rows[0]);
    if (!card || !card.mailbox_id || !card.provider_ref) throw notFound();
    const item = await (this.deps.fetchOriginal ?? realFetch)(this.deps.db, card.mailbox_id, card.provider_ref).catch(() => null);
    if (!item) throw new Coded(404, 'mail_gone', 'The mailbox no longer has this mail, so an RFQ cannot be made from it. Use the New RFQ form.');
    const inbound = await toInbound(item);
    const made = await runWithUsage({ tenantId: req.tenantId }, () => makeRfqFromCard(this.deps.db, req.tenantId, id, inbound, req.session.id, { reader: this.deps.reader ?? null, now: this.deps.now() }))
      .catch((e: unknown) => { throw new Coded(409, 'not_made', e instanceof Error ? e.message : 'No RFQ could be made.'); });
    return { id: made.rfqId, reference: made.reference };
  }

  @Post(':id/not-for-us') @HttpCode(200)
  async notForUs(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`UPDATE triage_item t SET state = 'not_for_us', resolved_by = $2, resolved_at = now() WHERE id = $1 AND state = 'open' AND ${cardVisibleSql('t', 3)} RETURNING ledger_id`, [id, req.actor, req.session.id]);
      if (!r.rowCount) throw notFound();
      if (r.rows[0].ledger_id) await tx.query(`UPDATE inbound_ledger SET reason = left(reason || ' | decided by a person: not for us', 400) WHERE id = $1`, [r.rows[0].ledger_id]);
      await audit(tx, { actor: req.actor, action: 'triage.not_for_us', entity: 'triage_item', entityId: id });
      await addTimeline(tx, { rfqId: null, actor: req.actor, kind: 'triage.not_for_us', data: { id } });
      return { ok: true };
    });
  }

  /**
   * Undo of "Not for us": the card opens again. Only a card THIS person closed as not for us, in the last 10 minutes; anything else answers 404 (as for a card that is not there).
   */
  @Post(':id/reopen') @HttpCode(200)
  async reopen(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE triage_item t SET state = 'open', resolved_by = NULL, resolved_at = NULL
         WHERE id = $1 AND state = 'not_for_us' AND resolved_by = $2 AND resolved_at > now() - interval '10 minutes' AND ${cardVisibleSql('t', 3)} RETURNING ledger_id`, [id, req.actor, req.session.id]);
      if (!r.rowCount) throw notFound();
      if (r.rows[0].ledger_id) await tx.query(`UPDATE inbound_ledger SET reason = replace(reason, ' | decided by a person: not for us', '') WHERE id = $1`, [r.rows[0].ledger_id]);
      await audit(tx, { actor: req.actor, action: 'triage.reopened', entity: 'triage_item', entityId: id });
      await addTimeline(tx, { rfqId: null, actor: req.actor, kind: 'triage.reopened', data: { id } });
      return { ok: true };
    });
  }
}
