import { notFound } from 'next/navigation';
import { api, me as getMe, getTr } from '@/lib/api';
import type { PartnerData } from '@/lib/types';
import { PartnerRow, PartnerUpload, SalesSettingsForm } from '@/components/features/jobs/Partners';
import { Card, EmptyState } from '@/components/ui';
import { T } from '@/components/T';

/** The company's freight partners abroad and the routes they serve. Sales uses it to decide who to ask for a rate. */
export default async function PartnersPage() {
  const tr = await getTr();
  const me = await getMe();
  if (!me?.permissions.includes('partner.manage') || !(me.departments.includes('sales'))) notFound();
  const [partners, settings] = await Promise.all([
    api<PartnerData[]>('/partners'),
    api<{ default_margin_pct: number; rfq_wait_hours: number; quote_currency: string; quote_valid_days: number }>('/sales/settings'),
  ]);
  return (
    <>
      <div className="page-head"><h1><T>Freight partners</T></h1></div>
      <div className="stack">
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Upload your partners</T></h2>
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>When an enquiry comes in, MARSA asks every partner that serves the route for a rate. Upload again whenever your partners change; nothing is duplicated.</T></p>
          <PartnerUpload />
        </Card>
        <Card>
          <div className="card-pad" style={{ paddingBlockEnd: 0 }}><h2 className="card-title">{partners.length} <T>partner</T>{partners.length === 1 ? '' : 's'}</h2></div>
          {partners.length === 0
            ? <EmptyState title={tr('No partners yet.')} icon="ship"><T>Upload a CSV above to add them.</T></EmptyState>
            : <div className="table-wrap"><table>
              <thead><tr><th><T>Partner</T></th><th><T>Routes</T></th><th><T>Status</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
              <tbody>{partners.map((p) => <PartnerRow key={p.id} p={p} />)}</tbody>
            </table></div>}
        </Card>
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>How quotes are made</T></h2>
          <SalesSettingsForm s={settings} />
        </Card>
      </div>
    </>
  );
}
