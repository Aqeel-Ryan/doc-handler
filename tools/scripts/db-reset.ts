// DEV ONLY: wipes the local database (every table, every tenant), re-runs migrations, reseeds the
// dev tenant, and empties the job queues (their jobs point at rows that no longer exist).
// Object storage is left alone; new uploads overwrite by content hash.
//   pnpm db:reset --yes
import pg from 'pg';
import { createPool } from '@marsa/db';
import { obliterateQueues } from '@marsa/module-consistency';
import { migrate } from '../../packages/db/src/migrate.ts';
import { loadEnv } from '../../packages/db/src/env.ts';
import { DEV_TENANT_ID, seedDevUsers, seedReferenceTables, seedTenant } from './seed.ts';

loadEnv();
const url = process.env.DATABASE_OWNER_URL;
const fail = (msg: string) => { console.error(`db:reset refused: ${msg}`); process.exit(1); };
if (!url) fail('DATABASE_OWNER_URL is not set');
if (process.env.NODE_ENV === 'production') fail('NODE_ENV=production');
const host = new URL(url!).hostname;
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) fail(`database host is ${host}; only a local database can be reset`);
if (!process.argv.includes('--yes')) fail(`this deletes every row in ${new URL(url!).pathname.slice(1)} on ${host}. Re-run with --yes`);

const owner = new pg.Client({ connectionString: url });
await owner.connect();
await owner.query('DROP SCHEMA public CASCADE');
await owner.query('CREATE SCHEMA public');
await owner.end();
console.log('dropped schema public');

console.log(`migrations: ${(await migrate(url)).join(', ')}`);
await seedReferenceTables(url);
const db = createPool();
await seedTenant(db, DEV_TENANT_ID, 'Demo Forwarder W.L.L');
await seedDevUsers(db);
await db.end();
console.log(`seeded reference data and tenant ${DEV_TENANT_ID}`);

console.log(`emptied queues ${(await obliterateQueues()).join(', ')}`);
process.exit(0);
