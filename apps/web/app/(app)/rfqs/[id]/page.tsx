import Link from 'next/link';
import { api } from '@/lib/api';
import { Card, PageHead, Latin } from '@/components/ui';
import { T } from '@/components/T';

/** One RFQ. The API answers 404 for one that does not exist or that this person may not see; api() turns that into the plain not-found page. The full page arrives in Round 2. */
export default async function RfqPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rfq = await api<{ id: string; reference?: string }>(`/rfqs/${encodeURIComponent(id)}`);
  return (
    <div className="page">
      <PageHead title={<Latin>{rfq.reference ?? rfq.id}</Latin>} />
      <Card className="card-pad"><p style={{ margin: 0 }}><T>The full RFQ page arrives in the next build round.</T></p></Card>
      <p><Link href="/rfqs" className="task-link"><T>Back to RFQs</T></Link></p>
    </div>
  );
}
