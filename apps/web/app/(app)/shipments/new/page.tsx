import Link from 'next/link';
import { t } from '@/lib/api';
import { NewShipment } from '@/components/features/shipment/NewShipment';
import { Card } from '@/components/ui';

export default async function NewShipmentPage() {
  const d = await t();
  return (
    <>
      <div className="page-head"><h1>New shipment</h1></div>
      <Card className="card-pad" style={{ maxInlineSize: 560 }}>
        <div className="form-stack">
          <p className="secondary" style={{ margin: 0 }}>Give the shipment your own reference. You add the documents on the next screen.</p>
          <NewShipment d={d} autoFocus />
          <p className="small muted" style={{ margin: 0 }}>First time? <Link href="/guided">Take the guided first shipment</Link> instead.</p>
        </div>
      </Card>
    </>
  );
}
