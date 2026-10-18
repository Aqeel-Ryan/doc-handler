import { notFound } from 'next/navigation';
import { api, t } from '@/lib/api';
import type { ShipmentFile } from '@/lib/types';
import { ProvenanceProvider } from '@/components/Provenance';
import { Workbench } from '@/components/Workbench';
import { FindingPanel } from '@/components/shipment/FindingPanel';

export default async function ReviewDocument({ params, searchParams }: { params: Promise<{ documentId: string }>; searchParams: Promise<{ field?: string }> }) {
  const { documentId } = await params;
  const { field } = await searchParams;
  const d = await t();
  let data;
  try {
    data = await api<Parameters<typeof Workbench>[0]['data']>(`/documents/${documentId}/review`);
  } catch (e) {
    if ((e as { status?: number }).status === 404) notFound();
    throw e;
  }
  // Findings this document is part of: the one it disagrees on, or as evidence for another.
  const shipmentId = (data.document as unknown as { shipment_id: string }).shipment_id;
  const file = await api<ShipmentFile>(`/shipments/${shipmentId}`);
  const findings = file.findings.filter((f) =>
    f.subject_document_id === documentId || (f.evidence ?? []).some((e) => e.documentId === documentId));

  return (
    <>
      {findings.length > 0 && (
        <ProvenanceProvider>
          <section className="panel" style={{ marginBlockEnd: 16 }}>
            <h2>{d.documentFindings} · {findings.length}</h2>
            <div className="body">{findings.map((f) => <FindingPanel key={f.id} f={f} d={d} />)}</div>
          </section>
        </ProvenanceProvider>
      )}
      <Workbench key={JSON.stringify(data.fields.map((f) => f.id))} data={data} d={d} focusField={field} />
    </>
  );
}
