import type { Tx } from '@spot/db';
import type { Changes } from './current.ts';

export interface AnswerView { id: string; intent: string; plainYes: boolean; readBy: string; at: string; needsPerson: boolean; handledBy: string | null; quoteId: string | null }
export interface ProposalView { id: string; kind: 'change' | 'cancel'; status: string; changes: Changes; answerId: string | null; at: string }
export interface AnswersView { answers: AnswerView[]; proposals: ProposalView[]; paused: boolean; revised: { at: string; needsNewComparison: boolean } | null }

/** The latest answers and the open proposals of an RFQ. Never any mail text (none is kept). */
export async function listAnswers(tx: Tx, rfqId: string): Promise<AnswersView> {
  const a = (await tx.query(`SELECT id, intent, plain_yes, read_by, created_at, handled_at, handled_by, quote_id FROM customer_answer WHERE rfq_id = $1 ORDER BY created_at DESC LIMIT 10`, [rfqId])).rows;
  const p = (await tx.query(`SELECT id, kind, status, changes, answer_id, created_at FROM amendment_proposal WHERE rfq_id = $1 AND status = 'open' ORDER BY created_at DESC`, [rfqId])).rows;
  const r = (await tx.query(`SELECT status, stage FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  const rev = (await tx.query(`SELECT decided_at FROM amendment_proposal WHERE rfq_id = $1 AND status = 'applied' AND kind = 'change' ORDER BY decided_at DESC LIMIT 1`, [rfqId])).rows[0];
  return {
    answers: a.map((x) => ({ id: x.id, intent: x.intent, plainYes: x.plain_yes, readBy: x.read_by, at: x.created_at.toISOString(), needsPerson: !x.handled_at, handledBy: x.handled_by, quoteId: x.quote_id })),
    proposals: p.map((x) => ({ id: x.id, kind: x.kind, status: x.status, changes: x.changes, answerId: x.answer_id, at: x.created_at.toISOString() })),
    paused: r?.status === 'paused',
    revised: rev && r?.stage === 'sourcing' ? { at: rev.decided_at.toISOString(), needsNewComparison: true } : null,
  };
}
