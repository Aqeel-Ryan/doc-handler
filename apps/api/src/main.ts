import { assertRuntimeRole, createPool } from '@spot/db';
import { loadEnv } from '@spot/db/env';
import { assertSafeAuthConfig } from '@spot/access';
import { installUsageSink, jsonReaderFromEnv } from '@spot/llm';
import { createApp } from './app.module.ts';

loadEnv();
assertSafeAuthConfig();
const db = createPool();
await assertRuntimeRole(db);   // production only: the app must not run as an owner or a role that bypasses row-level security
installUsageSink(db);                // no model call is made without a usage record
const reader = jsonReaderFromEnv();  // null unless a model is switched on: then the rules read everything
const app = await createApp({ db, now: () => new Date(), reader });
const port = Number(process.env.API_PORT ?? 4110);
const host = process.env.HOST || '127.0.0.1';
await app.listen(port, host);
console.log(`api listening on ${host}:${port}`);
