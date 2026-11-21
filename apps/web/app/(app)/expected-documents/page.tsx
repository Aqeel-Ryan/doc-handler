import { api, t as getT } from '@/lib/api';
import { DeadlineRules } from '@/components/features/documents/DeadlineRules';

export default async function ExpectedDocumentsPage() {
  const [d, types, rules] = await Promise.all([getT(), api<Array<[string, string]>>('/doc-deadlines/types'), api<Array<{ id: string; name: string; doc_type: string; anchor_kind: string; hours_before: number; direction: string; chase: boolean; enabled: boolean; example: boolean; hits: number }>>('/doc-deadlines')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^ed_/.test(k))) as Record<string, string>;
  return (<><div className="page-head"><h1>{t.ed_title}</h1><p dir="auto">{t.ed_intro}</p></div><DeadlineRules rules={rules} types={types} t={t} /></>);
}
