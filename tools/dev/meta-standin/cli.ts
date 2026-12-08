// Starts the Meta stand-in (./server.ts) as its own process, for the browser stack (e2e/run.ts) and a local demo: `pnpm exec tsx tools/dev/meta-standin/cli.ts` (META_STANDIN_PORT, default 4118).
// Refused when NODE_ENV=production. Prints one line, META_STANDIN_UP <url>, once it listens; stops on SIGTERM or SIGINT.
import { startMetaStandin } from './server.ts';

const port = Number(process.env.META_STANDIN_PORT ?? 4118);
const s = await startMetaStandin({ port, mediaTtlSeconds: Number(process.env.META_STANDIN_MEDIA_TTL ?? 300) });
console.log(`META_STANDIN_UP ${s.url}`);
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { void s.close().then(() => process.exit(0)); });
