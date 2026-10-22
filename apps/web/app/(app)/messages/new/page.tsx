import { notFound } from 'next/navigation';
import { api } from '@/lib/api';
import { Compose, type ComposeData } from '@/components/features/send/Compose';
import { Card, Icon } from '@/components/ui';

/** Read and send one message. Nothing goes out until you press Send now. */
export default async function NewMessage({ searchParams }: { searchParams: Promise<{ finding?: string }> }) {
  const { finding } = await searchParams;
  if (!finding) notFound();
  let c: ComposeData;
  try { c = await api<ComposeData>(`/findings/${encodeURIComponent(finding)}/compose`); } catch (e) {
    if ((e as { status?: number }).status === 404) notFound();
    throw e;
  }
  return (
    <>
      <div className="page-head"><h1>Read and send</h1></div>
      <p className="secondary">{c.reference} · {c.title}</p>
      <Card className="card-pad" style={{ maxInlineSize: 760 }}><Compose c={c} /></Card>
      <p className="footnote"><Icon name="lock" size={18} />MARSA never sends a message by itself. You always press Send.</p>
    </>
  );
}
