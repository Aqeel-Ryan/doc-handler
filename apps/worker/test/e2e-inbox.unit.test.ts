import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Db } from '@spot/db';
import { VisionQuoteZ } from '@spot/vision';
import { e2eInboxEnabled, startE2eInbox } from '../src/e2e-inbox.ts';
import { fakeVisionEnabled, fakeVisionReader } from '../src/fake-vision.ts';

// The browser tests' inbox (a fake mail source) and fake image reader exist only on the test stack: in production they are never switched on, whatever else is set.
const TEST_ENV = { E2E_FAKE_MAIL: '1', E2E_FAKE_VISION: '1', E2E_INBOX_PORT: '4117', NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const PROD = { ...TEST_ENV, NODE_ENV: 'production' } as NodeJS.ProcessEnv;
const noDb = {} as Db;

describe('the e2e inbox and the fake image reader', () => {
  it('are absent in production even when every E2E switch is set', () => {
    expect(e2eInboxEnabled(PROD)).toBe(false);
    expect(startE2eInbox(noDb, { reader: null }, PROD)).toBeNull();
    expect(fakeVisionEnabled(PROD)).toBe(false);
  });
  it('are off unless their own switches are set', () => {
    expect(e2eInboxEnabled({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(false);
    expect(e2eInboxEnabled({ ...TEST_ENV, E2E_INBOX_PORT: '' } as NodeJS.ProcessEnv)).toBe(false);
    expect(startE2eInbox(noDb, { reader: null }, { NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBeNull();
    expect(fakeVisionEnabled({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe(false);
    expect(e2eInboxEnabled(TEST_ENV)).toBe(true);
    expect(fakeVisionEnabled(TEST_ENV)).toBe(true);
  });
  it('the worker starts the inbox and the fake reader only through those guards', () => {
    const main = fs.readFileSync(path.join(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toMatch(/startE2eInbox\(db, readWith\)/);
    expect(main).toMatch(/fakeVisionEnabled\(\) \? \{ imageReader: fakeVisionReader\(\) \}/);
  });
  it('the fake reader answers a partner\'s scanned rate with a reading the real schema accepts, and nothing else', async () => {
    const r = fakeVisionReader();
    const out = await r.readJson({ name: 'vision-read', instructions: '', text: '', schema: { properties: { price_evidence: {} } } });
    expect(VisionQuoteZ.safeParse(out).success).toBe(true);
    expect(await r.readJson({ name: 'vision-read', instructions: '', text: '', schema: { properties: { customer_name: {} } } })).toBeNull();
    expect(await r.readJson({ name: 'partner-quote', instructions: '', text: '', schema: { properties: { price_evidence: {} } } })).toBeNull();
  });
});
