import { CASES } from './cases.ts';
export { CASES };
export { TODAY, type PartnerCase, type PartnerTruth, type PartnerOutcome, type Unit } from './types.ts';
export const HARD_CASES = CASES.filter((c) => c.id.startsWith('hard-'));
