import Link from 'next/link';
import { me as getMe } from '@/lib/api';
import { ShowTourBox } from '@/components/features/guided/TourBoxControl';
import { Card, Icon } from '@/components/ui';

export default async function HelpPage() {
  const me = await getMe();
  return (
    <>
      <div className="page-head"><h1>Help</h1></div>
      <div className="stack" style={{ maxInlineSize: 760 }}>
        <Card className="card-pad">
          <h2 className="card-title">How MARSA works</h2>
          <ol className="secondary">
            <li><b>Add the shipment.</b> Give it your reference.</li>
            <li><b>Add the documents.</b> PDFs and phone photos both work. You can add more later.</li>
            <li><b>MARSA checks them.</b> It reads every document and compares the values: quantities, weights, names, numbers.</li>
            <li><b>Review and send.</b> When documents don&apos;t agree, MARSA writes a draft message. You edit it, then send or copy it. MARSA never sends anything by itself.</li>
          </ol>
          <div className="actions">
            <Link className="button" href="/guided">Take the 2-minute tour</Link>
            {me?.permissions.includes('shipment.create') && <ShowTourBox hidden={!!me.user?.tour_hidden_at} />}
          </div>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">What the words mean</h2>
          <dl className="confirm-grid" style={{ gridTemplateColumns: '200px 1fr', marginBlockStart: 12 }}>
            <dt>Needs you</dt><dd>A problem due soon, or a document with values to confirm.</dd>
            <dt>Waiting on others</dt><dd>A message was copied or sent and the problem is not fixed yet.</dd>
            <dt>Clear today</dt><dd>Shipments updated today that have no open problems.</dd>
            <dt>Documents don&apos;t agree</dt><dd>Two documents show different values for the same thing.</dd>
            <dt>Message ready to send</dt><dd>A draft MARSA wrote. Nothing goes out until you press Send.</dd>
          </dl>
        </Card>
        <Card className="card-pad">
          <p className="secondary" style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="lock" size={18} />Only people in your company can see your files. MARSA never sends a message by itself.</p>
        </Card>
      </div>
    </>
  );
}
