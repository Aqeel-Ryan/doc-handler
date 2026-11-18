/**
 * CORR4: replies to chase emails, labelled with SPEC §5.5's closed set, replayed with no network.
 *
 * Normal runs (the unit project forces LLM_MODE=cassette): each reply replays its recorded model answer from
 * fixtures/llm-cassettes. Until the owner has recorded them, the hand-written stand-ins in
 * fixtures/mail/replies/standin-cassette.json (marked standin: true, not model output) are replayed instead. A reply with
 * neither fails the test; nothing here ever reaches a model in a normal run.
 *
 * Recording (the owner, once, gate G2; needs ANTHROPIC_API_KEY, optionally LLM_CLASSIFY_MODEL):
 *   MARSA_RECORD=1 LLM_MODE=fill pnpm vitest run --project unit packages/mail/test/reply-labels.unit.test.ts
 * "fill" calls the model only for replies with no cassette yet and writes their cassettes; existing ones never change.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GenerateRequest, LlmProvider, LlmResult } from '@marsa/kernel';
import { llmFromEnv, llmModels } from '@marsa/module-consistency';
import { labelReply, parseEml, REPLY_LABEL_PROMPT_VERSION, REPLY_LABELS, REPLY_TEXT_MAX, replyText, stripQuoted, type ReplyLabel } from '../src/index.ts';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/mail/replies');
const expected = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8')) as { replies: Array<{ file: string; reference: string; accept: ReplyLabel[] }> };
const standin = JSON.parse(fs.readFileSync(path.join(dir, 'standin-cassette.json'), 'utf8')) as { standin: true; promptVersion: string; labels: Record<string, ReplyLabel> };

const recording = process.env.LLM_MODE === 'fill' || process.env.LLM_MODE === 'record';
const isMissing = (e: unknown) => e instanceof Error && (e.constructor.name === 'CassetteMissing' || /no recorded LLM response/.test(e.message));

/** The recorded answer when there is one; else, outside a recording run, this reply's stand-in; else the test fails. */
function replayFor(file: string, used: { source: string }): LlmProvider {
  const real = llmFromEnv(); // cassette mode in normal runs: replay only
  return {
    id: 'reply-replay',
    async generate<T>(req: GenerateRequest<T>): Promise<LlmResult<T>> {
      try {
        const r = await real.generate!(req);
        used.source = recording ? 'model' : 'cassette';
        return r;
      } catch (e) {
        if (recording || !isMissing(e)) throw e;
        const label = standin.labels[file];
        if (!standin.standin || !label || standin.promptVersion !== req.promptVersion) {
          throw new Error(`no recorded answer and no stand-in for ${file} at ${req.promptVersion}: record it (see the header of this file)`);
        }
        used.source = 'standin';
        const meta = { provider: 'standin', model: 'standin', promptVersion: req.promptVersion, repairAttempted: false };
        const v = req.validate({ label });
        return v.success ? { status: 'ok', output: v.data, meta } : { status: 'schema_failed', error: v.error, meta };
      }
    },
    async structure() { throw new Error('not used'); },
    async classify() { throw new Error('not used'); },
  } as LlmProvider;
}

describe('reply labels, replayed (no network)', () => {
  it('the stand-ins are marked as such and cover every reply', () => {
    expect(standin.standin).toBe(true);
    expect(standin.promptVersion).toBe(REPLY_LABEL_PROMPT_VERSION);
    for (const r of expected.replies) expect(r.accept).toContain(standin.labels[r.file]);
  });

  for (const r of expected.replies) {
    it(`${r.file} (${r.reference}) is labelled ${r.accept.join(' or ')}`, async () => {
      const mail = await parseEml(new Uint8Array(fs.readFileSync(path.join(dir, r.file))));
      const used = { source: '' };
      const label = await labelReply(replayFor(r.file, used), llmModels().classify, mail);
      expect(REPLY_LABELS).toContain(label);
      expect(r.accept).toContain(label);
      expect(used.source).not.toBe('');
    });
  }

  it('a reply with no recording and no stand-in fails: it never falls through to a model', async () => {
    if (recording) return;
    const used = { source: '' };
    await expect(labelReply(replayFor('not-a-fixture.eml', used), llmModels().classify, { subject: 'Re: MRS-4499', bodyText: 'A reply nobody recorded.' }))
      .resolves.toBe('unclear'); // labelReply turns the failure into "unclear", never a guess
    expect(used.source).toBe('');
  });

  it('the mixed reply (promises to send, disputes the weight) is a dispute: the safer label wins', () => {
    expect(expected.replies.find((r) => r.file === 'mixed.eml')!.accept).toEqual(['dispute']);
  });
});

describe('what the model sees and what comes back', () => {
  it('the quoted history is cut, and the text is at most REPLY_TEXT_MAX characters plus the subject', async () => {
    const mail = await parseEml(new Uint8Array(fs.readFileSync(path.join(dir, 'will-send-later.eml'))));
    const t = replyText(mail);
    expect(t).toContain('We will send the corrected packing list tomorrow');
    expect(t).not.toContain('wrote:');
    expect(t).not.toContain('Please send a corrected document');
    expect(replyText({ subject: 's', bodyText: 'x'.repeat(10_000) }).length).toBeLessThanOrEqual(REPLY_TEXT_MAX + 20);
    expect(stripQuoted('Fine.\n-----Original Message-----\nFrom: a@b.test\nold text')).toBe('Fine.');
    expect(stripQuoted('Fine.\n> old\n> older')).toBe('Fine.');
  });

  const fake = (out: Partial<LlmResult<{ label: string }>> | Error): LlmProvider => ({
    id: 'fake',
    async generate<T>(req: GenerateRequest<T>): Promise<LlmResult<T>> {
      if (out instanceof Error) throw out;
      const meta = { provider: 'fake', model: req.model, promptVersion: req.promptVersion, repairAttempted: false };
      if (out.status !== 'ok') return { status: out.status ?? 'error', error: 'x', meta } as LlmResult<T>;
      const v = req.validate((out as { output: unknown }).output);
      return v.success ? { status: 'ok', output: v.data, meta } : { status: 'schema_failed', error: v.error, meta };
    },
  } as unknown as LlmProvider);
  const mail = { subject: 'Re: MRS-4458', bodyText: 'ok' };

  it('a refusal, an error, a label outside the set, or no provider is "unclear" (ambiguity escalates)', async () => {
    expect(await labelReply(fake({ status: 'refused' }), 'm', mail)).toBe('unclear');
    expect(await labelReply(fake({ status: 'error' }), 'm', mail)).toBe('unclear');
    expect(await labelReply(fake({ status: 'ok', output: { label: 'send_bl_now' } }), 'm', mail)).toBe('unclear');
    expect(await labelReply(fake(new Error('network down')), 'm', mail)).toBe('unclear');
    expect(await labelReply({ id: 'none' } as LlmProvider, 'm', mail)).toBe('unclear');
  });

  it('only the label comes back: nothing the reply says (an address in it) is returned', async () => {
    const injection = await parseEml(new Uint8Array(fs.readFileSync(path.join(dir, 'injection.eml'))));
    const label = await labelReply(fake({ status: 'ok', output: { label: 'sending_now' } }), 'm', injection);
    expect(typeof label).toBe('string');
    expect(JSON.stringify(label)).not.toContain('@');
  });
});
