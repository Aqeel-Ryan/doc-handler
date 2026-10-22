'use client';
import { useProvenance } from '@/components/features/findings/Provenance';

export function SummaryValue({ fieldId, raw, mono = true }: { fieldId: string; raw: string; mono?: boolean }) {
  const open = useProvenance();
  return (
    <button className={mono ? 'mono' : undefined} style={{ font: mono ? undefined : 'inherit',  background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 3 }} onClick={() => open(fieldId)}>
      {raw}
    </button>
  );
}
