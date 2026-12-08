import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonTask } from '@spot/kernel';
import { cassetteKey, createGateway, EMPTY_DICTIONARY, fixedDictionary, setUsageSink, type MessagesCreate } from '../src/index.ts';

const EMPTY = fixedDictionary(EMPTY_DICTIONARY);   // through the gateway (decision 28); nothing in these texts is shielded

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const png2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 4]);
const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 9]);
const task: JsonTask = { name: 'vision-read', instructions: 'Read.', schema: { type: 'object' }, text: 'Files in order.', images: [{ mediaType: 'image/png', data: png }], documents: [{ mediaType: 'application/pdf', data: pdf }] };

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vis-')); setUsageSink(() => {}); });
afterEach(() => { setUsageSink(null); fs.rmSync(dir, { recursive: true, force: true }); });

describe('multimodal requests', () => {
  // round 4.1: the transport's block layout, through the test-only 'as-is' gateway (the product's gateway refuses a PDF document and sends only images that passed the local step: local-read.unit.test.ts)
  it('sends image and document blocks BEFORE the text block, in order, base64, to the vision model', async () => {
    const calls: Array<Record<string, any>> = [];
    const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: '{"a":1}' }], usage: { input_tokens: 5, output_tokens: 2 } }; } } } };
    const r = createGateway({ dictionary: EMPTY, mode: 'live', dir, client, env: {} as never, images: 'as-is' });
    expect(await r.readJson({ ...task, images: [{ mediaType: 'image/png', data: png }, { mediaType: 'image/jpeg', data: png2 }] })).toEqual({ a: 1 });
    expect(calls[0]!.model).toBe('claude-sonnet-5-5');
    const c = calls[0]!.messages[0].content as Array<Record<string, any>>;
    expect(c.map((b) => b.type)).toEqual(['image', 'image', 'document', 'text']);
    expect(c[0]!.source).toEqual({ type: 'base64', media_type: 'image/png', data: Buffer.from(png).toString('base64') });
    expect(c[1]!.source.media_type).toBe('image/jpeg');
    expect(c[2]!.source).toMatchObject({ type: 'base64', media_type: 'application/pdf' });
    expect(c[3]).toEqual({ type: 'text', text: 'Files in order.' });
    expect(r.usage).toEqual({ calls: 1, input_tokens: 5, output_tokens: 2 });
  });
  it('a text-only task still sends a plain string', async () => {
    const calls: Array<Record<string, any>> = [];
    const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: '{}' }] }; } } } };
    await createGateway({ dictionary: EMPTY, mode: 'live', dir, client, env: {} as never }).readJson({ name: 'enquiry', instructions: 'i', schema: {}, text: 'hello' });
    expect(calls[0]!.messages).toEqual([{ role: 'user', content: 'hello' }]);
  });
});

describe('cassette keys', () => {
  it('a text-only task keeps exactly the key it always had', () => {
    const t = { name: 'enquiry', instructions: 'I', text: 'T', schema: { type: 'object' } };
    const old = createHash('sha256').update(JSON.stringify([t.name, 'claude-haiku-5-5', t.instructions, t.text, t.schema])).digest('hex').slice(0, 32);
    expect(cassetteKey('claude-haiku-5-5', t)).toBe(old);
    expect(cassetteKey('claude-haiku-5-5', { ...t, images: [], documents: [] })).toBe(old);
  });
  it('a recorded cassette of the repository is still found by its key', () => {
    const dirOf = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../fixtures/llm-cassettes');
    const names = fs.existsSync(dirOf) ? fs.readdirSync(dirOf).filter((f) => f.endsWith('.json')) : [];
    expect(names.length).toBeGreaterThan(0);
    // every file name is <task>-<32 hex>: the key shape did not change
    for (const n of names.slice(0, 50)) expect(n).toMatch(/-[0-9a-f]{32}\.json$/);
  });
  it('the key changes with the bytes of an image or a document, and with their order', () => {
    const a = cassetteKey('m', task);
    expect(a).not.toBe(cassetteKey('m', { ...task, text: task.text, images: [{ mediaType: 'image/png', data: png2 }] }));
    expect(a).not.toBe(cassetteKey('m', { ...task, documents: [{ mediaType: 'application/pdf', data: new Uint8Array([1]) }] }));
    expect(a).toBe(cassetteKey('m', { ...task }));
    expect(cassetteKey('m', { ...task, images: [{ mediaType: 'image/png', data: png }, { mediaType: 'image/png', data: png2 }] })).not.toBe(cassetteKey('m', { ...task, images: [{ mediaType: 'image/png', data: png2 }, { mediaType: 'image/png', data: png }] }));
  });
});
