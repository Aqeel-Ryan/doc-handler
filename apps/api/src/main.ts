import { assertRuntimeRole, createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { assertSafeAuthConfig } from '@spot/access';
import { createApp } from './app.module.ts';

loadEnv();
assertSafeAuthConfig();
const db = createPool();
await assertRuntimeRole(db);   // production only: the app must not run as an owner or a role that bypasses row-level security
const app = await createApp({ db, now: () => new Date() });
const port = Number(process.env.API_PORT ?? 4110);
const host = process.env.HOST || '127.0.0.1';
await app.listen(port, host);
console.log(`api listening on ${host}:${port}`);
