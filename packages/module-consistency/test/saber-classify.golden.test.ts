import { describe, expect, it } from 'vitest';
import type { LayoutDoc } from '@marsa/kernel';
import { CassetteLlmProvider, ClaudeLlmProvider, fileSink, setUsageSink } from '@marsa/platform';
import { CASSETTE_DIR, llmModels } from '../src/factory.ts';
import { classifyDocument, classifyHeuristic } from '../src/extract/classify.ts';

/**
 * A SABER shipment certificate whose title does not say "SABER" is still recognised from its content (synthetic text, no real company). The model's answer is a recording
 * (MARSA_RECORD=1 EVAL_LLM_MODE=fill records what is missing: paid, synthetic data only).
 */
const live = (process.env.EVAL_LLM_MODE ?? 'cassette') !== 'cassette';
const lines = (rows: string[]): LayoutDoc => ({ source: 'text_layer', provider: 'test', pageCount: 1, needsOcr: false, pages: [{ page: 1, width: 600, height: 800, blocks: rows.map((text, i) => ({ id: `p1.b${i}`, page: 1, text, bbox: { x0: 0.07, y0: 0.05 + i * 0.03, x1: 0.93, y1: 0.07 + i * 0.03 }, dir: 'ltr' as const, line: i })) }] });

const SABER_BY_CONTENT = lines([
  'CERTIFICATE OF CONFORMITY',
  'Consignment certificate for goods exported to the Kingdom of Saudi Arabia',
  'Issued under the Saudi technical regulations conformity assessment programme',
  'Certificate No: SC-2026-004411     Date of issue: 12/11/2026',
  'Exporter: Example Ceramics Co Ltd, Foshan, China',
  'Importer: Example Trading W.L.L, Dammam, Saudi Arabia',
  'Commercial invoice no: INV-2026-771     Number of packages: 120     Gross weight: 14,400 KGS',
  'Description of goods: glazed ceramic floor tiles, HS 6907.21',
  'The shipment described above conforms to the applicable Saudi technical regulations. Valid for one shipment only.',
]);

const NOT_SABER = lines([
  'CERTIFICATE OF ORIGIN',
  'Country of origin: China     Exporter: Example Ceramics Co Ltd',
  'Goods: glazed ceramic floor tiles',
]);

describe('classifying a SABER shipment certificate', () => {
  const llm = () => new CassetteLlmProvider(live ? new ClaudeLlmProvider({ extractModel: llmModels().extract, classifyModel: llmModels().classify }) : null, CASSETTE_DIR, live ? 'fill' : 'cassette', llmModels());
  if (live) setUsageSink(fileSink);

  it('the title heuristic alone does not find it (the title does not say SABER)', () => {
    expect(classifyHeuristic(SABER_BY_CONTENT).docType).toBeNull();
  });

  it('a title that says SABER is found by the heuristic, as a fallback', () => {
    expect(classifyHeuristic(lines(['SABER SHIPMENT CERTIFICATE', 'Certificate No: 1'])).docType).toBe('saber_shipment_certificate');
    expect(classifyHeuristic(lines(['PCOC'])).docType).toBe('saber_product_certificate');
  });

  it('the model classifies it from its content as a SABER shipment certificate', async () => {
    const d = await classifyDocument({ llm: llm() }, SABER_BY_CONTENT, classifyHeuristic(SABER_BY_CONTENT), (fn) => fn());
    expect(d.docType).toBe('saber_shipment_certificate');
    expect(d.outcome).toBe('type');
  });

  it('a certificate of origin is still a certificate of origin', async () => {
    const d = await classifyDocument({ llm: llm() }, NOT_SABER, classifyHeuristic(NOT_SABER), (fn) => fn());
    expect(d.docType).toBe('certificate_of_origin');
  });
});
