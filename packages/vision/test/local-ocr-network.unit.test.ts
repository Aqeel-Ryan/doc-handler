// The local OCR sends nothing outside (decision 70, round 4.1): it runs in a child process where every way to the network (fetch, http, https, net, tls, dns) throws and is logged, in the main
// thread AND in the OCR's worker thread (the preload is inherited; the test checks it was loaded there). The OCR still reads the image; a control fetch afterwards shows the block works.
// Also: the language files are the ones the README names, byte for byte.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OCR_OPTIONS, OCR_REPLAY_VERSION, ocrWords, TESSDATA_DIR } from '../src/index.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');

describe('the local OCR runs on our own server', () => {
  it('reads an image with every network call blocked, in the main thread and the worker thread, and attempts none', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'no-net-'));
    const log = path.join(tmp, 'attempts.log'), loaded = path.join(tmp, 'loaded.log');
    try {
      const out = execFileSync(process.execPath, ['--import', 'tsx', '--import', './packages/vision/test/no-network/block-network.mjs', 'packages/vision/test/no-network/ocr-child.ts'], {
        cwd: ROOT, env: { ...process.env, NO_NET_LOG: log, NO_NET_LOADED: loaded }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000,
      });
      const r = JSON.parse(out.trim().split('\n').at(-1)!) as { words: string[]; before: number; after: number; control: string };
      expect(r.words).toEqual(expect.arrayContaining(['Shanghai', 'Jebel', 'Ali', '1,450']));
      expect(r.before).toBe(0);                     // the OCR made no network attempt at all
      expect(r.control).toBe('blocked');            // and the block was real
      expect(r.after).toBe(1);
      expect(fs.readFileSync(loaded, 'utf8').split('\n')).toEqual(expect.arrayContaining(['main', 'worker']));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }, 60_000);

  it('every path it is given is local: the language folder, the worker script and the core; no cache is written', () => {
    expect(OCR_OPTIONS.langPath).toBe(TESSDATA_DIR);
    for (const p of [OCR_OPTIONS.langPath, OCR_OPTIONS.workerPath, OCR_OPTIONS.corePath]) { expect(path.isAbsolute(p)).toBe(true); expect(fs.existsSync(p)).toBe(true); expect(p).not.toMatch(/^https?:/); }
    expect(OCR_OPTIONS).toMatchObject({ cacheMethod: 'none', gzip: false, workerBlobURL: false });
  });

  it('the language files are the ones the README names (source and sha256)', () => {
    const readme = fs.readFileSync(path.join(TESSDATA_DIR, 'README.md'), 'utf8');
    for (const f of ['eng.traineddata', 'ara.traineddata']) {
      const row = readme.split('\n').find((l) => l.startsWith(`| \`${f}\``))!;
      expect(row).toMatch(/https:\/\/github\.com\/tesseract-ocr\/tessdata_(best|fast)/);
      expect(row).toContain(createHash('sha256').update(fs.readFileSync(path.join(TESSDATA_DIR, f))).digest('hex'));
    }
  });
  it('the OCR replay folder must be under fixtures/ and is refused in production; the replay version names the WebAssembly core\'s version', async () => {
    const was = process.env.SPOT_OCR_REPLAY_DIR, env = process.env.NODE_ENV;
    const img = { mediaType: 'image/png' as const, data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
    try {
      process.env.SPOT_OCR_REPLAY_DIR = os.tmpdir();
      await expect(ocrWords(img)).rejects.toThrow(/under fixtures/);
      process.env.SPOT_OCR_REPLAY_DIR = path.join(ROOT, 'fixtures/ocr-replay');
      process.env.NODE_ENV = 'production';
      await expect(ocrWords(img)).rejects.toThrow(/never in production/);
    } finally {
      if (was === undefined) delete process.env.SPOT_OCR_REPLAY_DIR; else process.env.SPOT_OCR_REPLAY_DIR = was;
      process.env.NODE_ENV = env;
    }
    expect(OCR_REPLAY_VERSION).toMatch(/tesseract\.js-core 6\.1\.2/);
  });
});

