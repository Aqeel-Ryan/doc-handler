import Link from 'next/link';
import { api, me as getMe, t as getT } from '@/lib/api';
import { ClientLanguage } from '@/components/features/clients/ClientLanguage';
import { NoticePreference } from '@/components/features/clients/NoticePreference';
import { ClientTimezone } from '@/components/features/clients/ClientTimezone';
import { Card, EmptyState } from '@/components/ui';

interface ClientRow { id: string; name: string; cr_no: string | null; tax_no: string | null; notice_channel: 'email' | 'whatsapp' | 'both'; notice_whatsapp: string | null; language: 'en' | 'ar' | 'both'; timezone: string | null }

export default async function ClientsPage() {
  const [d, rows, me] = await Promise.all([getT(), api<ClientRow[]>('/clients'), getMe()]);
  const canManage = !!me?.permissions.includes('client.manage');
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => k.startsWith('cl_'))) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{d.cl_title}</h1><p>{d.cl_intro}</p></div>
      <p className="small muted">{d.cl_notice_hint}</p>
      <div className="actions" style={{ marginBlockEnd: 16 }}>
        <Link className="button primary" data-testid="import-link" href="/clients/import">{d.cl_import}</Link>
        <Link className="button" data-testid="dups-link" href="/clients/duplicates">{d.cl_dups}</Link>
      </div>
      {rows.length === 0 ? <EmptyState title={d.cl_none} /> : (
        <Card><table><tbody>{rows.map((c) => <tr key={c.id} data-testid="client-row"><td dir="auto">{c.name}</td><td>{c.cr_no ? `${d.cl_cr}: ${c.cr_no}` : ''}</td><td>{c.tax_no ? `${d.cl_tax}: ${c.tax_no}` : ''}</td>{canManage && <td><NoticePreference id={c.id} channel={c.notice_channel} whatsapp={c.notice_whatsapp} t={labels} /></td>}{canManage && <td><ClientLanguage id={c.id} language={c.language} /></td>}{canManage && <td><ClientTimezone id={c.id} timezone={c.timezone} /></td>}</tr>)}</tbody></table></Card>
      )}
    </>
  );
}
