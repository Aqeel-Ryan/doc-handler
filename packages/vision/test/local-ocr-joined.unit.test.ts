// The product's local reading since round 5.1 (decision 70): Tesseract's four passes and PP-OCRv5 (ONNX) read every image. It sends nothing outside (run in a child process where fetch, http,
// https, net, tls and dns throw, main thread and worker threads); the model files are the ones the README names; it is the installed step; the replay rules hold; it fails closed; and on every
// one of the 32 fixture images through the real step no image is refused and no protected word's pixels are painted (as cut-around.unit.test.ts checks for Tesseract alone).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { canvasModule } from '@spot/filetext';
import { localImageStep, type AvoidBox, type JsonTaskImage, type LocalImageStep } from '@spot/kernel';
import { ALL_RULES } from '../../llm/src/index.ts';   // test only: @spot/vision does not depend on @spot/llm
import { shieldWithImages } from '../../llm/src/local-read.ts';
import { blackOutBoxes, closeLocalReaders, JOINED_REPLAY_VERSION, LOCAL_OCR_ENGINE, LOCAL_STEP, localOcrWords, PPOCR_DIR, PPOCR_MODELS, ppocrWords, prepareImages, taskImages } from '../src/index.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const load = (rel: string): Promise<Record<string, unknown>> => import(path.join(ROOT, rel) as string) as Promise<Record<string, unknown>>;
afterAll(async () => { await closeLocalReaders(); });

