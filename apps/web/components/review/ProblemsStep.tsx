'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { ROLE_LABEL } from '@/lib/format';

export interface DocProblem { id: string; title: string; detail: string; severity: string; owner_party_role: string; handling: 'ask' | 'internal' | null; handling_note: string | null }
export type Choice = 'ask' | 'accept' | 'internal';
const CHOICES: Array<{ id: Choice; label: string; hint: string }> = [
  { id: 'ask', label: 'Ask for correction', hint: 'Goes into one request to whoever issued the document.' },
  { id: 'accept', label: 'Accept with note', hint: 'Close it. A short note is kept.' },
  { id: 'internal', label: 'We will fix it', hint: 'Stays open for us; nothing is sent.' },
];

/** Step 2: each problem on this document gets one of three answers. */
export function ProblemsStep({ problems, onDone }: { problems: DocProblem[]; onDone: (r: { asked: number; accepted: number; internal: number }) => void }) {
  const [choice, setChoice] = useState<Record<string, Choice>>(Object.fromEntries(problems.filter((p) => p.handling).map((p) => [p.id, p.handling!])));
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = problems.every((p) => choice[p.id] && (choice[p.id] !== 'accept' || note[p.id]?.trim()));

  async function go() {
    setBusy(true); setErr(null);
    for (const p of problems) {
      const c = choice[p.id]!;
      const r = await apiFetch(`/findings/${p.id}/handling`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handling: c, note: note[p.id]?.trim() || null }) });
      if (!r.ok) { setBusy(false); return setErr(await errorText(r)); }
    }
    setBusy(false);
    const n = (c: Choice) => problems.filter((p) => choice[p.id] === c).length;
    onDone({ asked: n('ask'), accepted: n('accept'), internal: n('internal') });
  }

  return (
    <section className="panel job-panel" aria-labelledby="problems-h">
      <h2 id="problems-h">Decide on problems · {problems.length}</h2>
      <div className="body">
        {problems.map((p) => (
          <fieldset key={p.id} className="problem-choice">
            <legend><b>{p.title}</b></legend>
            <p className="small secondary" style={{ margin: '0 0 8px' }}>{p.detail} · Issued by the {(ROLE_LABEL[p.owner_party_role] ?? p.owner_party_role).toLowerCase()}.</p>
            <div className="choice-row" role="radiogroup" aria-label={`What to do about: ${p.title}`}>
              {CHOICES.map((c) => (
                <label key={c.id} className={`choice ${choice[p.id] === c.id ? 'on' : ''}`} title={c.hint}>
                  <input type="radio" name={`h-${p.id}`} checked={choice[p.id] === c.id} onChange={() => setChoice({ ...choice, [p.id]: c.id })} />
                  {c.label}
                </label>
              ))}
            </div>
            {choice[p.id] === 'accept' && (
              <label className="field" style={{ marginBlockStart: 8 }}><span>Note (required)</span>
                <input className="input" value={note[p.id] ?? ''} maxLength={500} onChange={(e) => setNote({ ...note, [p.id]: e.target.value })} placeholder="Why this is fine" />
              </label>
            )}
          </fieldset>
        ))}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="actions"><button className="btn primary" disabled={!ready || busy} onClick={go}>{busy ? 'Saving…' : 'Continue'}</button></div>
      </div>
    </section>
  );
}
