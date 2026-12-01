import Link from 'next/link';
import { lang } from '@/lib/api';
import { Card } from '@/components/ui';
import { tt } from '@/lib/tools/text';

export default async function ToolsHome() {
  const t = tt((await lang()) as 'en' | 'ar');
  const tools = [['/tools/incoterms', t.t_inc, t.t_inc_d], ['/tools/demurrage', t.t_dnd, t.t_dnd_d], ['/tools/roi', t.t_roi, t.t_roi_d], ['/tools/consignment-note', t.t_cn, t.t_cn_d]] as const;
  return (
    <>
      <div className="page-head"><h1>{t.title}</h1><p dir="auto">{t.intro}</p></div>
      <div className="grid-2" style={{ gap: 12 }}>
        {tools.map(([href, name, desc]) => <Card className="card-pad" key={href}><h2 className="card-title"><Link href={href} data-testid="tool-link">{name}</Link></h2><p className="small" dir="auto">{desc}</p><Link className="button" href={href}>{t.open}</Link></Card>)}
      </div>
    </>
  );
}
