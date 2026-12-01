'use client';
import { useMemo, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr, TD } from '@/components/T';

export interface CompanyDept { id: string; name: string; functions: string[]; people: number; invites: number }
export interface FunctionInfo { function: string; label: string; short: string; owns: string; next: string[] }
export interface LayoutTemplate { key: string; label: string; blurb: string; departments: Array<{ name: string; functions: string[] }> }
export interface DepartmentsData { confirmed: boolean; departments: CompanyDept[]; functions: FunctionInfo[]; templates: LayoutTemplate[] }

interface Row { uid: string; id: string | null; name: string; functions: string[]; people: number; invites: number }
let counter = 0;
const uid = () => `r${++counter}`;
const fromSaved = (d: CompanyDept): Row => ({ uid: uid(), id: d.id, name: d.name, functions: d.functions, people: d.people, invites: d.invites });

/** A template laid over the current departments: a department with the same name keeps its id (and its people). */
export function layoutFromTemplate(t: LayoutTemplate, current: CompanyDept[]): Row[] {
  return t.departments.map((d) => {
    const same = current.find((c) => c.name.trim().toLowerCase() === d.name.trim().toLowerCase());
    return { uid: uid(), id: same?.id ?? null, name: d.name, functions: d.functions, people: same?.people ?? 0, invites: same?.invites ?? 0 };
  });
}

/**
 * The Owner's picture of the company: departments as cards, each with the functions it covers. A function can be in only one
 * department, so ticking it in one card takes it out of another. Anything left uncovered is shown, because jobs would get stuck.
 */
export function DepartmentEditor({ data, startFrom, confirm, saveLabel, onSaved }: {
  data: DepartmentsData; startFrom?: LayoutTemplate | null; confirm: boolean; saveLabel: string; onSaved: (saved: CompanyDept[]) => void;
}) {
  const tr = useTr();
  const [rows, setRows] = useState<Row[]>(() => (startFrom ? layoutFromTemplate(startFrom, data.departments) : data.departments.map(fromSaved)));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const covered = useMemo(() => new Set(rows.flatMap((r) => r.functions)), [rows]);
  const loose = data.functions.filter((f) => !covered.has(f.function));
  const set = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.uid === id ? { ...r, ...patch } : r)));
  const toggle = (id: string, fn: string, on: boolean) =>
    setRows((rs) => rs.map((r) => (r.uid === id ? { ...r, functions: on ? [...r.functions, fn] : r.functions.filter((f) => f !== fn) } : { ...r, functions: on ? r.functions.filter((f) => f !== fn) : r.functions })));
  const dropped = data.departments.filter((d) => !rows.some((r) => r.id === d.id));
  const blocked = dropped.filter((d) => d.people || d.invites);

  async function save() {
    setErr(null);
    setBusy(true);
    const r = await apiFetch('/company/departments', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm, departments: rows.map((x) => ({ id: x.id, name: x.name, functions: x.functions })) }),
    });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    onSaved(((await r.json()) as { departments: CompanyDept[] }).departments.map((d) => ({ ...d, people: rows.find((x) => x.id === d.id)?.people ?? 0, invites: rows.find((x) => x.id === d.id)?.invites ?? 0 })));
  }

  return (
    <div className="form-stack">
      <div className="dept-grid">
        {rows.map((r, i) => (
          <fieldset key={r.uid} className="dept-card">
            <legend className="visually-hidden"><T>Department</T> {i + 1}</legend>
            <label className="field"><span><T>Department name</T></span>
              <input className="input" value={r.name} maxLength={80} onChange={(e) => set(r.uid, { name: e.target.value })} />
            </label>
            <div className="field-label"><T>Does this work</T></div>
            {data.functions.map((f) => (
              <label key={f.function} className="check-row">
                <input type="checkbox" checked={r.functions.includes(f.function)} onChange={(e) => toggle(r.uid, f.function, e.target.checked)} />
                <span><b><TD>{f.short}</TD></b><span className="small muted"> · <TD>{f.owns}</TD></span></span>
              </label>
            ))}
            <div className="dept-foot">
              <span className="small muted">{r.people ? `${r.people} ${r.people === 1 ? 'person' : 'people'}` : tr('No one yet')}{r.invites ? tr(' · {invites} invited', { invites: r.invites }) : ''}</span>
              <button className="button" type="button" disabled={rows.length === 1 || r.people > 0 || r.invites > 0} title={r.people || r.invites ? tr('Move the people out first') : undefined}
                onClick={() => setRows((rs) => rs.filter((x) => x.uid !== r.uid))}><T>Remove</T></button>
            </div>
          </fieldset>
        ))}
      </div>
      <div><button className="button" type="button" onClick={() => setRows((rs) => [...rs, { uid: uid(), id: null, name: '', functions: [], people: 0, invites: 0 }])}><T>Add a department</T></button></div>
      {loose.length > 0 && (
        <p className="notice" role="status" style={{ margin: 0 }}>
          <T>Not in any department yet:</T> <b>{loose.map((f) => <span key={f.short}><TD>{f.short}</TD> </span>)}</b><T>. Every function needs a department, or jobs would get stuck there.</T>
        </p>
      )}
      {blocked.length > 0 && <p className="notice" role="status" style={{ margin: 0 }}>{blocked.map((d) => `“${d.name}”`).join(', ')} <T>still ha</T>{blocked.length === 1 ? 's' : tr('ve')} <T>people or invites. Move them first.</T></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" type="button" disabled={busy || loose.length > 0 || blocked.length > 0 || rows.some((r) => r.name.trim().length < 2 || !r.functions.length)} onClick={save}>{busy ? tr('Saving…') : saveLabel}</button></div>
    </div>
  );
}
