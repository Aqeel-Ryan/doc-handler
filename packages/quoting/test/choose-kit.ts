import type { Tx } from '@spot/db';
import { chooseOption, getComparison } from '../src/service/index.ts';
import type { CoverageAnswer } from '../src/compare/choose-coverage.ts';

/**
 * Chooses an option the way the screen does: a person confirms the coverage of EVERY quote of the option (unless already answered). The answers default to Yes for each question the
 * comparison asks (one per quote, in question order); pass `coverage` to give your own, or `answers: 'pre'` to take the pre-answer of each question (a No with its pre-filled place, or Jebel Ali when none).
 */
export async function chooseWithCoverage(tx: Tx, actor: string, rfqId: string, optionId: string, ack: string[] = [], o: { now?: Date; coverage?: CoverageAnswer | CoverageAnswer[]; answers?: 'yes' | 'pre' } = {}) {
  let coverage = o.coverage;
  if (coverage === undefined) {
    const opt = (await getComparison(tx, rfqId)).options.find((x) => x.id === optionId);   // an unknown or old option: the choice itself says why not
    const asks = opt?.coverageQuestion.questions ?? [];
    coverage = asks.map((q): CoverageAnswer => (o.answers === 'pre' && q.preAnswer === 'no' ? { answer: 'no', place: q.prePlace || 'Jebel Ali' } : { answer: 'yes' }));
  }
  return chooseOption(tx, actor, rfqId, optionId, ack, { ...(o.now ? { now: o.now } : {}), ...(Array.isArray(coverage) && coverage.length === 0 ? {} : { coverage }) });
}
