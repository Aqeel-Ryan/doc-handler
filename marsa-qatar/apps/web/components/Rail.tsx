'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { fill, type Dict, type Lang } from '@/lib/i18n';

export interface RailShipment {
  id: string;
  reference: string;
  party: string | null;
  etd: string | null;
  documents: number;
  pending_documents: number;
  open_findings: number;
}

/** Shared left rail (marsa-demo.html): brand, open files, the shipment list, sync status. */
export function Rail({ d, lang, tenant, shipments, counts }: {
  d: Dict; lang: Lang; tenant: string; shipments: RailShipment[]; counts: { today: number; review: number };
}) {
  const path = usePathname();
  const router = useRouter();
  const nav = (href: string, label: string, count?: number) => (
    <Link href={href} className="rail-nav" aria-current={path.startsWith(href) && !path.startsWith('/shipments/') ? 'page' : undefined}>
      <span>{label}</span>
      {count ? <span className="count">{count}</span> : null}
    </Link>
  );
  return (
    <nav className="rail" aria-label="Main">
      <div className="brand"><b>MARSA</b><span>{tenant}</span></div>
      <div className="rail-navs">
        {nav('/today', d.today, counts.today)}
        {nav('/review', d.review, counts.review)}
        {nav('/shipments', d.shipments)}
        {nav('/settings', d.settings)}
      </div>
      <div className="rail-head">
        <span>{d.openFiles} <span className="mono">{shipments.length}</span></span>
        <Link href="/shipments?new=1" className="rail-new">{d.newShort}</Link>
      </div>
      <div className="jobs">
        {shipments.map((s) => {
          const active = path === `/shipments/${s.id}`;
          const dot = s.open_findings ? 'sig' : s.documents && !s.pending_documents ? 'ok' : '';
          return (
            <Link key={s.id} href={`/shipments/${s.id}`} className={`job ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
              <span className={`dot ${dot}`} />
              <div style={{ minWidth: 0 }}>
                <div className={`job-ref mono ${active ? '' : 'dim'}`}>{s.reference}</div>
                <div className="job-meta">{[s.party, jobStatus(s, d)].filter(Boolean).join(' · ')}</div>
              </div>
            </Link>
          );
        })}
      </div>
      <div className="rail-foot">
        <span>{d.manualUpload}</span>
        <button
          onClick={() => {
            document.cookie = `lang=${lang === 'ar' ? 'en' : 'ar'}; path=/; max-age=31536000; samesite=lax`;
            router.refresh();
          }}
        >
          {d.language}
        </button>
      </div>
    </nav>
  );
}

function jobStatus(s: RailShipment, d: Dict): string {
  if (s.etd) {
    const etd = new Date(s.etd);
    return etd.getTime() < Date.now() ? d.sailed : `ETD ${etd.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  }
  if (!s.documents) return d.noDocs;
  if (s.pending_documents) return fill(d.pending, { n: s.pending_documents });
  return fill(d.docsCount, { n: s.documents });
}
