import { t as getT } from '@/lib/api';
import { ImportWizard } from '@/components/features/clients/ImportWizard';

export default async function ImportPage() {
  const d = await getT();
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => k.startsWith('cl_'))) as Record<string, string>;
  return <><div className="page-head"><h1>{d.cl_imp_title}</h1><p>{d.cl_imp_intro}</p></div><ImportWizard t={labels} /></>;
}
