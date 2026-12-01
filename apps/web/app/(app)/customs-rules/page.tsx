import { api, me as getMe, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';
import { ConfirmRules } from '@/components/features/sanctions/ConfirmRules';
import { Uploader } from '@/components/features/sanctions/Uploader';

export default async function CustomsRulesPage() {
  const [d, me, sets] = await Promise.all([getT(), getMe(), api<Array<{ id: string; name: string; version: string; rows: number; active: boolean; uploaded_by: string; kind: string; unverified: number; source_note: string | null }>>('/customs/rules')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^(sx|cr)_/.test(k))) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{t.cr_title}</h1><p dir="auto">{t.cr_intro}</p></div>
      <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
        {sets.length === 0 ? <p data-testid="no-rule-sets">{t.cr_none}</p> : <div className="table-wrap"><table><tbody>{sets.map((s) => <tr key={s.id} data-testid="rule-set" data-active={s.active}><td dir="auto">{s.name}</td><td>{s.version}</td><td>{s.rows} {t.cr_rows}</td><td>{s.active ? t.sx_active : t.sx_superseded}</td><td>{s.unverified > 0 ? <ConfirmRules id={s.id} n={s.unverified} t={t} canConfirm={!!me?.permissions.includes('customs.rules')} /> : null}</td></tr>)}</tbody></table></div>}
      </Card>
      {me?.permissions.includes('customs.rules') && <Uploader kind="rules" t={t} />}
    </>
  );
}
