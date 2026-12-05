import type { JsonReader, JsonTask } from '@spot/kernel';
import { BLANK_MODEL_QUOTE } from '@spot/sourcing/quote';
import { VISION_READ_TASK } from '@spot/vision';

/**
 * The FAKE image reader for the browser tests: with E2E_FAKE_VISION=1 (and NODE_ENV not production) the worker reads a PARTNER'S scanned rate (a reply whose only content is an image) with this
 * canned transcription instead of a model call, so no model is ever called and every check after the call (grounding, "read from an image", cannot be chosen until confirmed) still runs on it.
 * It answers the partner-quote reading only; any other task gets nothing. Registered only by this switch (apps/worker/src/main.ts); nothing else sets it (e2e/run.ts does).
 */
export const fakeVisionEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_VISION === '1' && env.NODE_ENV !== 'production';

const PRICE = 'Ocean freight Shanghai - Hamad 40HC USD 1,150 per container';
export const FAKE_SCAN_READING = {
  ...BLANK_MODEL_QUOTE,
  outcome: 'quote', currency: 'USD', unit_amount: 1150, unit: 'per_container', unit_said: '40HC', price_evidence: PRICE,
  transit_days: 24, transit_evidence: 'Transit time 24 days', valid_until: '2099-12-31', valid_evidence: 'Valid until 31 December 2099',
  coverage_from: 'port', coverage_to: 'port', coverage_text: 'Port to port', confidence: 'likely',
  legible: true, legibility_note: '',
} as const;

export function fakeVisionReader(): JsonReader {
  return {
    id: 'fake-vision', failures: 0,
    async readJson(task: JsonTask) {
      const props = (task.schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
      if (task.name !== VISION_READ_TASK || !('price_evidence' in props)) return null;   // only a partner's rate read from an image
      return { ...FAKE_SCAN_READING };
    },
  };
}
