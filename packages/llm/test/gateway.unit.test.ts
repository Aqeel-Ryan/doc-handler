// The name-shield gateway (decision 28; docs/plans/NAME-SHIELD.md sections 2, 5, 8, 10): what the model is sent, what comes back, and every fail-closed path. A fake client only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonTask } from '@spot/kernel';
import { buildDictionary, cassetteFile, createGateway, EMPTY_DICTIONARY, fixedDictionary, noDictionary, runWithUsage, setUsageSink, shieldText, ShieldRefused, type DictionarySource, type MessagesCreate } from '../src/index.ts';
import { GATEWAY_MINT } from '../src/raw/brand.ts';
import { ClaudeJsonReader } from '../src/raw/claude-json.ts';
import { dbDictionarySource } from '../src/shield/db-source.ts';

const DICT = buildDictionary({
  customers: [{ id: 'c1', name: 'Al Noor Trading' }], partners: [{ id: 'p1', name: 'Seaway Lines' }], persons: [{ id: 'u1', name: 'Mona Farid', kind: 'CUSTOMER' }],
  ownDomains: ['marsa.example'], emails: [{ address: 'mona@alnoor.test', kind: 'CUSTOMER' }],
});
const NAMES = ['Al Noor Trading', 'Mona Farid', 'mona@alnoor.test', 'alnoor.test', '+974 4412 3456', 'Seaway Lines'];
const MAIL = 'From: Mona Farid <mona@alnoor.test>\nSubject: rate\n\nAl Noor Trading needs 2x40HC Shanghai to Jebel Ali via Seaway Lines. Call +974 4412 3456.';
const task: JsonTask = { name: 'enquiry', instructions: 'Read the enquiry.', schema: { type: 'object' }, text: MAIL };

function fake(answer: (body: Record<string, unknown>) => unknown = () => ({ customer_name: 'CUSTOMER_1', contact_email: 'CUSTOMER_EMAIL_1', carrier: 'partner 1', note: 'OUTSIDE_PHONE_1' })) {
  const calls: Array<Record<string, unknown>> = [];
  const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: JSON.stringify(answer(p)) }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }; } } } };
  return { client, calls };
}
let dir: string;
const logged: string[] = [];
const quiet = console.error;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shield-')); setUsageSink(() => {}); logged.length = 0; console.error = (...a: unknown[]) => { logged.push(a.join(' ')); }; });
afterEach(() => { console.error = quiet; setUsageSink(null); fs.rmSync(dir, { recursive: true, force: true }); });
const gw = (f = fake(), dictionary: DictionarySource = fixedDictionary(DICT), mode: 'live' | 'record' | 'replay' = 'live') => ({ r: createGateway({ mode, dir, client: f.client, env: {} as never, dictionary }), f });

describe('one call through the gateway', () => {
  it('the model is sent no name, address, domain or phone; the answer comes back restored', async () => {
    const { r, f } = gw();
    expect(await r.readJson(task)).toEqual({ customer_name: 'Al Noor Trading', contact_email: 'mona@alnoor.test', carrier: 'Seaway Lines', note: '+974 4412 3456' });
    const body = JSON.stringify(f.calls[0]).toLowerCase();
    for (const n of NAMES) expect(body, n).not.toContain(n.toLowerCase());
    expect(body).toContain('jebel ali');   // places still go
    expect(r.failures).toBe(0);
    expect(r.stats.shielded).toMatchObject({ CUSTOMER_PERSON: 1, CUSTOMER: 1, PARTNER: 1, CUSTOMER_EMAIL: 1, OUTSIDE_PHONE: 1 });
  });
  it('the instructions and the schema are sent as they are; an image in which the local step finds nothing goes with its own bytes, the text part is shielded (round 4.1)', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7]);
    const f = fake(() => ({ note: 'x' }));
    const r = createGateway({ mode: 'live', dir, client: f.client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: { engine: 'none found', ocr: async () => [], blackOut: async () => { throw new Error('nothing to black out'); } } });
    await r.readJson({ name: 'vision-read', instructions: 'Read the files.', schema: { type: 'object', title: 'S' }, text: 'Files: rates-for-Al Noor Trading.png', images: [{ mediaType: 'image/png', data: png }] });
    const c = f.calls[0]!;
    expect(JSON.stringify(c.system)).toContain('Read the files.');
    expect(JSON.stringify(c.output_config)).toContain('"title":"S"');
    const content = (c.messages as Array<{ content: Array<Record<string, any>> }>)[0]!.content;
    expect(content[0]!.source.data).toBe(Buffer.from(png).toString('base64'));
    expect(content[1]).toEqual({ type: 'text', text: 'Files: rates-for-CUSTOMER_1.png' });
  });
  it('a recording is keyed on the SHIELDED text and holds the placeholders, never a name; replay restores it', async () => {
    const { r } = gw(fake(), fixedDictionary(DICT), 'record');
    await r.readJson(task);
    const shielded = { ...task, text: shieldText(task.text, DICT).text };
    const file = cassetteFile(dir, 'claude-haiku-5-5', shielded);
    expect(await r.cassetteFileOf(task)).toBe(file);
    const stored = fs.readFileSync(file, 'utf8');
    for (const n of NAMES) expect(stored).not.toContain(n);
    const replay = gw(fake(), fixedDictionary(DICT), 'replay');
    expect(await replay.r.readJson(task)).toMatchObject({ customer_name: 'Al Noor Trading' });
    expect(replay.f.calls).toHaveLength(0);
  });
  it('the same task gives the same shielded request every time (deterministic keys)', async () => {
    const { r } = gw();
    expect(await r.cassetteFileOf(task)).toBe(await r.cassetteFileOf({ ...task }));
  });
  it('the mapping is kept for the call only: two calls number on their own', async () => {
    const { r, f } = gw(fake((b) => ({ who: /(?:CUSTOMER|OUTSIDE)_PERSON_1/.exec(JSON.stringify(b.messages))![0] })));
    expect(await r.readJson({ ...task, text: 'Mona Farid wrote' })).toEqual({ who: 'Mona Farid' });
    expect(await r.readJson({ ...task, text: 'Dear Sami,' })).toEqual({ who: 'Sami' });
    expect(f.calls).toHaveLength(2);
  });
  it('logs counts and reasons only, never a name', async () => {
    const { r } = gw(fake(() => ({ who: 'CUSTOMER_7' })));
    await r.readJson(task);
    expect(logged.join('\n')).toMatch(/leak/);
    for (const n of NAMES) expect(logged.join('\n')).not.toContain(n);
  });
});

