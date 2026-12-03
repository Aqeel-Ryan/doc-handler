import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A handful of real UN/LOCODE rows (release 2025-1) in UNECE's own publication format, for tests only. It is never loaded into a real database:
 * the real table comes from `pnpm unlocode:import`. Parse it with parseUnlocodeCsv (packages/db/src/unlocode.ts); load it with applyUnlocode(..., { source: 'seed' }).
 */
export const UNLOCODE_SEED_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'unlocode-seed.csv');
export const readUnlocodeSeedText = (): string => fs.readFileSync(UNLOCODE_SEED_PATH, 'utf8');
