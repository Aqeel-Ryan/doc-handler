// THE WHATSAPP CHAT RECORDING RUN (round 4.5). Reads the 20 SYNTHETIC English chats (fixtures/whatsapp-chats/chats.json) through the customer line's own reader (readEnquiry on the chat's messages
// joined with a newline, no sender, no subject: packages/intake/src/whatsapp/process.ts), through the name-shield gateway with the fixture dictionary, with exactly the request the eval
// `whatsapp-chat-read` (evals/whatsapp.eval.ts) replays: task enquiry, the date line WHATSAPP_TODAY (2026-12-08). Only a chat whose request has no cassette is asked ('fill' mode).
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-whatsapp-cases.ts    (the main session only, after the pre-flight tools/scripts/preflight.ts; the key is read from .env and never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-whatsapp-cases.ts    (dry pass: replay only, no key, no call; writes NO file: the report and the DRY-PASS-CALLS line go to stdout)
// Hard cap: 30 calls or USD 0.05 by default (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. At most one call per chat (the enquiry request).
// Nothing is tuned here: the truths were written before the run; the report only counts (the same scoring as the eval).
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { cassetteDir, createGateway, fixedDictionary, setUsageSink } from '../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { readEnquiry } from '../../packages/intake/src/read/enquiry.ts';
import { CHATS, chatContext, chatMail, scoreChat } from '../../evals/whatsapp.eval.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import type { JsonTask } from '../../packages/kernel/src/index.ts';

loadEnv();
dropKeyOnDryPass();
const CAP = capOf({ calls: 30, usd: 0.05 });
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

async function main(): Promise<void> {
  if (!REPORT_ONLY && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed), or run with REPORT_ONLY=1. Nothing was called.'); process.exitCode = 2; return; }
  const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);
  const cap = capped.stats;
  const gateway = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: REPORT_ONLY ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() });
  const pending = new PendingCalls();
  if (REPORT_ONLY) pending.watch(gateway);

  const lines: string[] = [], details: string[] = [];
  let passed = 0, total = 0, noReading = 0, leaksTotal = 0;
  for (const c of CHATS()) {
    if (halted(cap)) break;
    pending.caseId = c.id;
    let asked = false, missing = false;
    const leaked = new Set<string>();
    const before = gateway.failures;
    // the shield check on every request: no mustHide string may be in the text the model is sent
    const reader = { id: gateway.id, get failures() { return gateway.failures; }, readJson: async (t: JsonTask) => {
      asked = true;
      const s = await gateway.shield(t);
      if ('task' in s) for (const h of c.mustHide ?? []) if (s.task.text.includes(h)) leaked.add(h);
      try { return await gateway.readJson(t); } catch { missing = true; return null; }   // a dry pass: no cassette (counted by PendingCalls); never a live call
    } };
    const r = await readEnquiry(chatMail(c), chatContext(reader));
    const noModel = asked && (missing || gateway.failures > before);
    if (noModel && REPORT_ONLY) { noReading++; lines.push(`| ${c.id} | ${c.kind} | no cassette | - | ${leaked.size ? [...leaked].join(', ') : 'none'} |`); leaksTotal += leaked.size; continue; }
    const scored = scoreChat(c, r);
    const right = scored.filter(([, ok]) => ok).length;
    const hides = (c.mustHide ?? []).length, hidden = hides - leaked.size;
    passed += right + hidden; total += scored.length + hides; leaksTotal += leaked.size;
    for (const [k, ok] of scored) if (!ok) details.push(`- **${c.id}** ${k}: expected ${JSON.stringify((c.truth as unknown as Record<string, unknown>)[k] ?? c.truth.enquiry)}`);
    for (const h of leaked) details.push(`- **${c.id}** SHOWN TO THE MODEL: "${h}"`);
    lines.push(`| ${c.id} | ${c.kind} | ${!asked ? 'rules (no model asked)' : noModel ? 'FAILED' : 'read'} | ${right}/${scored.length} | ${leaked.size ? [...leaked].join(', ') : 'none'} |`);
    process.stdout.write(`${c.id.padEnd(5)} right=${right}/${scored.length} leaked=${leaked.size}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }
  const ok = usage.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (f(u) ?? 0), 0);
  const md = [
    `# WhatsApp chat recording run, ${new Date().toISOString().slice(0, 10)}${REPORT_ONLY ? ' (DRY PASS: replay only, no live call)' : ''}`,
    '',
    `The 20 synthetic English chats (fixtures/whatsapp-chats/chats.json) through readEnquiry as the customer line reads them (messages joined with a newline, no sender, no subject), date line 2026-12-08: the request evals/whatsapp.eval.ts replays.`,
    `${liveCallsLine(cap)} (cap ${CAP.calls}, counting both); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (cap ${CAP.usd})${haltNote(cap)}. Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out.`,
    `Chats with no reading yet: ${noReading}. Scored units (enquiry or not, truth fields, names and phones hidden) in the chats read: ${passed}/${total}. Names or phones that would reach the model: ${leaksTotal}.`,
    '',
    '| chat | kind | reading | fields right | shown to the model (must be none) |', '|---|---|---|---|---|', ...lines,
    '', '## Misses', ...(details.length ? details : ['- none']),
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(REPORT_ONLY ? pending.report('record-whatsapp-cases', CAP, 'MAX_CALLS / MAX_USD') : []),
  ].join('\n');
  if (REPORT_ONLY) { console.log(md); return; }   // a dry pass writes nothing
  const reportFile = 'WHATSAPP-CHATS-RUN.md';
  fs.writeFileSync(path.join(root, 'docs/records', reportFile), `${md}\n`);
  if (usage.length) fs.appendFileSync(path.join(root, 'fixtures/whatsapp-chats/usage.jsonl'), `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n`);
  console.log(`\n${md.split('\n').slice(0, 6).join('\n')}\n(full report: docs/records/${reportFile})`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
