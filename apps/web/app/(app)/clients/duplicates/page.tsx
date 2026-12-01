import { api, t as getT } from '@/lib/api';
import { MergeScreen, type DupData } from '@/components/features/clients/MergeScreen';

export default async function DuplicatesPage() {
  const [d, data] = await Promise.all([getT(), api<DupData>('/clients/duplicates')]);
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => k.startsWith('cl_'))) as Record<string, string>;
  return <><div className="page-head"><h1>{d.cl_d_title}</h1><p>{d.cl_d_intro}</p></div><MergeScreen data={data} t={labels} /></>;
}
