import type { Tx } from '@spot/db';
import { addTimeline, endConfirmation, factsOf, invalidateFor, laneReviewText, recordReview, undoConfirmation } from '@spot/kernel';
import { reopenReview, upsertQuestionsDraft } from '@spot/intake/service';
import { coverageQuestion } from '@spot/quoting/service';
import { Coded } from '../../common/errors.ts';

/**
 * UNDO of an answer MARSA did not ask for (decisions 43, 44a): a carried or matched coverage answer, or a second-lane review answered by a carried answer. The answer is removed, the question is asked again,
 * and the same words never answer it again for that target. The undo is a person's act and is logged as a correction of the carried answer.
 */
export async function undoAutoAnswer(tx: Tx, actor: string, rfqId: string, field: 'coverage' | 'second_lane' | 'place', target: string): Promise<{ field: string; target: string }> {
  if (field === 'place') {
    // a place the customer answered, or what "Same as RFQ-n" filled in: taken out again, so it is asked again. Only while nothing has gone out on it.
    if ((await tx.query(`SELECT 1 FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' AND status IN ('sending', 'sent') UNION ALL SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status IN ('sent', 'accepted') LIMIT 1`, [rfqId])).rowCount) throw new Coded(409, 'already_asked', 'The partners were already asked, or a quotation was sent, so this can no longer be asked again.');
    const c = (await tx.query(`SELECT id, basis, answer, text_shown FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'place' AND target_key = $2 AND state = 'live' AND basis IN ('copied', 'customer_answer') FOR UPDATE`, [rfqId, target])).rows[0];
    if (!c) throw new Coded(404, 'not_found', 'There is nothing here to undo.');
    const ans = (c.answer ?? {}) as { filled?: string[]; question?: Record<string, unknown>; beforeMode?: string | null };
    const changed: string[] = [];
    if (c.basis === 'copied') {
      const f = new Set(ans.filled ?? []);
      const lane: string[] = [];
      if (f.has('origin')) { lane.push('origin_locode = NULL', 'origin_text = NULL'); changed.push('origin'); }
      if (f.has('destination')) { lane.push('dest_locode = NULL', 'dest_text = NULL'); changed.push('destination'); }
      if (f.has('equipment')) { lane.push(`equipment = '{}'::jsonb`, 'mode = $2'); changed.push('equipment', 'mode'); }   // the mode the request had before the copy comes back
      if (lane.length) await tx.query(`UPDATE rfq_lane SET ${lane.join(', ')} WHERE rfq_id = $1 AND seq = 1`, f.has('equipment') ? [rfqId, ans.beforeMode ?? null] : [rfqId]);
      const cols: string[] = [];
      for (const [name, col, nul] of [['goods', 'goods', 'NULL'], ['weight', 'weight_kg', 'NULL'], ['volume', 'volume_cbm', 'NULL'], ['incoterm', 'incoterm', 'NULL'], ['dangerous_goods', 'dangerous_goods', 'false'], ['reefer', 'reefer', 'false'], ['out_of_gauge', 'out_of_gauge', 'false'], ['pieces', 'pieces', `'[]'::jsonb`]] as const) if (f.has(name)) { cols.push(`${col} = ${nul}`); changed.push(col); }
      if (cols.length) await tx.query(`UPDATE rfq SET ${cols.join(', ')}, updated_at = now() WHERE id = $1`, [rfqId]);
    } else {
      const side = target === 'origin' ? 'origin' : target === 'destination' ? 'dest' : null;
      if (!side) throw new Coded(404, 'not_found', 'There is nothing here to undo.');
      await tx.query(`UPDATE rfq_lane SET ${side}_locode = NULL WHERE rfq_id = $1 AND seq = 1`, [rfqId]);
      changed.push(target);
      if (ans.question) await tx.query(`UPDATE rfq SET open_questions = open_questions || $2::jsonb, updated_at = now() WHERE id = $1`, [rfqId, JSON.stringify([ans.question])]);   // the question is open again
    }
    await invalidateFor(tx, rfqId, factsOf(changed), actor, 'edit');
    await upsertQuestionsDraft(tx, rfqId, actor);
    await endConfirmation(tx, { rfqId, field: 'place', targetKey: target, actor, reason: 'undo' });
    await undoConfirmation(tx, { rfqId, field: 'place', targetKey: target, text: c.text_shown ?? '', actor, basis: c.basis });
    await recordReview(tx, { kind: c.basis === 'copied' ? 'repeat_order' : 'place', actor, field: 'carried_undo', rfqId, systemAnswer: c.basis, personAnswer: 'asked_again', basis: 'carried_undo' });
  } else if (field === 'second_lane') {
    const v = (await tx.query(`SELECT id, kind, evidence_text, basis, state FROM lane_review WHERE id::text = $1 AND rfq_id = $2`, [target, rfqId])).rows[0];
    if (!v || v.basis !== 'carried' || v.state !== 'answered') throw new Coded(404, 'not_found', 'There is no carried answer to undo here.');
    await reopenReview(tx, actor, v.id, {}, rfqId);
    await undoConfirmation(tx, { rfqId, field: 'second_lane', targetKey: v.id, text: await laneReviewText(tx, rfqId, v.kind, v.evidence_text), actor, basis: 'carried' });
    await recordReview(tx, { kind: 'second_lane', actor, field: 'carried_undo', rfqId, systemAnswer: 'carried', personAnswer: 'asked_again', basis: 'carried_undo' });
  } else {
    const e = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0]?.coverage_confirmed as Array<{ quote_ids?: string[]; basis?: string; textKey?: string; option_id?: string }> | undefined;
    const hit = (e ?? []).find((c) => (c.quote_ids ?? []).includes(target) && (c.basis === 'carried' || c.basis === 'matched'));
    let text = hit?.textKey ?? null; let basis = (hit?.basis ?? 'carried') as 'carried' | 'matched';
    if (hit) {
      await tx.query(`UPDATE rfq SET coverage_confirmed = $2::jsonb, chosen_option_id = NULL, chosen_ack = NULL, stage = CASE WHEN stage = 'quote' THEN 'compare' ELSE stage END WHERE id = $1`, [rfqId, JSON.stringify((e ?? []).filter((c) => c !== hit))]);
      // a quotation DRAFT that rested on the answer is withdrawn: it cannot be sent (the Send route refuses a quotation that is not current); the person chooses and answers again
      const gone = await tx.query(`UPDATE customer_quote SET status = 'withdrawn' WHERE rfq_id = $1 AND status = 'draft' RETURNING id`, [rfqId]);
      if (gone.rowCount) await addTimeline(tx, { rfqId, actor, kind: 'quotation.withdrawn', data: { why: 'a coverage answer was undone' } });
    }
    else {
      // shown but not yet recorded (the option was not chosen): find the question as the screen showed it
      const opt = (await tx.query(`SELECT id, partner_quote_ids FROM quote_option WHERE rfq_id = $1 AND status = 'current' AND $2 = ANY(partner_quote_ids::text[])`, [rfqId, target])).rows[0];
      if (!opt) throw new Coded(404, 'not_found', 'There is no carried answer to undo here.');
      const q = await coverageQuestion(tx, rfqId, opt.id, opt.partner_quote_ids);
      const a = q.auto.find((x) => x.quoteId === target);
      if (!a) throw new Coded(404, 'not_found', 'There is no carried answer to undo here.');
      text = a.text; basis = a.basis;
    }
    await endConfirmation(tx, { rfqId, field: 'coverage', targetKey: target, actor, reason: 'undo' });
    await undoConfirmation(tx, { rfqId, field: 'coverage', targetKey: target, text: text ?? '', actor, basis });
    await recordReview(tx, { kind: 'coverage', actor, field: 'carried_undo', rfqId, systemAnswer: basis, personAnswer: 'asked_again', basis: 'carried_undo' });
  }
  await addTimeline(tx, { rfqId, actor, kind: 'confirmation.undone', data: { field, target } });
  return { field, target };
}
