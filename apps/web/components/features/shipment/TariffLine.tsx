import type { Dict } from '@/lib/i18n';
import type { TariffLookupResult } from '@/lib/types';
import { T } from '@/components/T';

/** One tariff lookup result, shown exactly as the database returns it (no duty calculation, no comparison). */
export function TariffLine({ r, d }: { r: TariffLookupResult; d: Dict }) {
  if (r.status === 'not_found') return <div className="tariff-nf">{r.message}</div>;
  const v = (x: string | number | null) => (x === null ? d.none : x);
  const flag = (on: boolean, cls: string) => <span className={on ? `pill ${cls}` : undefined}>{on ? d.yes : d.no}</span>;
  return (
    <div className="ref-fields">
      <Row l={d.tariffDescription}>
        {v(r.description_en)}
        {r.description_ar && <div dir="rtl" lang="ar">{r.description_ar}</div>}
      </Row>
      <Row l={d.tariffHierarchy}>
        {v(r.hierarchy_en)}
        {r.hierarchy_ar && <div dir="rtl" lang="ar">{r.hierarchy_ar}</div>}
      </Row>
      <Row l={d.tariffDutyPrinted} mono>{v(r.duty_printed)}</Row>
      <Row l={d.tariffDutyPercent} mono>{v(r.duty_percent)}{r.rate_note && <div className="small muted" data-testid="tariff-rate-note"><T>source unknown – re-import from official tariff</T></div>}</Row>
      <Row l={d.tariffProhibited}>{flag(r.is_prohibited, 'danger')}</Row>
      <Row l={d.tariffSpecial}>{flag(r.is_special_goods, 'review')}</Row>
      <Row l={d.tariffUnitAmount} mono>{v(r.unit_amount)}</Row>
      <Row l={d.tariffPage} mono>{r.page}</Row>
      {r.edition && <Row l={d.tariffEdition}>{r.edition === 'GCC – source unknown, imported before versioning' ? <T>GCC – source unknown, imported before versioning</T> : r.edition}</Row>}
    </div>
  );
}

function Row({ l, mono = false, children }: { l: string; mono?: boolean; children: React.ReactNode }) {
  return (
    <div className="f">
      <span className="f-l">{l}</span>
      <span className={`f-v ${mono ? 'mono' : ''}`}>{children}</span>
      <span className="f-c" />
    </div>
  );
}
