import type { Tx } from '@spot/db';
import { listsStatus, sanctionsStatus, type HitView } from '@spot/sanctions/service';

export interface SanctionsLines {
  /** Open or confirmed hits on the RFQ's parties: nothing can be sent. */
  blocked: boolean; hits: HitView[];
  /** A warning per list older than the company allows (never a block). */
  warnings: string[];
  /** 'Sanctions lists are not loaded: this was not screened.' when no list is loaded (never a block); else null. */
  notScreened: string | null;
}

/** What the draft view shows about sanctions. Reads only (the screening itself runs when Send is pressed). */
export async function sanctionsLines(tx: Tx, rfqId: string, now: Date = new Date()): Promise<SanctionsLines> {
  const s = await sanctionsStatus(tx, rfqId, now);
  const max = (await listsStatus(tx, now)).maxAgeDays;
  return {
    blocked: s.blocked, hits: [...s.openHits, ...s.confirmedHits],
    warnings: s.staleLists.map((l) => `The sanctions list “${l.name}” is ${l.ageDays} days old (more than the ${max} days you allow): the check may miss recent additions.`),
    notScreened: s.notScreenedLine,
  };
}
