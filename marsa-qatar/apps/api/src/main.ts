import { loadEnv } from '@marsa/db/env';
import { BullJobQueue, createDeps } from '@marsa/module-consistency';
import { createApp } from './app.ts';

loadEnv();
const deps = await createDeps({ queue: new BullJobQueue() });
const app = await createApp(deps);
const port = Number(process.env.PORT ?? 4000);
await app.listen(port);
console.log(`api listening on :${port}`);
