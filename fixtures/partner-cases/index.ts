import fs from 'node:fs';
import { CASES } from './cases.ts';
export { CASES };
export { TODAY, type PartnerCase, type PartnerTruth, type PartnerOutcome, type Unit } from './types.ts';
export const HARD_CASES = CASES.filter((c) => c.id.startsWith('hard-'));
export const UNIT_CASES = CASES.filter((c) => c.id.startsWith('unit-'));
export const STOP_CASES = CASES.filter((c) => c.id.startsWith('stop-'));
/** The cases whose reading a Round 4 reader change can alter (warnings, transit, decline, Arabic phrases, dotted figures, coverage): `ONLY=affected` records just these. */
export const AFFECTED_IDS: string[] = (JSON.parse(fs.readFileSync(new URL('./affected.json', import.meta.url), 'utf8')) as { ids: string[] }).ids;
