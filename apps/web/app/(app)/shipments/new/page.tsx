import Link from 'next/link';
import { ShipmentCreate } from '@/components/features/shipment/ShipmentCreate';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

export default function NewShipmentPage() {
  return (
    <>
      <div className="page-head"><h1><T>New shipment</T></h1></div>
      <Card className="card-pad" style={{ maxInlineSize: 720 }}>
        <div className="form-stack" style={{ maxInlineSize: 'none' }}>
          <p className="secondary" style={{ margin: 0 }}><T>Only the reference is required. Documents are added on the next screen, and the other values can also be read from them.</T></p>
          <ShipmentCreate />
          <p className="small muted" style={{ margin: 0 }}><T>First time?</T> <Link href="/guided"><T>Take the guided first shipment</T></Link> <T>instead.</T></p>
        </div>
      </Card>
    </>
  );
}
