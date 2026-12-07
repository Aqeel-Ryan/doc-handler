// THE UNSHIELDED READER, test code only (NAME-SHIELD.md 2.3; tools/dev/check-boundaries.mjs refuses the rule 'none' outside a test/ folder).
// Its one user outside the unit tests is tools/scripts/shield-compare.ts, which reads SYNTHETIC fixture text twice (shielded and not) to measure what the shield costs in reading
// quality. The product, the evals and the recording scripts never use it. Its cassettes are keyed on the unshielded text, so they never answer a shielded request.
import { createGateway, EMPTY_DICTIONARY, fixedDictionary, type GatewayOptions, type ShieldedReader } from '../src/index.ts';

export const unshieldedGateway = (o: Omit<GatewayOptions, 'dictionary' | 'rules'>): ShieldedReader =>
  createGateway({ ...o, dictionary: fixedDictionary(EMPTY_DICTIONARY), rules: ['none'] });
