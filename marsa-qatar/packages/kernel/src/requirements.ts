import type { DocType } from './doc-types.ts';

/** Shared requirement vocabulary between module-requirements and module-consistency. */
export interface RequirementContext {
  tenantId: string;
  direction: 'import' | 'export' | 'transit' | null;
  mode: 'LCL' | 'FCL' | null;
  originCountry: string | null;
  destinationCountry: string | null;
  isFreeZone: boolean;
}

export interface Requirement {
  key: string; // e.g. "commercial_invoice", "bill_of_lading"
  label: string;
  satisfiedBy: DocType[]; // any one of these satisfies it
  basis: string; // why it is required, shown in the UI
  source: 'module-requirements' | 'lane_checklist';
}
