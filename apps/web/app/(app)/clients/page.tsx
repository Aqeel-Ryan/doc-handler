import Link from 'next/link';
import { api, t as getT } from '@/lib/api';
import { Card, EmptyState } from '@/components/ui';

interface ClientRow { id: string; name: string; cr_no: string | null; tax_no: string | null }

export default async function ClientsPage() {
  const [d, rows] = await Promise.all([getT(), api<ClientRow[]>('/clients')]);
  return (
    <>
      <div className="page-head"><h1>{d.cl_title}</h1><p>{d.cl_intro}</p></div>
      <div className="actions" style={{ marginBlockEnd: 16 }}>
        <Link className="button primary" data-testid="import-link" href="/clients/import">{d.cl_import}</Link>
        <Link className="button" data-testid="dups-link" href="/clients/duplicates">{d.cl_dups}</Link>
      </div>
      {rows.length === 0 ? <EmptyState title={d.cl_none} /> : (
        <Card><table><tbody>{rows.map((c) => <tr key={c.id} data-testid="client-row"><td dir="auto">{c.name}</td><td>{c.cr_no ? `${d.cl_cr}: ${c.cr_no}` : ''}</td><td>{c.tax_no ? `${d.cl_tax}: ${c.tax_no}` : ''}</td></tr>)}</tbody></table></Card>
      )}
    </>
  );
}
