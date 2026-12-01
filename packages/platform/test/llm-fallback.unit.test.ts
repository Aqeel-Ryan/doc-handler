import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CassetteLlmProvider } from '../src/llm/cassette.ts';

/** LLM_MODE=fallback: a recording answers when there is one; otherwise the model is called; nothing is ever written. */
describe('fallback mode', () => {
  const models = { extract: 'm-extract', classify: 'm-classify' };
  const layout = (text: string) => ({ pages: [{ page: 1, width: 100, height: 100, blocks: [{ id: 'p1.b1', text, bbox: [0, 0, 1, 1], line: 1 }] }] }) as never;
  const inner = () => { const calls: string[] = []; return { calls, id: 'fake', classify: async () => { calls.push('classify'); return { status: 'ok', docType: 'invoice' }; } } as never; };

  it('replays a recorded answer without calling the model, calls it for an unrecorded one, and writes nothing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fallback-'));
    const allowed = ['invoice', 'packing_list'];
    // record one document with `record`, then ask in fallback mode
    const live = inner();
    const rec = new CassetteLlmProvider(live as never, dir, 'record', models);
    await rec.classify(layout('INVOICE 1'), allowed);
    expect(fs.readdirSync(dir)).toHaveLength(1);
    const again = inner();
    const fb = new CassetteLlmProvider(again as never, dir, 'fallback', models);
    await fb.classify(layout('INVOICE 1'), allowed);           // recorded: no call
    expect((again as unknown as { calls: string[] }).calls).toEqual([]);
    await fb.classify(layout('A NEW DOCUMENT'), allowed);      // not recorded: the model is asked
    expect((again as unknown as { calls: string[] }).calls).toEqual(['classify']);
    expect(fs.readdirSync(dir)).toHaveLength(1);               // and nothing new was written
    fs.rmSync(dir, { recursive: true });
  });
});
