import { api, me as getMe, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';
import { RateWizard } from '@/components/features/rates/RateWizard';

interface Sheet { id: string; name: string; label: string; kind: string; status: string; partner: string; ends: string | null; rate_rows: number; surcharge_rows: number; lanes: number }

export default async function RatesPage() {
  const [d, me, sheets, partners] = await Promise.all([getT(), getMe(), api<Sheet[]>('/rates/sheets'), api<Array<{ id: string; name: string }>>('/partners').catch(() => [])]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^(rt|pt)_/.test(k))) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{t.rt_title}</h1><p dir="auto">{t.rt_intro}</p></div>
      <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
        <h2 className="card-title">{t.rt_sheets}</h2>
        {sheets.length === 0 ? <p data-testid="no-sheets">{t.rt_none}</p> : (
          <table><tbody>{sheets.map((s) => <tr key={s.id} data-testid="rate-sheet" data-status={s.status}><td dir="auto">{s.partner}</td><td dir="auto">{s.name}</td><td>{s.label}</td><td>{s.kind === 'spot' ? t.rt_spot : t.rt_contract}</td><td>{s.rate_rows} {t.rt_rows} · {s.surcharge_rows} {t.rt_surch} · {s.lanes} {t.rt_lanes}</td><td>{s.ends ? `${t.rt_ends} ${s.ends}` : ''}</td><td>{s.status === 'active' ? t.rt_active : t.rt_superseded}</td></tr>)}</tbody></table>
        )}
      </Card>
      {me?.permissions.includes('rates.import') && <RateWizard t={t} partners={partners} sheets={sheets} />}
    </>
  );
}
