import { notFound } from 'next/navigation';
import { api, me as getMe, t } from '@/lib/api';
import type { ReviewItemData, ShipmentFile } from '@/lib/types';
import { ProvenanceProvider } from '@/components/features/findings/Provenance';
import { Workbench } from '@/components/features/shipment/Workbench';
import { FindingPanel } from '@/components/features/findings/FindingPanel';
import { backLabel, safeFrom } from '@/lib/words';
import { parseWalk, scopeQuery } from '@/lib/walk';

export default async function ReviewDocument({ params, searchParams }: { params: Promise<{ documentId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { documentId } = await params;
  const sp = await searchParams;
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
  const shipmentId = (data.document as unknown as { shipment_id: string }).shipment_id;
  // Starting on one document (a direct link, the shipment page, Today) walks every document of its shipment
  // that still needs review, this one first. `from` is where the review started (the shipment page when the
  // link carries none): Back always returns there, and so does finishing.
  const parsed = parseWalk(sp, (s) => safeFrom(s, `/shipments/${shipmentId}`));
  const walk = !sp.scope || parsed.scope === 'doc'
    ? { ...parsed, scope: 'shipment' as const, sid: shipmentId }
    : parsed;
  const open = await api<ReviewItemData[]>(`/review-items${scopeQuery(walk, documentId)}`);
  const item = open.find((i) => i.document_id === documentId) ?? null;
  const here = walk.seen.filter((x) => x !== documentId);
  const others = open.filter((i) => i.document_id !== documentId && !here.includes(i.document_id));
  // Back leaves the review for where it started; earlier documents are reached from the progress bar.
  const back = { href: walk.from, label: backLabel(walk.from, { id: shipmentId, reference: data.document.shipment_reference }) };

  // Findings this document is part of: the one it disagrees on, or as evidence for another.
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

  return (
    <Workbench
      key={JSON.stringify([documentId, data.fields.map((f) => f.id), item?.tasks.map((t) => t.id)])}
      data={data} d={d} focusField={sp.field} aside={problems}
      review={{ walk: { ...walk, seen: here }, index: here.length + 1, total: here.length + 1 + others.length, back, item }}
    />
  );
}
