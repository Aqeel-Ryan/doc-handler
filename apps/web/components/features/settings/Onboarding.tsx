'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { ONBOARDING_TEXT, UNSURE_ID, UNSURE_LABEL, type OnboardingWho } from '@/lib/onboarding';
import { Card } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';

interface CardLine { question: string; answer: string; field: string; value: unknown; from: unknown }

/**
 * The onboarding interview (round 6.3, decision 71). The same fixed questions in two dresses: voiced by Aqeel, one at a time, when the company has Aqeel on; a plain set-up page, all at once, when it is off.
 * Nothing is saved until the confirm card: the first POST has no `confirmed` and only returns what each answer WOULD set, with the value it replaces; the second saves. "Not sure, leave it off" saves nothing.
 * No model is called: Aqeel's voice here is a fixed script. The settings change is built by the server from the answer ids.
 */
export function Onboarding({ role, aqeel, home }: { role: OnboardingWho; aqeel: boolean; home: string }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const qs = ONBOARDING_TEXT[role];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);   // Aqeel's dress: the question shown; the plain page shows all of them
  const [card, setCard] = useState<CardLine[] | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (id: string, v: string) => setAnswers((a) => ({ ...a, [id]: v }));
  const sent = () => Object.fromEntries(Object.entries(answers).filter(([, v]) => v.trim() !== '' && v !== UNSURE_ID));

  async function post(body: Record<string, unknown>) {
    setBusy(true); setErr(null);
    const r = await apiFetch('/settings/onboarding', json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) { setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return null; }
    return (await r.json()) as { state: string; card?: CardLine[] };
  }
  async function review() { const r = await post({ answers: sent() }); if (r?.card) setCard(r.card); }
  async function save() { const r = await post({ answers: sent(), confirmed: true }); if (r?.state === 'done') { setDone(true); router.refresh(); } }
  async function skip() { const r = await post({ skip: true }); if (r) { router.refresh(); router.push(home); } }

  const optionLabel = (line: CardLine) => {
    const q = qs.find((x) => x.id === line.question);
    return q?.kind === 'choice' ? trd(q.options.find((o) => o.id === line.answer)?.label ?? '') : String(line.value);
  };
  const show = (v: unknown) => v === true ? tr('On') : v === false ? tr('Off') : v == null || v === '' ? tr('Not set') : Array.isArray(v) ? v.join(', ') : String(v);

  const question = (q: (typeof qs)[number]) => (
    <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }} data-testid={`onboarding-${q.id}`}>
      <legend><b>{trd(q.text)}</b></legend>
      {q.hint && <p className="hint-text" style={{ margin: 0 }}>{trd(q.hint)}</p>}
      {q.kind === 'text' ? (
        <input className="input" name={q.id} dir="ltr" placeholder={q.placeholder} value={answers[q.id] === UNSURE_ID ? '' : answers[q.id] ?? ''} onChange={(e) => set(q.id, e.target.value)} aria-label={trd(q.text)} />
      ) : q.options.map((o) => (
        <label key={o.id} className="choice-row"><input type="radio" name={q.id} checked={answers[q.id] === o.id} onChange={() => set(q.id, o.id)} /><span>{trd(o.label)}</span></label>
      ))}
      <label className="choice-row"><input type="radio" name={q.id} checked={answers[q.id] === UNSURE_ID || answers[q.id] === undefined || answers[q.id] === ''} onChange={() => set(q.id, UNSURE_ID)} data-testid={`onboarding-${q.id}-unsure`} /><span>{trd(UNSURE_LABEL)}</span></label>
    </fieldset>
  );

  if (done) {
    return (
      <Card as="section" className="section-card" data-testid="onboarding-done">
        <h2><T>Done. Your answers are saved.</T></h2>
        <p className="lead"><T>You can change every one of them later on the usual pages.</T></p>
        {role !== 'owner' && <p><Link href="/mailboxes" className="button primary" data-testid="onboarding-next-mailboxes"><T>Connect your mailboxes</T></Link></p>}
        {role !== 'admin' && <p><Link href="/policy" className={role === 'both' ? 'button' : 'button primary'} data-testid="onboarding-next-policy"><T>Open the Policy page</T></Link></p>}
        <p><Link href={home} className="task-link"><T>Go to my page</T></Link></p>
      </Card>
    );
  }

  if (card) {
    return (
      <Card as="section" className="section-card" data-testid="onboarding-card" aria-labelledby="ob-card-h">
        <h2 id="ob-card-h"><T>Check your answers</T></h2>
        <p className="lead"><T>Nothing is saved until you press Confirm and save.</T></p>
        {card.length === 0
          ? <p data-testid="onboarding-nothing"><T>Nothing to save. Every answer was “not sure”, so your settings stay as they are.</T></p>
          : <ul className="stack" style={{ margin: 0, paddingInlineStart: 18 }}>{card.map((l) => (
              <li key={l.question}><b>{trd(qs.find((q) => q.id === l.question)?.text ?? '')}</b> <span>{tr('Will be set to: {to}. Now: {from}.', { to: optionLabel(l), from: show(l.from) })}</span></li>
            ))}</ul>}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="save-row">
          <button className="button primary" type="button" disabled={busy} onClick={() => void save()} data-testid="onboarding-confirm">{busy ? tr('Saving…') : tr('Confirm and save')}</button>
          <button className="button" type="button" disabled={busy} onClick={() => setCard(null)}>{tr('Back')}</button>
        </div>
      </Card>
    );
  }

  const last = step >= qs.length - 1;
  return (
    <Card as="section" className="section-card" data-testid={aqeel ? 'onboarding-aqeel' : 'onboarding-plain'} aria-labelledby="ob-h">
      <h2 id="ob-h">{aqeel ? <T>Aqeel asks</T> : <T>Set up your company</T>}</h2>
      <p className="lead">{aqeel ? <T>I will ask a few short questions to set up your company. Nothing is saved until you confirm, and every answer can be changed later on the usual pages.</T> : <T>A few short questions to set up your company. Nothing is saved until you confirm, and every answer can be changed later on the usual pages.</T>}</p>
      {aqeel ? (
        <>
          <p className="hint-text" style={{ margin: 0 }}>{tr('Question {n} of {total}', { n: step + 1, total: qs.length })}</p>
          {question(qs[step]!)}
        </>
      ) : <div className="stack">{qs.map((q) => <div key={q.id}>{question(q)}</div>)}</div>}
      {err && <p className="form-error" role="alert">{err}</p>}
      <div className="save-row">
        {aqeel && step > 0 && <button className="button" type="button" onClick={() => setStep(step - 1)}>{tr('Back')}</button>}
        {aqeel && !last
          ? <button className="button primary" type="button" onClick={() => setStep(step + 1)} data-testid="onboarding-next">{tr('Next')}</button>
          : <button className="button primary" type="button" disabled={busy} onClick={() => void review()} data-testid="onboarding-review">{tr('Check my answers')}</button>}
        <button className="button" type="button" disabled={busy} onClick={() => void skip()} data-testid="onboarding-skip">{tr('Skip for now')}</button>
      </div>
    </Card>
  );
}
