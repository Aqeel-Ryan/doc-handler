import { notFound } from 'next/navigation';
import { api } from '@/lib/api';
import { safeFrom } from '@/lib/words';
import { Compose, type ComposeData } from '@/components/features/send/Compose';
import { Card, Icon } from '@/components/ui';
import { BackLink } from '@/components/layout/BackLink';
import { T } from '@/components/T';

/** Edit and send one message. Nothing goes out until Send is pressed in the confirmation dialog. */
export default async function NewMessage({ searchParams }: { searchParams: Promise<{ finding?: string; from?: string }> }) {
  const { finding, from } = await searchParams;
  if (!finding) notFound();
  let c: ComposeData;
  try { c = await api<ComposeData>(`/findings/${encodeURIComponent(finding)}/compose`); } catch (e) {
    if ((e as { status?: number }).status === 404) notFound();
    throw e;
  }
  const back = safeFrom(from, `/shipments/${c.shipment_id}#draft-${c.finding_id}`);
  return (
    <>
      <BackLink href={back}>{c.reference}</BackLink>
      <div className="page-head"><h1><T>Message</T></h1></div>
      <p className="secondary">{c.reference} · {c.title}</p>
      <Card className="card-pad" style={{ maxInlineSize: 760 }}><Compose c={c} back={back} /></Card>
      <p className="footnote"><Icon name="lock" size={18} /><T>MARSA never sends a message by itself. You always press Send.</T></p>
    </>
  );
}
