import Link from 'next/link';
import { me as getMe } from '@/lib/api';
import { ShowTourBox } from '@/components/features/guided/TourBoxControl';
import { Card, Icon } from '@/components/ui';
import { T } from '@/components/T';

export default async function HelpPage() {
  const me = await getMe();
  return (
    <>
      <div className="page-head"><h1><T>Help</T></h1></div>
      <div className="stack" style={{ maxInlineSize: 760 }}>
        <Card className="card-pad">
          <h2 className="card-title"><T>How MARSA works</T></h2>
          <ol className="secondary">
            <li><b><T>Add the shipment.</T></b> <T>Give it your reference.</T></li>
            <li><b><T>Add the documents.</T></b> <T>PDFs and phone photos both work. You can add more later.</T></li>
            <li><b><T>MARSA checks them.</T></b> <T>It reads every document and compares the values: quantities, weights, names, numbers.</T></li>
            <li><b><T>Review and send.</T></b> <T>When documents don&apos;t agree, MARSA writes a draft message. You edit it, then send or copy it. MARSA never sends anything by itself.</T></li>
          </ol>
          <div className="actions">
            <Link className="button" href="/guided"><T>Take the 2-minute tour</T></Link>
            {me?.permissions.includes('shipment.create') && <ShowTourBox hidden={!!me.user?.tour_hidden_at} />}
          </div>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title"><T>What the words mean</T></h2>
          <dl className="confirm-grid" style={{ gridTemplateColumns: '200px 1fr', marginBlockStart: 12 }}>
            <dt><T>Action required</T></dt><dd><T>A problem due soon, or a document with values to confirm.</T></dd>
            <dt><T>Pending</T></dt><dd><T>A message was copied or sent and the problem is not fixed yet.</T></dd>
            <dt><T>Completed</T></dt><dd><T>Shipments updated today that have no open problems.</T></dd>
            <dt><T>Documents don&apos;t agree</T></dt><dd><T>Two documents show different values for the same thing.</T></dd>
            <dt><T>Message ready to send</T></dt><dd><T>A draft MARSA wrote. Nothing goes out until you press Send.</T></dd>
          </dl>
        </Card>
        <Card className="card-pad">
          <p className="secondary" style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="lock" size={18} /><T>Only people in your company can see your files. MARSA never sends a message by itself.</T></p>
        </Card>
      </div>
    </>
  );
}
