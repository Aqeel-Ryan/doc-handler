'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { BulkInvite } from '@/components/features/setup/BulkInvite';
import { DepartmentEditor, type CompanyDept, type DepartmentsData, type LayoutTemplate } from '@/components/features/setup/DepartmentEditor';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

const STEPS = ['How you are organised', 'Your departments', 'Your people'];

/** The first-run wizard for a new company's Owner: pick a starting layout, adjust it, invite people. All of it can be changed later in Settings. */
export function SetupWizard({ data, company }: { data: DepartmentsData; company: string }) {
  const tr = useTr();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [template, setTemplate] = useState<LayoutTemplate | null>(data.templates.find((t) => t.key === 'classic') ?? null);
  const [saved, setSaved] = useState<CompanyDept[] | null>(null);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const finish = () => { router.replace('/jobs'); router.refresh(); };

  return (
    <>
      <div className="page-head"><h1><T>Set up</T> {company}</h1></div>
      <ol className="setup-steps" aria-label={tr('Setup steps')}>
        {STEPS.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} className={i === step ? 'on' : i < step ? 'past' : ''}>{i + 1}. {s}</li>)}
      </ol>
      <div className="stack">
        {step === 0 && (
          <Card className="card-pad">
            <h2 className="card-title"><T>How does your company divide the work?</T></h2>
            <p className="secondary"><T>A shipment passes through six kinds of work: Sales, Documentation, Operations, Customs, Transport and Accounts. In a small firm one team does several of them; in a larger one each has its own team. Pick the closest start; you can change anything on the next step.</T></p>
            <div className="template-grid" role="radiogroup" aria-label={tr('Starting layout')}>
              {data.templates.map((t) => (
                <button key={t.key} type="button" role="radio" aria-checked={template?.key === t.key} className={`template-card ${template?.key === t.key ? 'on' : ''}`} onClick={() => setTemplate(t)}>
                  <b>{t.label}</b>
                  <span className="small muted">{t.blurb}</span>
                  <ul className="small">{t.departments.map((d) => <li key={d.name}>{d.name}</li>)}</ul>
                </button>
              ))}
            </div>
            <div className="actions" style={{ marginBlockStart: 16 }}>
              <button className="button primary" type="button" disabled={!template} onClick={() => setStep(1)}><T>Continue</T></button>
            </div>
          </Card>
        )}
        {step === 1 && template && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Name your departments and say what each one does</T></h2>
            <p className="secondary"><T>Each kind of work belongs to exactly one department. Everyone in a department sees and works the jobs of the work it covers.</T></p>
            <DepartmentEditor data={data} startFrom={template} confirm saveLabel="Save and continue" onSaved={(s) => { setSaved(s); setStep(2); }} />
            <div style={{ marginBlockStart: 12 }}><button className="button" type="button" onClick={() => setStep(0)}><T>Back</T></button></div>
          </Card>
        )}
        {step === 2 && saved && (
          <Card className="card-pad">
            <h2 className="card-title"><T>Invite your people</T></h2>
            <p className="secondary"><T>Add everyone now or later from the Team page. Each person gets a link to set their own password and lands in their department.</T></p>
            <BulkInvite departments={saved} onDone={() => setDone(true)} />
            {err && <p className="form-error" role="alert">{err}</p>}
            <div className="actions" style={{ marginBlockStart: 16 }}>
              <button className="button primary" type="button" onClick={finish}>{done ? tr('Finish') : tr('Skip for now')}</button>
              <button className="button" type="button" onClick={() => { setErr(null); setStep(1); }}><T>Back</T></button>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
