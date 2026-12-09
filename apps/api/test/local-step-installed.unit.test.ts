// Round 4.1 (decision 70; W3 review): the api and the worker install the local reading step at start-up, before any image can reach the gateway (without it every image is refused, fail closed),
// and every path that sends an image to the model (a customer's request image, a partner's image price, the worker's intake) goes through @spot/vision, whose import installs it too.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { localImageStep } from '@spot/kernel';
import { LOCAL_STEP } from '@spot/vision';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('the local reading step at start-up', () => {
  it('importing @spot/vision installs the local reading step (Tesseract and PP-OCRv5 together, round 5.1)', () => {
    expect(localImageStep()).toBe(LOCAL_STEP);
  });
  it('the api and the worker call ensureLocalImageStep() in main.ts, before the model reader is made', () => {
    for (const f of ['apps/api/src/main.ts', 'apps/worker/src/main.ts']) {
      const src = read(f);
      expect(src, f).toMatch(/import \{ ensureLocalImageStep \} from '@spot\/vision';/);
      const call = src.indexOf('ensureLocalImageStep();'), reader = src.indexOf('jsonReaderFromEnv(db)');
      expect(call, f).toBeGreaterThan(0);
      expect(call, f).toBeLessThan(reader);
    }
  });
  it('every file of the apps that builds an image reader imports it from @spot/vision', () => {
    for (const f of ['apps/api/src/modules/rfqs/rfqs.controller.ts', 'apps/api/src/modules/inbox/inbox.controller.ts', 'apps/api/src/modules/inbox/link-partner.ts', 'apps/api/src/modules/sourcing/sourcing.controller.ts', 'apps/worker/src/intake.ts']) {
      expect(read(f), f).toMatch(/from '@spot\/vision'/);
    }
  });
});
