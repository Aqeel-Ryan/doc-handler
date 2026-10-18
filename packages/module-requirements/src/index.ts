/**
 * MODULE 1 public API. Other modules import ONLY this file (enforced by lint + CI).
 */
export { resolveRequirements } from './resolve.ts';
export type { Requirement, RequirementContext } from '@marsa/kernel';
