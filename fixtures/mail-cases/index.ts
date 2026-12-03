import { BASIC, INSIDE_CASES } from './basic.ts';
import { HARD } from './hard.ts';
import type { Case } from './types.ts';
export { TODAY, INSIDE_DOMAIN, isInsideAddress, type Case, type Truth } from './types.ts';
export const CASES: Case[] = [...BASIC, ...INSIDE_CASES, ...HARD];