describe('fails closed: the model is not asked, failures goes up, null comes back', () => {
  it('no company in context, for the product source', async () => {
    const db = { connect: async () => { throw new Error('no database in this test'); } } as never;
    const { r, f } = gw(fake(), dbDictionarySource(db));
    expect(await r.readJson(task)).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(r.failures).toBe(1);
    expect(r.stats.refused.no_tenant).toBe(1);
  });
  it('no dictionary, or a dictionary that cannot be loaded (even with a company in context)', async () => {
    for (const source of [noDictionary, { load: async () => { throw new Error('db down'); } }, dbDictionarySource({ connect: async () => { throw new Error('db down'); } } as never)]) {
      const { r, f } = gw(fake(), source);
      expect(await runWithUsage({ tenantId: '00000000-0000-4000-8000-000000000001' }, () => r.readJson(task))).toBeNull();
      expect(f.calls).toHaveLength(0);
      expect(r.failures).toBe(1);
      expect(r.stats.refused.no_dictionary).toBe(1);
    }
  });
  it('a mail that already holds a placeholder-shaped word (NAME-SHIELD-RECONCILE N4)', async () => {
    for (const text of ['Please quote for Customer 1 and PERSON_2', 'ref EMAIL-3 attached', 'own company 1', 'see CUSTOMER_PERSON_1', 'write to outside email 2', 'Colleague-1 said']) {
      const { r, f } = gw();
      expect(await r.readJson({ ...task, text }), text).toBeNull();
      expect(f.calls).toHaveLength(0);
      expect(r.stats.refused.placeholder_in_text).toBe(1);
    }
    const { r, f } = gw(fake(() => ({ ok: true })));
    expect(await r.readJson({ ...task, text: 'Phone 4412 3456, partner 0a000000-0000, 2 persons, email: a@b.test' })).toEqual({ ok: true });
    expect(f.calls).toHaveLength(1);
  });
  it('a shield error', async () => {
    const { r, f } = gw(fake(), fixedDictionary({} as never));
    expect(await r.readJson(task)).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(r.stats.refused.shield_error).toBe(1);
  });
  it('an answer with a placeholder the call did not issue is not used at all', async () => {
    for (const answer of [{ a: 'CUSTOMER_1', b: 'CUSTOMER_2' }, { a: ['Person 9'] }, { deep: { x: 'PARTY_1' } }, { a: 'OUTSIDE_EMAIL_1' }, { a: 'Partner Person 1' }]) {
      const { r } = gw(fake(() => answer));
      expect(await r.readJson(task)).toBeNull();
      expect(r.failures).toBe(1);
      expect(r.stats.refused.leak).toBe(1);
    }
  });
  it('a dictionary refusal is a ShieldRefused with a reason, never a text', () => {
    expect(new ShieldRefused('no_tenant').message).toBe('name shield refused the call (no_tenant)');
  });
});

describe('the raw reader cannot be used around the gateway', () => {
  it('made without the gateway token, it throws at once', () => {
    expect(() => new ClaudeJsonReader({}, Symbol('fake') as never)).toThrow(/createGateway/);
    expect(() => new ClaudeJsonReader({ mode: 'replay', dir }, GATEWAY_MINT)).not.toThrow();
  });
});

describe('the unshielded reader, for comparisons in test code only', () => {
  it('the empty dictionary with the rule "none" sends the text as it is', async () => {
    const f = fake(() => ({ customer_name: 'Al Noor Trading' }));
    const r = createGateway({ mode: 'live', dir, client: f.client, env: {} as never, dictionary: fixedDictionary(EMPTY_DICTIONARY), rules: ['none'] });
    expect(await r.readJson(task)).toEqual({ customer_name: 'Al Noor Trading' });
    expect(JSON.stringify(f.calls[0])).toContain('Al Noor Trading');
    expect(r.unshielded).toBe(true);
  });
});
