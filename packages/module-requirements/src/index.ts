/**
 * MODULE 1 public API. Other modules import ONLY this file (enforced by lint + CI).
 */
export { resolveRequirements } from './resolve.ts';
export {
  lookupTariffLine, normaliseTariffCode, TariffLookup, TARIFF_NOT_FOUND_MESSAGE,
  type TariffLookupResult, type TariffLineFound, type TariffLineNotFound,
} from './tariff-lookup.ts';
export type { Requirement, RequirementContext } from '@marsa/kernel';
export * from './tariff-editions.ts';
export * from './code-suggest.ts';
export * from './customs-checks.ts';
export * from './customs-evaluate.ts';
export * from './translate-goods.ts';
export * from './customs-audit.ts';
