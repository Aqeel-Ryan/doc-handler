'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

interface Sc { id: string; en: { title: string; shows: string }; ar: { title: string; shows: string }; steps: number }
interface Res { steps: Array<{ label: string; ok: boolean; detail: string; link?: string }>; ok: boolean }

export function Player({ scenarios, l, t }: { scenarios: Sc[]; l: 'en' | 'ar'; t: Record<string, string> }) {
  const [res, setRes] = useState<Record<string, Res>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack" style={{ maxInlineSize: 820 }}>
      {scenarios.map((s) => (
        <Card className="card-pad" key={s.id} data-testid="scenario" data-id={s.id}>
          <h2 className="card-title" dir="auto">{s[l].title}</h2>
          <p className="small" dir="auto">{s[l].shows}</p>
          <button className="button primary" data-testid={`play-${s.id}`} disabled={busy !== null} onClick={async () => {
            setBusy(s.id); setErr(null);
            const r = await apiFetch(`/demo/scenarios/${s.id}/play`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
            setBusy(null);
            if (!r.ok) return setErr(await errorText(r));
            setRes({ ...res, [s.id]: await r.json() });
          }}>{busy === s.id ? t.dm_playing : t.dm_play}</button>
          {res[s.id] && (
            <ol data-testid={`result-${s.id}`} style={{ marginBlockStart: 10 }}>
              {res[s.id]!.steps.map((x, i) => <li key={i} data-ok={x.ok} dir="auto"><b>{x.label}</b>: {x.detail} {x.link && <Link href={x.link}>{t.dm_open}</Link>}</li>)}
            </ol>)}
        </Card>))}
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
