// THE PRE-FLIGHT (round 3.3): run it before ANY recording run. One tiny synthetic Haiku call through the same capped client and gateway as the recording scripts
// (cap 1 call / USD 0.01), to learn whether the provider accepts calls now (key, credit balance, model), before a run spends anything or stops half way.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/preflight.ts    (the key is read from .env; it is never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/preflight.ts    (no key, no call: says what it would send)
// Prints "PREFLIGHT OK" (exit 0) or "PREFLIGHT REFUSED: <status> <error type>" (exit 5). Writes nothing: no cassette, no usage log, no report.
import { loadEnv } from '../../packages/db/src/env.ts';
import { HAIKU, setUsageSink } from '../../packages/llm/src/index.ts';
import { anthropicClient } from '../../packages/llm/src/record.ts';
import { dropKeyOnDryPass, EXIT_REFUSED, liveCallsLine, preflight, PREFLIGHT_CAP, REPORT_ONLY } from './lib/recording.ts';
import { PREFLIGHT_MAX_TOKENS } from './lib/preflight-task.ts';

loadEnv();
dropKeyOnDryPass();

async function main(): Promise<void> {
  if (REPORT_ONLY) { console.log(`PREFLIGHT DRY PASS: no call made. A pre-flight sends 1 synthetic ${HAIKU} call (max_tokens ${PREFLIGHT_MAX_TOKENS}), cap ${PREFLIGHT_CAP.calls} call / USD ${PREFLIGHT_CAP.usd}.`); return; }
  if (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
  let tokens = { in: 0, out: 0, cost: 0 };
  setUsageSink((e) => { tokens = { in: tokens.in + (e.inputTokens ?? 0), out: tokens.out + (e.outputTokens ?? 0), cost: tokens.cost + (e.cost ?? 0) }; });
  const r = await preflight(anthropicClient(process.env.ANTHROPIC_API_KEY));
  console.log(r.line);
  console.log(`${liveCallsLine(r.stats)}; ${tokens.in} in / ${tokens.out} out tokens, USD ${tokens.cost.toFixed(6)}.`);
  if (!r.ok) { console.error('Do not start a recording run: the provider refuses calls (see the status and error type above).'); process.exitCode = EXIT_REFUSED; }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
