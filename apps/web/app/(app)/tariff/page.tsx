import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { TariffEditor, type TariffLineData } from '@/components/features/jobs/TariffEditor';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** Our own charges at the destination port. A FOB/FCA quote that leaves them out is completed from here, and the customer quotation's cost follows the result. */
export default async function TariffPage() {
  const me = await getMe();
  if (!me?.permissions.includes('partner.manage') || !me.departments.includes('sales')) notFound();
  const lines = await api<TariffLineData[]>('/destination-tariff');
  return (
    <>
      <div className="page-head"><h1><T>Destination tariff</T></h1></div>
      <div className="stack">
        <Card className="card-pad">
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>Your own charges for receiving cargo at the destination port (terminal handling, delivery order, handling…). Freight partners at the origin seldom quote these, so a quote under FOB or FCA looks cheaper than it is. With a line here the quote is compared complete, and the customer quotation’s cost follows the compared price. Without one, the quote is shown as incomplete and the quotation keeps the freight total and says what is missing.</T></p>
          <TariffEditor lines={lines} />
        </Card>
      </div>
    </>
  );
}
