'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** What the handover sends with it: whether the customer is introduced on the thread, and who is copied. */
export interface IntroChoice { introduction: boolean; cc_user_ids: string[]; keep_previous: string[]; start_new_thread: boolean; blocked: boolean }
interface Problem { code: string; userId: string | null; who: string | null; text: string; fix: string }
interface Options {
  thread: { exists: boolean; cc: string[] }; previous: Array<{ email: string; name: string | null }>;
  candidates: Array<{ id: string; name: string; role_label: string; email: string | null; problems: Problem[] }>; sender: Problem[]; customer: { email: string | null };
}

export interface HandoverProblem { code: string; userId: string | null; who: string | null; text: string; fix: string }

/** Each reason a handover cannot go yet, in the reader's language, with how to fix it. */
export function useProblemText(deptLabel: string) {
  const tr = useTr();
    return (p: HandoverProblem): { text: string; fix: string } => {
    const name = p.who ?? '';
    switch (p.code) {
      case 'deactivated': return { text: tr('{name} is deactivated.', { name: name || tr('This person') }), fix: tr('Remove them from the list, or ask an Owner to reactivate their account.') };
      case 'no_email': return { text: tr('{name} has no email address.', { name }), fix: tr('Add an email address to their account, or remove them from the list.') };
      case 'not_in_department': return { text: tr('{name} is not in {dept}.', { name, dept: deptLabel }), fix: tr('Choose someone from {dept}, or remove them from the list.', { dept: deptLabel }) };
      case 'cannot_see_job': return { text: tr('{name} cannot see this job.', { name }), fix: tr('Ask an Owner to give them access to it, or remove them from the list.') };
      case 'mailbox_not_connected': return { text: tr("{name}'s mailbox is not connected.", { name }), fix: tr('Ask {name} to connect their mailbox in Settings.', { name }) };
      case 'mailbox_expired': return { text: tr("{name}'s mailbox sign-in has expired.", { name }), fix: tr('Ask {name} to connect their mailbox again in Settings.', { name }) };
      case 'sender_none': return { text: tr('Your mailbox is not connected, so the introduction cannot be sent.'), fix: tr('Connect your mailbox in Settings.') };
      case 'sender_expired': return { text: tr('Your mailbox sign-in has expired, so the introduction cannot be sent.'), fix: tr('Connect your mailbox again in Settings.') };
      case 'sender_send_off': return { text: tr('Your mailbox is not allowed to send yet.'), fix: tr('Allow MARSA to send from your mailbox in Settings.') };
      case 'sender_paused': return { text: tr('Sending is paused for your mailbox.'), fix: tr('Sending is paused for your mailbox: turn it on in Settings.') };
      case 'no_customer_email': return { text: tr('This job has no customer email address, so the introduction has nowhere to go.'), fix: tr('Add the customer’s email to the job, then try again.') };
      case 'no_thread': return { text: tr('There is no email conversation with the customer on this job yet.'), fix: tr('Choose “Start a new thread” (the introduction becomes the first email), or write to the customer first.') };
      default: return { text: p.text, fix: p.fix };
    }
  };
}

/** "Copy on the customer thread": the next department's people who may see this job, the people already copied (kept unless removed), and every reason the handover cannot go yet, with how to fix it. */
export function HandoverIntro({ jobId, to, deptLabel, person, onChange }: { jobId: string; to: string; deptLabel: string; person: string; onChange: (c: IntroChoice) => void }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [on, setOn] = useState(true);
  const [cc, setCc] = useState<string[]>([]);
  const [keep, setKeep] = useState<string[] | null>(null);
  const [fresh, setFresh] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);

  useEffect(() => {
    let live = true;
    setOpts(null); setCc([]); setKeep(null);
    apiFetch(`/jobs/${jobId}/handover-options?to=${encodeURIComponent(to)}`).then((r) => (r.ok ? r.json() : null)).then((o: Options | null) => { if (live && o) { setOpts(o); setKeep(o.previous.map((p) => p.email)); } }).catch(() => undefined);
    return () => { live = false; };
  }, [jobId, to]);
  // The person the job is handed to by name is copied (ticked), and can still be unticked.
  useEffect(() => { setCc((c) => (person && !c.includes(person) ? [...c, person] : c)); }, [person]);
  useEffect(() => {
    if (!on || !opts || keep === null) { setProblems([]); return; }
    let live = true;
    apiFetch(`/jobs/${jobId}/handover-check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to, to_user_id: person || null, cc_user_ids: cc, keep_previous: keep, start_new_thread: fresh }) })
      .then((r) => r.json()).then((j: { problems?: Problem[] }) => { if (live) setProblems(j.problems ?? []); }).catch(() => undefined);
    return () => { live = false; };
  }, [on, opts, jobId, to, person, cc, keep, fresh]);
  useEffect(() => { onChange({ introduction: on, cc_user_ids: cc, keep_previous: keep ?? [], start_new_thread: fresh, blocked: on && (problems.length > 0 || !opts) }); }, [on, cc, keep, fresh, problems, opts]);

  const say = useProblemText(deptLabel);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="form-stack" data-testid="handover-intro">
      <label className="check"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="intro-on" /> <T>Introduce the new team to the customer on the email thread</T></label>
      {on && (
        <>
          <p className="small muted" style={{ margin: 0 }}><T>A short message is drafted as a reply on the customer's thread. It is sent only after you approve it. Your note above is never in it.</T></p>
          {opts && opts.previous.length > 0 && (
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend><T>Already copied</T></legend>
              {opts.previous.map((p) => <label key={p.email} className="check"><input type="checkbox" checked={keep?.includes(p.email) ?? false} onChange={() => setKeep((k) => toggle(k ?? [], p.email))} /> <span dir="auto">{p.name ?? p.email}</span></label>)}
            </fieldset>
          )}
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend><T>Copy on the customer thread</T></legend>
            {opts?.candidates.length === 0 && <span className="small muted"><T>Nobody in this department can be copied.</T></span>}
            {opts?.candidates.map((c) => (
              <label key={c.id} className="check" data-testid={`cc-${c.id}`}>
                <input type="checkbox" checked={cc.includes(c.id) || c.id === person} onChange={() => setCc((l) => toggle(l, c.id))} />
                <span dir="auto">{c.name}</span> <span className="muted small">{c.role_label}</span>
              </label>
            ))}
          </fieldset>
          {problems.length > 0 && (
            <div className="notice" role="alert" data-testid="handover-problems" style={{ margin: 0 }}>
              <b><T>This cannot be sent yet:</T></b>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>
                {problems.map((p, i) => { const s = say(p); return <li key={`${p.code}-${p.userId ?? i}`}><span dir="auto">{s.text}</span> <span className="muted" dir="auto">{s.fix}</span></li>; })}
              </ul>
              {problems.some((p) => p.code === 'no_thread') && <div className="actions" style={{ marginBlockStart: 8 }}><button type="button" className="button" onClick={() => setFresh(true)} data-testid="new-thread"><T>Start a new thread</T></button></div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
