'use client';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { MyChoice } from '@/lib/choices';
import { Icon } from '@/components/ui';
import { T, useLang, useTr } from '@/components/T';

export function ChoicesView({ initial }: { initial: MyChoice[] }) {
  const lang = useLang();
  const tr = useTr();
  const [list, setList] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const w = (t: { en: string; ar: string }) => (lang === 'ar' ? t.ar : t.en);
  async function change(key: string, value: string) {
    setMsg(null);
    const r = await apiFetch('/me/choices/change', json('POST', { key, value })).catch(() => null);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setList((cur) => cur.map((c) => (c.key === key ? { ...c, value } : c)));
    setMsg({ ok: true, text: tr('Saved') });
  }
  if (!list.length) return <p className="muted" data-testid="no-choices"><T>You have not been asked anything yet.</T></p>;
  return (
    <div className="stack" data-testid="my-choices">
      {list.map((c) => (
        <fieldset key={c.key} className="stack" style={{ border: 0, padding: 0, gap: 8 }} data-testid={`choice-${c.key}`}>
          <legend><b dir="auto">{w(c.question)}</b></legend>
          {c.options.map((o) => (
            <label key={o.value} className="choice-row">
              <input type="radio" name={`mine-${c.key}`} checked={c.value === o.value} onChange={() => void change(c.key, o.value)} data-testid={`choice-${c.key}-${o.value}`} />
              <span><b dir="auto">{w(o.label)}</b><br /><span className="small muted" dir="auto">{w(o.line)}</span></span>
            </label>
          ))}
        </fieldset>
      ))}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}
