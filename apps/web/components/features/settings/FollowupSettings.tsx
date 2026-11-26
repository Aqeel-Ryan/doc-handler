'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';
import { DOC_LABEL } from '@/lib/format';

export interface FollowupData {
  firstAfterDays: number; repeatEveryDays: number; maxFollowups: number; weekendDays: number[]; businessStart: number; businessEnd: number; timezone: string;
  holidays: Array<{ day: string; name: string }>; templates: Array<{ id: string; name: string; mode: string | null; direction: string | null; service: string | null; doc_types: string[] }>;
}

/** The follow-up rules (Owner). Each save is audit-logged. Holidays start empty: a day is skipped only once it is listed. */
export function FollowupSettings({ d }: { d: FollowupData }) {
  const tr = useTr();
  const DAYS = [tr('Sunday'), tr('Monday'), tr('Tuesday'), tr('Wednesday'), tr('Thursday'), tr('Friday'), tr('Saturday')];
  const router = useRouter();
  const [s, setS] = useState({ first: d.firstAfterDays, every: d.repeatEveryDays, max: d.maxFollowups, start: d.businessStart, end: d.businessEnd, tz: d.timezone, weekend: d.weekendDays });
  const [hDay, setHDay] = useState(''); const [hName, setHName] = useState('');
  const [tName, setTName] = useState(''); const [tDir, setTDir] = useState(''); const [tTypes, setTTypes] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const send = async (path: string, method: string, body?: unknown, ok?: string) => {
    setBusy(true); setErr(null); setMsg(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) { setErr(await errorText(r)); return false; }
    if (ok) setMsg(ok);
    router.refresh();
    return true;
  };
  const num = (v: number, set: (n: number) => void, label: string, min: number, max: number) => (
    <label className="field"><span>{label}</span><input className="input" type="number" min={min} max={max} value={v} onChange={(e) => set(Number(e.target.value))} /></label>
  );
  return (
    <div className="stack">
      <Card className="card-pad" data-testid="followup-rules">
        <h2 className="card-title"><T>When to chase</T></h2>
        <div className="grid-2">
          {num(s.first, (n) => setS({ ...s, first: n }), tr('First reminder after (working days)'), 1, 30)}
          {num(s.every, (n) => setS({ ...s, every: n }), tr('Then every (working days)'), 1, 30)}
          {num(s.max, (n) => setS({ ...s, max: n }), tr('At most this many reminders, then ask a person'), 1, 10)}
          {num(s.start, (n) => setS({ ...s, start: n }), tr('Customer business hours start (hour)'), 0, 23)}
          {num(s.end, (n) => setS({ ...s, end: n }), tr('Customer business hours end (hour)'), 1, 24)}
          <label className="field"><span><T>Company time zone</T></span><input className="input" value={s.tz} onChange={(e) => setS({ ...s, tz: e.target.value })} /></label>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend><T>Weekend</T></legend>
          {DAYS.map((n, i) => <label key={i} className="check"><input type="checkbox" checked={s.weekend.includes(i)} onChange={() => setS({ ...s, weekend: s.weekend.includes(i) ? s.weekend.filter((x) => x !== i) : [...s.weekend, i] })} /> {n}</label>)}
        </fieldset>
        <div className="actions"><button className="button primary" disabled={busy} data-testid="save-followups" onClick={() => send('/settings/followups', 'PUT', { first_after_days: s.first, repeat_every_days: s.every, max_followups: s.max, business_start: s.start, business_end: s.end, timezone: s.tz, weekend_days: s.weekend }, tr('Saved.'))}><T>Save</T></button></div>
        {msg && <p className="small" role="status">{msg}</p>}{err && <p className="form-error" role="alert">{err}</p>}
      </Card>
      <Card className="card-pad" data-testid="followup-holidays">
        <h2 className="card-title"><T>Public holidays</T></h2>
        <p className="secondary"><T>No reminder is due or drafted on a day listed here. The list starts empty: enter your holidays.</T></p>
        <ul style={{ listStylePosition: 'inside', padding: 0 }}>{d.holidays.map((h) => <li key={h.day}><span dir="auto">{h.day} · {h.name}</span> <button className="button" disabled={busy} onClick={() => send(`/settings/followups/holidays/${h.day}`, 'DELETE')}><T>Remove</T></button></li>)}</ul>
        <div className="actions"><input className="input" type="date" value={hDay} onChange={(e) => setHDay(e.target.value)} aria-label={tr('Date')} /><input className="input" value={hName} onChange={(e) => setHName(e.target.value)} placeholder={tr('Name')} />
          <button className="button" disabled={busy || !hDay || !hName.trim()} onClick={async () => { if (await send('/settings/followups/holidays', 'POST', { day: hDay, name: hName })) { setHDay(''); setHName(''); } }}><T>Add</T></button></div>
      </Card>
      <Card className="card-pad" data-testid="followup-templates">
        <h2 className="card-title"><T>Documents a job starts with</T></h2>
        <p className="secondary"><T>The first template that fits the job's mode and direction decides. With none, the job's checklist starts empty and people add what they need.</T></p>
        <ul style={{ listStylePosition: 'inside', padding: 0 }}>{d.templates.map((t) => <li key={t.id}><b dir="auto">{t.name}</b> <span className="muted small">{[t.mode, t.direction].filter(Boolean).join(' · ')}</span>: <span dir="auto">{t.doc_types.map((x) => DOC_LABEL[x] ?? x).join(', ')}</span> <button className="button" disabled={busy} onClick={() => send(`/settings/followups/templates/${t.id}`, 'DELETE')}><T>Remove</T></button></li>)}</ul>
        <div className="form-stack">
          <div className="grid-2">
            <label className="field"><span><T>Name</T></span><input className="input" value={tName} onChange={(e) => setTName(e.target.value)} data-testid="template-name" /></label>
            <label className="field"><span><T>Direction</T></span><select className="input" value={tDir} onChange={(e) => setTDir(e.target.value)}><option value="">{tr('Any')}</option><option value="import">{tr('Import')}</option><option value="export">{tr('Export')}</option></select></label>
          </div>
          <fieldset className="field" style={{ border: 0, padding: 0 }}>
            <legend><T>Documents</T></legend>
            {Object.entries(DOC_LABEL).map(([k, label]) => <label key={k} className="check"><input type="checkbox" checked={tTypes.includes(k)} onChange={() => setTTypes(tTypes.includes(k) ? tTypes.filter((x) => x !== k) : [...tTypes, k])} data-testid={`template-doc-${k}`} /> {label}</label>)}
          </fieldset>
          <div className="actions"><button className="button" disabled={busy || tName.trim().length < 2 || !tTypes.length} data-testid="save-template" onClick={async () => { if (await send('/settings/followups/templates', 'POST', { name: tName, direction: tDir || null, doc_types: tTypes })) { setTName(''); setTTypes([]); } }}><T>Add template</T></button></div>
        </div>
      </Card>
    </div>
  );
}
