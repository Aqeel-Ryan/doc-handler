import { notFound } from 'next/navigation';
import { api, me as getMe, t } from '@/lib/api';
import type { ShipmentFile } from '@/lib/types';
import { ProvenanceProvider } from '@/components/features/findings/Provenance';
import { Workbench } from '@/components/features/shipment/Workbench';
import { FindingPanel } from '@/components/features/findings/FindingPanel';

export default async function ReviewDocument({ params, searchParams }: { params: Promise<{ documentId: string }>; searchParams: Promise<{ field?: string }> }) {
  const { documentId } = await params;
  const { field } = await searchParams;
  const d = await t();
  const me = await getMe();
  const can = (p: string) => !!me?.permissions.includes(p);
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

  const problems = findings.length > 0 && (
    <ProvenanceProvider>
      <section className="panel">
        <h2>{d.documentFindings} · {findings.length}</h2>
        <div className="body">{findings.map((f) => <FindingPanel key={f.id} f={f} d={d} canResolve={can('finding.resolve')} canComment={can('finding.resolve') || can('message.draft')} />)}</div>
      </section>
    </ProvenanceProvider>
  );

  return <Workbench key={JSON.stringify(data.fields.map((f) => f.id))} data={data} d={d} focusField={field} aside={problems} />;
}
