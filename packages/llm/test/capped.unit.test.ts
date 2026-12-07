import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonTask } from '@spot/kernel';
import { createGateway, EMPTY_DICTIONARY, fixedDictionary, setUsageSink, type MessagesCreate, type UsageEntry } from '../src/index.ts';
import { cappedClient, ProviderStopped, refusalOf } from '../src/record.ts';

// Round 3.3: a refused call is counted and reported as refused (never as answered), and a recording script stops at its first provider refusal (stopOnRefusal).
// The product never uses the capped client: there a failed call stays a failed read (null, counted in failures, no throw), call after call.
const task: JsonTask = { name: 'enquiry', instructions: 'Read the enquiry.', schema: { type: 'object' }, text: 'Please quote 2x40HC from Jebel Ali to Mombasa.' };
/** The SDK's error for an HTTP refusal, with the same fields (status, type, error body). The SDK is not imported here (eslint: every call goes through the gateway). */
const apiError = (status: number, type: string, message: string) => Object.assign(new Error(`${status} ${JSON.stringify({ type: 'error', error: { type, message } })}`), { status, type, error: { type: 'error', error: { type, message } } });
const credit = () => apiError(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.');

function fake(replies: Array<'ok' | Error>) {
  let i = 0;
  const sent: Array<Record<string, unknown>> = [];
  const client: MessagesCreate = { beta: { messages: { create: async (p) => {
    sent.push(p);
    const r = replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    return { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 10 } };
  } } } };
  return { client, sent };
}

let usage: UsageEntry[];
let quiet: typeof console.error;
beforeEach(() => { usage = []; setUsageSink((e) => { usage.push(e); }); quiet = console.error; console.error = () => undefined; });
afterEach(() => { setUsageSink(null); console.error = quiet; });
const gateway = (client: MessagesCreate) => createGateway({ mode: 'live', dir: '/nonexistent', client, env: {} as never, dictionary: fixedDictionary(EMPTY_DICTIONARY) });

describe('refusalOf', () => {
  it('names the status and the API error type, nothing else', () => {
    expect(refusalOf(credit())).toMatchObject({ status: '400', type: 'invalid_request_error' });
    expect(refusalOf(apiError(401, 'authentication_error', 'invalid x-api-key'))).toMatchObject({ status: '401', type: 'authentication_error' });
    expect(refusalOf(new Error('socket hang up'))).toMatchObject({ status: 'no-status', type: 'Error' });
  });
});

describe('the capped client counts answered and refused calls apart', () => {
  it('a refused call is counted as refused, not answered; the cap counts both', async () => {
    const f = fake(['ok', credit(), 'ok']);
    const { client, stats } = cappedClient(f.client, { maxCalls: 10, maxUsd: 1 });
    const gw = gateway(client);
    for (let n = 0; n < 3; n++) await gw.readJson(task);
    expect(stats).toMatchObject({ calls: 3, answered: 2, refused: 1, stopped: null, capHit: false });
    expect(stats.refusals).toEqual([expect.stringMatching(/^400 invalid_request_error: .*credit balance is too low/)]);
  });
  it('stopOnRefusal: the first refusal stops the run; later requests are not sent and not counted', async () => {
    const f = fake([credit(), 'ok']);
    const lines: string[] = [];
    const { client, stats } = cappedClient(f.client, { maxCalls: 10, maxUsd: 1 }, { stopOnRefusal: true, log: (l) => lines.push(l) });
    const gw = gateway(client);
    expect(await gw.readJson(task)).toBeNull();
    expect(await gw.readJson(task)).toBeNull();   // turned away unsent
    await expect(client.beta.messages.create({ model: 'x' })).rejects.toBeInstanceOf(ProviderStopped);
    expect(f.sent).toHaveLength(1);
    expect(stats).toMatchObject({ calls: 1, answered: 0, refused: 1, stopped: '400 invalid_request_error' });
    expect(lines.join('\n')).toMatch(/PROVIDER REFUSED a call \(400 invalid_request_error\).*\n.*run stops now/);
  });
});

describe('the product reader path is unchanged', () => {
  it('a 400 is a failed read every time: null, counted in failures, a failed usage row, no throw, no stop', async () => {
    const f = fake([credit()]);
    const gw = gateway(f.client);   // the product's client: no cap, no stop
    expect(await gw.readJson(task)).toBeNull();
    expect(await gw.readJson(task)).toBeNull();
    expect(f.sent).toHaveLength(2);
    expect(gw.failures).toBe(2);
    expect(usage.map((u) => u.status)).toEqual(['failed', 'failed']);
  });
});
