'use client';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { PendingChoice } from '@/lib/choices';
import { Icon } from '@/components/ui';
import { Dialog } from '@/components/ui/Dialog';
import { T, useLang, useTr } from '@/components/T';

/**
 * THE ASK-ONCE QUESTION (decision 18; step 3d). Shown inline, the first time a choice applies, as one question with its options and one line on what each does. The answer is saved for this person
 * (PUT /me/choices/:key) and the question is never asked again; there is no settings page for it: the person changes it by asking Aqeel. Several questions that apply at once are asked one after the other.
 * `onDone` runs when every question is answered (the thing the person clicked then goes on). There is no way to leave a question without answering it except Escape, which also goes on with what the product
 * did before the choice existed (nothing is saved, so the question comes back next time).
 */
export function AskOnce({ choices, onDone, inline = false }: { choices: PendingChoice[]; onDone: () => void; /** In a form: shown in its place on the page, not over it (nothing else on the page is blocked). */ inline?: boolean }) {
  const tr = useTr();
  const lang = useLang();
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const c = choices[i];
  if (!c) return null;
  const w = (t: { en: string; ar: string }) => (lang === 'ar' ? t.ar : t.en);
  async function save() {
    if (!pick || !c || busy) return;
    setBusy(true); setErr(null);
    const r = await apiFetch(`/me/choices/${encodeURIComponent(c.key)}`, json('PUT', { value: pick })).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    setPick(null);
    if (i + 1 < choices.length) setI(i + 1); else onDone();
  }
  return (
    <Shell inline={inline} onDone={onDone}>
      <h2 id="askonce-h" style={{ margin: 0 }} data-testid="ask-once-question" dir="auto">{w(c.question)}</h2>
      <p className="small muted" style={{ margin: '4px 0 12px' }}><T>You are asked once. MARSA keeps your answer, and you can change it by asking Aqeel.</T></p>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
        <legend className="visually-hidden">{w(c.question)}</legend>
        {c.options.map((o) => (
          <label key={o.value} className="choice-row" data-testid={`ask-once-option-${o.value}`}>
            <input type="radio" name={`choice-${c.key}`} value={o.value} checked={pick === o.value} onChange={() => setPick(o.value)} />
            <span><b dir="auto">{w(o.label)}</b><br /><span className="small muted" dir="auto">{w(o.line)}</span></span>
          </label>
        ))}
      </fieldset>
      {err && <p className="form-error" role="alert">{err}</p>}
      <div className="row-wrap" style={{ marginBlockStart: 12 }}>
        <button type="button" className="button primary" disabled={!pick || busy} onClick={() => void save()} data-testid="ask-once-save"><Icon name="check" size={16} /><T>Save my answer</T></button>
      </div>
    </Shell>
  );
}

function Shell({ inline, onDone, children }: { inline: boolean; onDone: () => void; children: React.ReactNode }) {
  if (inline) return <section className="note-box stack" aria-labelledby="askonce-h" data-testid="ask-once" style={{ gap: 8 }}>{children}</section>;
  return <Dialog labelledBy="askonce-h" testId="ask-once" onEscape={onDone}>{children}</Dialog>;
}
