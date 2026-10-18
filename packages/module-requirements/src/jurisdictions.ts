import type { Requirement, RequirementContext } from '@marsa/kernel';

type Req = Omit<Requirement, 'source'>;

interface Jurisdiction {
  requirements(ctx: RequirementContext): Req[];
}

const BL: Req = {
  key: 'bill_of_lading', label: 'Bill of lading', satisfiedBy: ['final_bill_of_lading'],
  basis: 'Transport document of title required for release and for the customs declaration.',
};

export const jurisdictions: Record<string, Jurisdiction> = {
  QA: {
    requirements(ctx) {
      if (ctx.direction !== 'import') return [];
      // Free zones (Ras Bufontas, Umm Alhoul) use a different declaration type and document set.
      // Not modelled yet: return nothing rather than the mainland set (no guessing).
      if (ctx.isFreeZone) return [];
      const reqs: Req[] = [
        { key: 'commercial_invoice', label: 'Commercial invoice', satisfiedBy: ['commercial_invoice'],
          basis: 'Al Nadeeb import declaration: commercial invoice (attestation may be required by origin).' },
        { key: 'packing_list', label: 'Packing list', satisfiedBy: ['packing_list'],
          basis: 'Al Nadeeb import declaration: packing list.' },
        { key: 'certificate_of_origin', label: 'Certificate of origin', satisfiedBy: ['certificate_of_origin'],
          basis: 'Al Nadeeb import declaration: certificate of origin (attestation may be required by origin).' },
        BL,
      ];
      return reqs;
    },
  },
};