describe('the local reading: Tesseract and PP-OCRv5 on our own server', () => {
  it('reads an image with every network call blocked, in the main thread and the worker thread, and attempts none; both readers read it', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'no-net-'));
    const log = path.join(tmp, 'attempts.log'), loaded = path.join(tmp, 'loaded.log');
    try {
      const out = execFileSync(process.execPath, ['--import', 'tsx', '--import', './packages/vision/test/no-network/block-network.mjs', 'packages/vision/test/no-network/joined-child.ts'], {
        cwd: ROOT, env: { ...process.env, NO_NET_LOG: log, NO_NET_LOADED: loaded, SPOT_OCR_REPLAY_DIR: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 90_000,
      });
      const r = JSON.parse(out.trim().split('\n').at(-1)!) as { tesseract: string[]; ppocr: string[]; before: number; after: number; control: string };
      expect(r.tesseract).toEqual(expect.arrayContaining(['Shanghai', '1,450']));
      expect(r.ppocr).toEqual(expect.arrayContaining(['Shanghai', '1,450']));
      expect(r.before).toBe(0);
      expect(r.control).toBe('blocked');
      expect(r.after).toBe(1);
      expect(fs.readFileSync(loaded, 'utf8').split('\n')).toEqual(expect.arrayContaining(['main', 'worker']));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }, 90_000);

  it('the model files are the ones the README names (source and sha256), read from the package folder', () => {
    const readme = fs.readFileSync(path.join(PPOCR_DIR, 'README.md'), 'utf8');
    for (const m of [PPOCR_MODELS.det, ...PPOCR_MODELS.recs]) for (const f of ['inference.onnx', 'inference.yml']) {
      const row = readme.split('\n').find((l) => l.startsWith(`| \`${m}/${f}\``))!;
      expect(row, `${m}/${f}`).toMatch(/https:\/\/huggingface\.co\/PaddlePaddle\/|same/);
      expect(row).toContain(createHash('sha256').update(fs.readFileSync(path.join(PPOCR_DIR, m, f))).digest('hex'));
    }
    expect(path.relative(path.join(ROOT, 'packages/vision'), PPOCR_DIR)).toBe('ppocr');
  });

  it('is the installed step; the replay version names both engines; the replay folder must be under fixtures/ and is refused in production', async () => {
    expect(localImageStep()).toBe(LOCAL_STEP);
    expect(LOCAL_STEP.engine).toBe(LOCAL_OCR_ENGINE);
    expect(JOINED_REPLAY_VERSION).toMatch(/tesseract\.js-core 6\.1\.2.*PP-OCRv5_mobile_det_onnx.*onnxruntime-node 1\.31\.1/);
    const was = process.env.SPOT_OCR_REPLAY_DIR, env = process.env.NODE_ENV;
    const img = { mediaType: 'image/png' as const, data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
    try {
      process.env.SPOT_OCR_REPLAY_DIR = os.tmpdir();
      await expect(localOcrWords(img)).rejects.toThrow(/under fixtures/);
      process.env.SPOT_OCR_REPLAY_DIR = path.join(ROOT, 'fixtures/ocr-replay');
      process.env.NODE_ENV = 'production';
      await expect(localOcrWords(img)).rejects.toThrow(/never in production/);
    } finally {
      if (was === undefined) delete process.env.SPOT_OCR_REPLAY_DIR; else process.env.SPOT_OCR_REPLAY_DIR = was;
      process.env.NODE_ENV = env;
    }
  });

  it('fails closed: an image the reader cannot read throws, and the gateway then sends nothing', async () => {
    const bad = { mediaType: 'image/png' as const, data: new Uint8Array([1, 2, 3, 4]) };
    await expect(ppocrWords(bad)).rejects.toThrow();
    // the step throws, so no blacked-out image is made; the gateway turns this into the refusal local_read_failed (packages/llm/src/gateway.ts) and sends nothing
    const r = await shieldWithImages('x', [bad], (await load('fixtures/shield/dictionary.ts')).FIXTURE_DICTIONARY as never, ALL_RULES, LOCAL_STEP).catch((e: unknown) => e);
    expect(typeof r === 'string' || r instanceof Error).toBe(true);
  });

  it('every one of the 32 fixture images through the product step: no image is refused, and no protected word\'s pixels are painted', async () => {
    const was = process.env.SPOT_OCR_REPLAY_DIR;
    process.env.SPOT_OCR_REPLAY_DIR = path.join(ROOT, 'fixtures/ocr-replay');
    try {
      const sets: Array<[string, Array<{ id: string; files: string[]; mimeTypes: string[] }>, unknown]> = [
        ['image-cases', (await load('fixtures/image-cases/index.ts')).IMAGE_CASES as never, (await load('fixtures/shield/dictionary.ts')).FIXTURE_DICTIONARY],
        ['image-cases-planted', (await load('fixtures/image-cases-planted/index.ts')).PLANTED_CASES as never, (await load('fixtures/image-cases-planted/dictionary.ts')).PLANTED_DICTIONARY],
      ];
      const { loadImage, createCanvas } = canvasModule();
      const px = async (img: JsonTaskImage) => { const i = await loadImage(Buffer.from(img.data)); const c = createCanvas(i.width, i.height); const x = c.getContext('2d'); x.drawImage(i, 0, 0); return { d: x.getImageData(0, 0, i.width, i.height).data as Uint8ClampedArray, w: i.width as number, h: i.height as number }; };
      let images = 0, checked = 0;
      for (const [dir, cases, dict] of sets) for (const c of cases) {
        const files = c.files.map((f, i) => ({ filename: path.basename(f), mime: c.mimeTypes[i] ?? '', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures', dir, f))) }));
        const imgs = taskImages((await prepareImages(files)).files);
        const seen: Array<{ img: JsonTaskImage; avoid: readonly AvoidBox[] }> = [];
        const step: LocalImageStep = { ...LOCAL_STEP, blackOut: async (i, boxes, avoid = []) => { seen.push({ img: i, avoid }); return blackOutBoxes(i, boxes, avoid); } };
        const r = await shieldWithImages('x', imgs, dict as never, ALL_RULES, step);
        expect(typeof r, c.id).not.toBe('string');
        if (typeof r === 'string') continue;
        for (const [k, img] of imgs.entries()) {
          images++;
          const call = seen.find((s) => s.img === img);
          if (!call) continue;
          const a = await px(img), b = await px(r.images[k]!);
          const limit = img.mediaType === 'image/png' ? 0 : 60;
          for (const p of call.avoid.filter((x) => x.protect)) {
            checked++;
            let m = 0;
            for (let y = Math.max(0, Math.floor(p.y0)); y < Math.min(a.h, Math.ceil(p.y1)); y++) for (let x = Math.max(0, Math.floor(p.x0)); x < Math.min(a.w, Math.ceil(p.x1)); x++) { const i = (y * a.w + x) * 4; m = Math.max(m, Math.abs(a.d[i]! - b.d[i]!), Math.abs(a.d[i + 1]! - b.d[i + 1]!), Math.abs(a.d[i + 2]! - b.d[i + 2]!)); }
            expect(m, `${c.id} protected word at ${Math.round(p.x0)},${Math.round(p.y0)}`).toBeLessThanOrEqual(limit);
          }
        }
      }
      expect(images).toBeGreaterThanOrEqual(34);
      expect(checked).toBeGreaterThan(100);
    } finally { if (was === undefined) delete process.env.SPOT_OCR_REPLAY_DIR; else process.env.SPOT_OCR_REPLAY_DIR = was; }
  }, 900_000);
});
