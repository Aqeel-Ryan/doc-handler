'use client';
import { useEffect, useState } from 'react';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface Line { step: string; line: string; from: 'note' | 'tms' | 'none' }

/**
 * The steps of this job that the company does not license: never a step, never greyed out: one collapsed line, from what is really known (a note a person wrote, or the company's TMS),
 * where a person can say what happened ("cleared by our broker on 12 Nov"). Nothing shows when every step is in MARSA.
 */
export function OutsideSteps({ jobId, canWork }: { jobId: string; canWork: boolean }) {
  const tr = useTr();
  const [lines, setLines] = useState<Line[] | null>(null);
  const [step, setStep] = useState('');
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const load = () => apiFetch(`/jobs/${jobId}/outside`).then((r) => (r.ok ? r.json() : null)).then((j: { lines: Line[] } | null) => setLines(j?.lines ?? [])).catch(() => undefined);
  useEffect(() => { void load(); }, [jobId]);
  if (!lines || lines.length === 0) return null;
  const save = async () => {
    setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/outside`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step, note, outcome_on: day || null }) });
    if (!r.ok) return setErr(await errorText(r));
    setNote(''); setDay(''); setStep(''); await load();
  };
  return (
    <details className="disclosure" data-testid="outside-steps" style={{ margin: '0 0 12px' }}>
      <summary><T>Handled outside MARSA</T> ({lines.length})</summary>
      <ul style={{ margin: '8px 0', paddingInlineStart: 20 }}>{lines.map((l) => <li key={l.step} data-step={l.step} data-from={l.from} dir="auto">{l.line}</li>)}</ul>
      {canWork && (
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          <select className="input" value={step} onChange={(e) => setStep(e.target.value)} aria-label={tr('Step')} data-testid="outside-step">
            <option value="">{tr('Which step?')}</option>
            {lines.map((l) => <option key={l.step} value={l.step}>{l.step}</option>)}
          </select>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr('What happened')} aria-label={tr('What happened')} data-testid="outside-note" />
          <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label={tr('Date')} />
          <button className="button" disabled={!step || note.trim().length < 3} onClick={save} data-testid="outside-save"><T>Record</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </details>
  );
}
