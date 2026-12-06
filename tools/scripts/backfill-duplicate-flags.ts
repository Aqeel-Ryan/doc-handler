// One-off (and safe to repeat): computes the possible-duplicate marks for every company from the data already stored (decision 47). The worker repeats it daily.
//   pnpm tsx tools/scripts/backfill-duplicate-flags.ts
import { createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { refreshDuplicatesAll } from '@spot/kernel';

loadEnv();
const db = createPool(process.env.DATABASE_OWNER_URL);
console.log(`${await refreshDuplicatesAll(db)} open mark(s) after the pass`);
await db.end();
