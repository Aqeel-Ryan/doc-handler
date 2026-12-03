import { api } from '@/lib/api';
import { T } from '@/components/T';

interface F { key: string; label: string; labelAr: string; value: string; source: string | null }
interface Pack { system: { name: string }; reviewNote: string; reference: string; generatedAt: string; header: F[]; lines: Array<{ no: number; fields: F[] }>; totals: F[]; missing: string[] }

/** A printable summary of the filing pack, English and Arabic side by side, for the declarant's file (use the browser's Print > Save as PDF). */
export default async function PrintPack({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = await api<Pack>(`/jobs/${id}/declaration/filing-pack`);
  const rows = (fs: F[]) => fs.filter((f) => f.value).map((f) => <tr key={f.key}><td>{f.label}</td><td dir="auto" className="mono">{f.value}</td><td dir="rtl" lang="ar">{f.labelAr}</td></tr>);
  return (
    <main style={{ maxInlineSize: 900, marginInline: 'auto', padding: 24 }} data-testid="print-pack">
      <h1>{p.system.name} · {p.reference}</h1>
      <p className="small">{p.reviewNote}</p>
      <p className="small muted"><T>Prepared by MARSA. MARSA has filed nothing.</T> {new Date(p.generatedAt).toLocaleString()}</p>
      <table><tbody>{rows(p.header)}</tbody></table>
      {p.lines.map((l) => <section key={l.no}><h2>{l.no}</h2><table><tbody>{rows(l.fields)}</tbody></table></section>)}
      <table><tbody>{rows(p.totals)}</tbody></table>
      {p.missing.length > 0 && <p><b><T>Still missing:</T></b> {p.missing.join('; ')}</p>}
    </main>
  );
}
