import Link from 'next/link';
import { ShipmentCreate } from '@/components/features/shipment/ShipmentCreate';
import { Card } from '@/components/ui';

export default function NewShipmentPage() {
  return (
    <>
      <div className="page-head"><h1>New shipment</h1></div>
      <Card className="card-pad" style={{ maxInlineSize: 720 }}>
        <div className="form-stack" style={{ maxInlineSize: 'none' }}>
          <p className="secondary" style={{ margin: 0 }}>Only the reference is required. Documents are added on the next screen, and the other values can also be read from them.</p>
          <ShipmentCreate />
          <p className="small muted" style={{ margin: 0 }}>First time? <Link href="/guided">Take the guided first shipment</Link> instead.</p>
        </div>
      </Card>
    </>
  );
}
