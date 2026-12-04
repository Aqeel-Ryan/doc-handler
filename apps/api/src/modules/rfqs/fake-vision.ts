import type { JsonReader, JsonTask } from '@spot/kernel';
import { IMAGE_FIELDS } from '@spot/intake';

/**
 * The FAKE image reader for the browser tests: with E2E_FAKE_VISION=1 (and NODE_ENV not production) the "Read an image" call gets a canned reading instead of a model call, so no model is ever called
 * and the same grounding checks still run on it. Registered only by this switch; nothing else sets it (e2e/run.ts does).
 */
export const fakeVisionEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_VISION === '1' && env.NODE_ENV !== 'production';

const LINE = '2 x 40HC tiles from Shanghai to Jebel Ali, FOB, ready 2027-01-15';
const CANNED: Record<string, string | number | boolean> = {
  legible: true, legibility_note: '', is_enquiry: true,
  mode: 'FCL', mode_evidence: LINE, mode_file: 1,
  origin: 'Shanghai', origin_evidence: LINE, origin_file: 1,
  destination: 'Jebel Ali', destination_evidence: LINE, destination_file: 1,
  container_type: '40HC', container_type_evidence: LINE, container_type_file: 1,
  container_count: 2, container_count_evidence: LINE, container_count_file: 1,
  goods: 'tiles', goods_evidence: LINE, goods_file: 1,
  incoterm: 'FOB', incoterm_evidence: LINE, incoterm_file: 1,
  ready_date: '2027-01-15', ready_date_evidence: LINE, ready_date_file: 1,
  customer_name: 'Gulf Tiles Trading', customer_name_evidence: 'Gulf Tiles Trading LLC, Dubai', customer_name_file: 1,
};
export function fakeVisionReader(): JsonReader {
  return {
    id: 'fake-vision', failures: 0,
    async readJson(task: JsonTask) {
      if (task.name !== 'vision-read') return null;
      const out: Record<string, unknown> = {};
      for (const f of IMAGE_FIELDS) {
        out[f] = CANNED[f] ?? (f === 'mode' ? 'none' : f === 'dangerous_goods' || f === 'reefer' ? false : ['container_count', 'trucks', 'pallets', 'weight_kg', 'volume_cbm'].includes(f) ? 0 : '');
        out[`${f}_evidence`] = CANNED[`${f}_evidence`] ?? '';
        out[`${f}_file`] = CANNED[`${f}_file`] ?? 0;
      }
      return { ...out, legible: true, legibility_note: '', is_enquiry: true };
    },
  };
}
