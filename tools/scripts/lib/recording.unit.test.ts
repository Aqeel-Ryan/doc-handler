import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonTask } from '../../../packages/kernel/src/index.ts';
import { createGateway, fixedDictionary, setUsageSink, type MessagesCreate } from '../../../packages/llm/src/index.ts';
import { FIXTURE_DICTIONARY } from '../../../fixtures/shield/dictionary.ts';
import { endRun, EXIT_REFUSED, halted, haltNote, liveCallsLine, preflight, runClient } from './recording.ts';
import { PREFLIGHT_INSTRUCTIONS } from './preflight-task.ts';

// Round 3.3, the two tooling defects: (1) a refused call is counted and reported as refused/failed, from the real outcome, never from the attempt count;
// (2) a recording script stops at its first provider refusal. And the pre-flight. A fake client only: no key, no live call.
/** What the SDK throws for HTTP 400 "credit balance too low" (the same fields as its APIError; the SDK itself is not imported outside packages/llm). */
const credit = () => Object.assign(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}'), {
  status: 400, type: 'invalid_request_error', error: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } },
});
function fake(replies: Array<'ok' | Error>) {
  let i = 0;
  const sent: Array<Record<string, unknown>> = [];
  const client: MessagesCreate = { beta: { messages: { create: async (p) => {
    sent.push(p);
    const r = replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    return { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', usage: { input_tokens: 50, output_tokens: 5 } };
  } } } };
  return { client, sent };
}
const tasks: JsonTask[] = Array.from({ length: 5 }, (_, n) => ({ name: 'enquiry', instructions: 'Read the enquiry.', schema: { type: 'object' }, text: `Synthetic case ${n}: please quote 1x20GP.` }));

/** The loop every recording script runs: one request per case, ended by halted(). */
async function scriptLoop(failures: () => number, read: (t: JsonTask) => Promise<unknown>) {
  const rows: Array<{ status: 'asked' | 'failed' }> = [];
  for (const t of tasks) {
    if (halted(stats)) break;
    const before = failures();
    const answer = await read(t);
    rows.push({ status: answer === null || failures() > before ? 'failed' : 'asked' });
  }
  return rows;
}
let stats: ReturnType<typeof runClient>['stats'];
let quiet: typeof console.error;
let exitBefore: typeof process.exitCode;
beforeEach(() => { setUsageSink(() => undefined); quiet = console.error; console.error = () => undefined; exitBefore = process.exitCode; });
afterEach(() => { setUsageSink(null); console.error = quiet; process.exitCode = exitBefore; });

describe('a recording script stops at the first provider refusal', () => {
  it('a 400 on the first call: one call sent, the case reported as failed, the run halted, exit code non-zero', async () => {
    const f = fake([credit(), 'ok']);
    const run = runClient({ calls: 100, usd: 1 }, f.client);
    stats = run.stats;
    const gw = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'live', client: run.client, dir: '/nonexistent' });
    const rows = await scriptLoop(() => gw.failures, (t) => gw.readJson(t));
    expect(f.sent).toHaveLength(1);
    expect(rows).toEqual([{ status: 'failed' }]);
    expect(halted(stats)).toBe(true);
    expect(liveCallsLine(stats)).toBe('Live calls: 0 answered, 1 refused/failed');
    expect(haltNote(stats)).toMatch(/PROVIDER REFUSED \(400 invalid_request_error\): the run stopped at the first refusal/);
    const said: string[] = [];
    expect(endRun(stats, (l) => said.push(l))).toBe(true);
    expect(process.exitCode).toBe(EXIT_REFUSED);
    expect(said.join('\n')).toMatch(/RUN STOPPED: the provider refused a call \(400 invalid_request_error\)\. Live calls: 0 answered, 1 refused\/failed/);
  });
  it('answered calls before the refusal are counted as answered, the refused one as refused (not from the attempt count)', async () => {
    const f = fake(['ok', 'ok', credit(), 'ok']);
    const run = runClient({ calls: 100, usd: 1 }, f.client);
    stats = run.stats;
    const gw = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'live', client: run.client, dir: '/nonexistent' });
    const rows = await scriptLoop(() => gw.failures, (t) => gw.readJson(t));
    expect(rows.map((r) => r.status)).toEqual(['asked', 'asked', 'failed']);
    expect(f.sent).toHaveLength(3);
    expect(liveCallsLine(stats)).toBe('Live calls: 2 answered, 1 refused/failed');
  });
  it('a run with no refusal is not halted and keeps its exit code', async () => {
    const f = fake(['ok']);
    const run = runClient({ calls: 100, usd: 1 }, f.client);
    stats = run.stats;
    const gw = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: 'live', client: run.client, dir: '/nonexistent' });
    expect(await scriptLoop(() => gw.failures, (t) => gw.readJson(t))).toHaveLength(5);
    expect(liveCallsLine(stats)).toBe('Live calls: 5 answered, 0 refused/failed');
    expect(haltNote(stats)).toBe('');
    process.exitCode = undefined;
    expect(endRun(stats)).toBe(false);
    expect(process.exitCode).toBeUndefined();
  });
});

describe('the pre-flight', () => {
  it('OK when the provider answers: one Haiku call, small max_tokens, the registered instruction', async () => {
    const f = fake(['ok']);
    const r = await preflight(f.client);
    expect(r.ok).toBe(true);
    expect(r.line).toMatch(/^PREFLIGHT OK/);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 64, system: [{ text: PREFLIGHT_INSTRUCTIONS }] });
  });
  it('REFUSED with the status and the error type when the provider refuses', async () => {
    const f = fake([credit()]);
    const r = await preflight(f.client);
    expect(r.ok).toBe(false);
    expect(r.line).toBe('PREFLIGHT REFUSED: 400 invalid_request_error');
    expect(r.stats).toMatchObject({ answered: 0, refused: 1 });
  });
});
