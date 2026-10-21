import Link from 'next/link';
import { Card, Icon } from '@/components/ui';

export default function HelpPage() {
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
            <li><b>Read and send.</b> When documents don&apos;t agree, MARSA writes a message for your OK. It never sends anything by itself.</li>
          </ol>
          <Link className="button" href="/guided">Take the 2-minute tour</Link>
        </Card>
        <Card className="card-pad">
          <h2 className="card-title">What the words mean</h2>
          <dl className="confirm-grid" style={{ gridTemplateColumns: '200px 1fr', marginBlockStart: 12 }}>
            <dt>Needs you</dt><dd>A problem due soon, or a document a person has to check.</dd>
            <dt>Waiting on others</dt><dd>You approved or sent a message and the problem is not fixed yet.</dd>
            <dt>Documents don&apos;t agree</dt><dd>Two documents show different values for the same thing.</dd>
            <dt>Message ready for your OK</dt><dd>A message MARSA wrote. Nothing goes out until you press Send.</dd>
          </dl>
        </Card>
        <Card className="card-pad">
          <p className="secondary" style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="lock" size={18} />Only people in your company can see your files. MARSA never sends a message by itself.</p>
        </Card>
      </div>
    </>
  );
}
