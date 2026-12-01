'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { DepartmentInfo, JobDetailData } from '@/lib/types';
import { T, useTr } from '@/components/T';
import { HandoverIntro, type IntroChoice } from './HandoverIntro';
import { HandoverOutside } from './HandoverOutside';

const DEPT_MODULE: Record<string, string> = { sales: 'sales', documentation: 'ops_docs', operations: 'ops_docs', customs: 'customs', transport: 'transport', accounts: 'accounts' };

/** Move between steps, and "I'm done: hand this to the next department". The server checks everything again. */
export function JobActions({ job, catalogue, modules }: { job: JobDetailData; catalogue: DepartmentInfo[]; modules?: string[] }) {
  const tr = useTr();
  const router = useRouter();
  const info = catalogue.find((c) => c.department === job.current_department)!;
  const at = info.stages.findIndex((s) => s.key === job.stage);
  const next = info.stages[at + 1];
  const prev = info.stages[at - 1];
  const [to, setTo] = useState(job.can_hand_to[0] ?? '');
  const [note, setNote] = useState('');
  // "Hand to a specific person": the active people of the department chosen above, with their role and open items. The default is the department's queue.
  const [people, setPeople] = useState<Array<{ id: string; name: string; role_label: string; open_items: number }>>([]);
  const [person, setPerson] = useState('');
  useEffect(() => {
    setPerson(''); setPeople([]);
    if (!to || !job.can_hand_to.includes(to)) return;
    let live = true;
    apiFetch(`/departments/${to}/people`).then((r) => (r.ok ? r.json() : [])).then((l) => { if (live) setPeople(l); }).catch(() => undefined);
    return () => { live = false; };
  }, [to]);
  const [intro, setIntro] = useState<IntroChoice | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // What is still open for the step being left: shown once, with a deliberate second press to move on anyway.
  const [open, setOpen] = useState<{ stage: string; label: string; gaps: string[] } | null>(null);
  const isReturn = !!to && !info.next.includes(to);
  // A department that is not part of the plan is handed to outside MARSA: no internal queue, an email on the thread.
  const outside = !!to && !!modules && !modules.includes(DEPT_MODULE[to] ?? to);
  const canHand = job.status === 'open' && (isReturn || job.ready_to_hand_on);

  async function post(path: string, body: unknown, label?: string) {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) {
      const j = r.status === 409 ? ((await r.clone().json().catch(() => null)) as { code?: string; gaps?: string[] } | null) : null;
      if (j?.code === 'incomplete' && Array.isArray(j.gaps)) { setOpen({ stage: (body as { stage: string }).stage, label: label ?? '', gaps: j.gaps }); return false; }
      setErr(await errorText(r));
      return false;
    }
    setOpen(null);
    router.refresh();
    return true;
  }
  if (job.access === 'view') return <p className="secondary" style={{ margin: 0 }}><T>This job is with another department. You can follow it here, but only they can change it.</T></p>;
  return (
    <div className="form-stack">
      <div className="actions">
        {next && <button className="button primary" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: next.key }, next.label)}><T>Done: move to “</T>{next.label}”</button>}
        {prev && <button className="button" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: prev.key })}><T>Back to “</T>{prev.label}”</button>}
      </div>
      {open && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          <b><T>Not everything is done for this step:</T></b>
          <ul style={{ margin: '6px 0 8px', paddingInlineStart: 20 }}>{open.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          <div className="actions">
            <button className="button primary" disabled={busy} onClick={() => post(`/jobs/${job.id}/stage`, { stage: open.stage, acknowledge: true })}><T>Move on anyway</T></button>
            <button className="button" disabled={busy} onClick={() => setOpen(null)}><T>Not yet</T></button>
          </div>
          <p className="small muted" style={{ margin: '8px 0 0' }}><T>Moving on anyway is written on the job's history with what was open.</T></p>
        </div>
      )}
      {job.can_hand_to.length > 0 && (
        <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 16 }}>
          <b><T>Done with your part? Pass it on.</T></b>
          <div className="grid-2">
            <label className="field"><span><T>Hand to</T></span>
              <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
                {job.can_hand_to.map((d) => <option key={d} value={d}>{catalogue.find((c) => c.department === d)?.label}{!info.next.includes(d) ? tr(' (send back)') : ''}</option>)}
              </select></label>
            <label className="field"><span><T>Hand to a specific person</T></span>
              <select className="input" value={person} onChange={(e) => setPerson(e.target.value)} data-testid="hand-person" disabled={people.length === 0 && !person}>
                <option value="">{tr('Anyone in the department')}</option>
                {people.map((p) => <option key={p.id} value={p.id}>{tr('{name}, {role} · {n} open', { name: p.name, role: p.role_label, n: p.open_items })}</option>)}
              </select></label>
            <label className="field"><span><T>Note for them (optional)</T></span><input className="input" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={tr('Anything they need to know')} /></label>
          </div>
          {outside && <HandoverOutside jobId={job.id} to={to} deptLabel={catalogue.find((c) => c.department === to)?.short ?? to} note={note} />}
          {!outside && job.customer_email && !isReturn && to && <HandoverIntro jobId={job.id} to={to} deptLabel={catalogue.find((c) => c.department === to)?.short ?? to} person={person} onChange={setIntro} />}
          {!canHand && <p className="small muted" style={{ margin: 0 }}><T>Finish “</T>{info.stages.at(-1)!.label}<T>” first. Then you can pass this job on.</T></p>}
          {!outside && <div><button className="button primary" disabled={busy || !canHand || !to || (!!job.customer_email && !isReturn && intro?.blocked === true)} onClick={async () => { const withIntro = !!job.customer_email && !isReturn && intro; if (await post(`/jobs/${job.id}/handoff`, { to, note: note || undefined, to_user_id: person || undefined, ...(withIntro ? { introduction: intro.introduction, cc_user_ids: intro.cc_user_ids, keep_previous: intro.keep_previous, start_new_thread: intro.start_new_thread } : {}) })) router.push('/jobs'); }}><T>Hand to</T> {catalogue.find((c) => c.department === to)?.short ?? tr('next department')}</button></div>}
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
