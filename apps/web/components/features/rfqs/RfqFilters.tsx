'use client';
import { useRouter } from 'next/navigation';
import { Segmented } from '@/components/ui';
import { useTr } from '@/components/T';

export type Scope = 'mine' | 'unassigned' | 'passed';
export type Tab = 'todo' | 'all';

/** The two segmented controls on the RFQs home: whose (Mine / Unassigned / Passed on by me; there is no "all RFQs") and what (To do / All). The address holds the choice, so a reload or a shared link keeps it. */
export function RfqFilters({ scope, tab, counts }: { scope: Scope; tab: Tab; counts: { mine: number; unassigned: number; seen: number; todo: number; passed?: number } }) {
  const tr = useTr();
  const router = useRouter();
  const go = (s: Scope, t: Tab) => router.push(`/rfqs?scope=${s}&tab=${t}`);
  return (
    <div className="controls-row">
      <Segmented<Scope> label={tr('Whose RFQs')} value={scope} testId="scope" onChange={(s) => go(s, tab)} options={[
        { value: 'mine', label: tr('Mine'), count: counts.mine },
        { value: 'unassigned', label: tr('Unassigned'), count: counts.unassigned },
        { value: 'passed', label: tr('Passed on by me'), count: counts.passed },
      ]} />
      <Segmented<Tab> label={tr('Which RFQs')} value={tab} testId="tab" onChange={(t) => go(scope, t)} options={[
        { value: 'todo', label: tr('To do'), count: counts.todo },
        { value: 'all', label: tr('All') },
      ]} />
    </div>
  );
}
