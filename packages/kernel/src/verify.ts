import type { DocType } from './doc-types.ts';

export type VerifierStatus = 'verified' | 'failed' | 'cannot_verify';
export type VerifierSource = 'offline_algorithm' | 'reference_table' | 'external_api';

export interface VerificationOutcome {
  status: VerifierStatus;
  detail?: string;
  source: VerifierSource;
  checkedAt: Date;
  evidence?: unknown;
}

export interface ShipmentContext {
  tenantId: string;
  shipmentId: string;
  jurisdiction: string; // destination country for imports, origin for exports
  direction?: 'import' | 'export' | 'transit' | null;
  mode?: 'LCL' | 'FCL' | null;
  now: Date;
}

/** SPEC §5.3. Every verifier must be able to say it does not know. */
export interface Verifier {
  id: string;
  /** Field type this verifier applies to (matched against the field catalogue type). */
  field: string;
  verify(value: string, ctx: ShipmentContext): Promise<VerificationOutcome>;
}

/** Cross-field verifiers (date sanity, weight plausibility, arithmetic) work on one document's fields. */
export interface DocumentFieldView {
  docType: DocType;
  /** Current values by concrete path; value is the normalised value. */
  get(path: string): { id: string; raw: string | null; norm: unknown; confidence: number } | undefined;
  list(prefix: string): Array<{ path: string; id: string; raw: string | null; norm: unknown; confidence: number }>;
}

export interface DocumentVerifierResult {
  /** The field the outcome is recorded against. */
  fieldId: string;
  outcome: VerificationOutcome;
}

export interface DocumentVerifier {
  id: string;
  verify(doc: DocumentFieldView, ctx: ShipmentContext): Promise<DocumentVerifierResult[]>;
}
