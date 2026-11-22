'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DepartmentEditor, type DepartmentsData, type LayoutTemplate } from '@/components/features/setup/DepartmentEditor';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** Settings > Departments: edit the layout any time, or start again from a template. People keep their department unless it is removed. */
export function DepartmentSettings({ data }: { data: DepartmentsData }) {
  const router = useRouter();
  const [from, setFrom] = useState<LayoutTemplate | null>(null);
  const [key, setKey] = useState(0);
  const [saved, setSaved] = useState(false);
  return (
    <div className="stack">
      <Card className="card-pad">
        <h2 className="card-title"><T>How your company is organised</T></h2>
        <p className="secondary"><T>Every shipment passes through Sales, Documentation, Operations, Customs, Transport and Accounts. Decide which of these your departments cover. People keep their department; they see and work the jobs of whatever it covers, from the moment you save.</T></p>
        <div className="actions">
          <span className="small muted"><T>Start again from:</T></span>
          {data.templates.map((t) => <button key={t.key} type="button" className="button" onClick={() => { setFrom(t); setKey((k) => k + 1); setSaved(false); }}>{t.label}</button>)}
        </div>
        {from && <p className="small muted" style={{ marginBlockEnd: 0 }}><T>Showing “</T>{from.label}<T>”. Nothing changes until you save. Departments with the same name keep their people.</T></p>}
      </Card>
      <Card className="card-pad">
        <DepartmentEditor key={key} data={data} startFrom={from} confirm={false} saveLabel="Save departments" onSaved={() => { setSaved(true); router.refresh(); }} />
        {saved && <p className="notice ok" role="status" style={{ marginBlockStart: 12, marginBlockEnd: 0 }}><T>Saved. The new layout applies now.</T></p>}
      </Card>
    </div>
  );
}
