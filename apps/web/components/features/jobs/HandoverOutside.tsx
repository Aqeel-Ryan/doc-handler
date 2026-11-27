'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';
import { useProblemText, type HandoverProblem } from './HandoverIntro';

/**
 * A department that is not part of the plan: the job is not put in an internal queue. An introduction is drafted on the customer's email thread, copying the person or address that handles it
 * outside MARSA (or the company's own address); it is sent only after it is approved, like any email.
 */
export function HandoverOutside({ jobId, to, deptLabel, note }: { jobId: string; to: string; deptLabel: string; note?: string }) {
  const tr = useTr();
  const say = useProblemText(deptLabel);
  const router = useRouter();
  const [contacts, setContacts] = useState('');
  // The saved contacts of this customer and of freight partners, to pick from. The field itself always starts empty: nothing is filled in from mail.
  const [known, setKnown] = useState<Array<{ email: string; name: string; kind: string }>>([]);
  useEffect(() => { apiFetch(`/jobs/${jobId}/outside-contacts`).then((r) => (r.ok ? r.json() : [])).then(setKnown).catch(() => undefined); }, [jobId]);
  const [fresh, setFresh] = useState(false);
  const [problems, setProblems] = useState<HandoverProblem[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null); setProblems([]);
    const r = await apiFetch(`/jobs/${jobId}/handoff-outside`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to, contacts: contacts.split(/[,;\s]+/).filter(Boolean), note: note || undefined, start_new_thread: fresh }) });
    setBusy(false);
    if (r.status === 409) { const j = (await r.clone().json().catch(() => null)) as { problems?: HandoverProblem[] } | null; if (j?.problems?.length) { setProblems(j.problems); return; } }
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  return (
    <div className="form-stack" data-testid="handover-outside">
      <p className="secondary" style={{ margin: 0 }}>{tr('{dept} is not part of your plan. The job is not put in a queue here: an introduction goes to the customer on the same email thread, copying whoever handles it.', { dept: deptLabel })}</p>
      <label className="field"><span><T>Who handles it (email address, or your own company's address)</T></span><input className="input" value={contacts} onChange={(e) => setContacts(e.target.value)} dir="ltr" list={`outside-known-${jobId}`} data-testid="outside-contacts" /><datalist id={`outside-known-${jobId}`}>{known.map((k) => <option key={k.email} value={k.email}>{k.name}</option>)}</datalist></label>
      {problems.length > 0 && (
        <div className="notice" role="alert" data-testid="handover-problems" style={{ margin: 0 }}>
          <b><T>This cannot be sent yet:</T></b>
          <ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{problems.map((p, i) => { const s = say(p); return <li key={`${p.code}-${i}`}><span dir="auto">{s.text}</span> <span className="muted" dir="auto">{s.fix}</span></li>; })}</ul>
          {problems.some((p) => p.code === 'no_thread') && <div className="actions" style={{ marginBlockStart: 8 }}><button type="button" className="button" onClick={() => setFresh(true)}><T>Start a new thread</T></button></div>}
        </div>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
      <div><button className="button primary" disabled={busy || !contacts.trim()} onClick={go} data-testid="handoff-outside"><T>Hand over outside MARSA</T></button></div>
    </div>
  );
}
