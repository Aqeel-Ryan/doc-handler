import { installUsageSink } from '@marsa/platform';
import { loadEnv } from '@marsa/db/env';
import { createDeps } from '@marsa/module-consistency';
import { BullJobQueue } from '@marsa/platform';
import { createApp } from './app.module.ts';

loadEnv();
const deps = await createDeps({ queue: new BullJobQueue() });
installUsageSink(deps.db);   // no model call is made without a usage record (docs/guides/usage-logging.md)
const app = await createApp(deps);
const port = Number(process.env.PORT ?? 4000);
// Loopback by default; HOST=0.0.0.0 exposes it on the network (docs/reference/PRE-DEPLOY-CHECKLIST.md).
const host = process.env.HOST ?? '127.0.0.1';
await app.listen(port, host);
console.log(`api listening on ${host}:${port}`);
