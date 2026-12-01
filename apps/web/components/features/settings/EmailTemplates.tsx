'use client';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface KindRow { kind: string; label: string; module: string; languages: Partial<Record<'en' | 'ar', { applies: 'default' | 'company' | 'user'; company: boolean; locked: boolean; yours: boolean }>> }
interface Person { user_id: string; name: string; kind: string; lang: 'en' | 'ar'; version: number }
interface Layer { subject: string; body: string; signature: string | null; defaultCc: string[]; locked: boolean; version: number }
interface Detail { fields: Array<{ name: string; label: string; required: boolean }>; default: { subject: string; body: string }; company: Layer | null; yours: Layer | null; warnings?: { company: string[]; yours: string[] }; signature: string | null; applies: string; can_edit_company: boolean }
interface Preview { subject: string; body: string; empty: string[]; sample: boolean }

/** Settings > Email templates: a list by email type (Default, Company or Yours, per language), and one editor with the fields of that email only, a preview, one Save and one Reset. */
export function EmailTemplates({ kinds, jobs }: { kinds: KindRow[]; jobs: Array<{ id: string; reference: string }> }) {
  const tr = useTr();
  const [kind, setKind] = useState<string | null>(null);
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const [d, setD] = useState<Detail | null>(null);
  const [scope, setScope] = useState<'user' | 'company'>('user');
  const [subject, setSubject] = useState(''); const [body, setBody] = useState(''); const [cc, setCc] = useState('');
  const [sig, setSig] = useState('');
  const [job, setJob] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [list, setList] = useState(kinds);
  // An Owner or Manager may read (never change) the templates people made for themselves.
  const [people, setPeople] = useState<Person[]>([]);
  const [theirs, setTheirs] = useState<{ who: string; subject: string; body: string; versions: number } | null>(null);
  useEffect(() => { void (async () => { const r = await apiFetch('/settings/email-templates/people'); if (r.ok) setPeople((await r.json()) as Person[]); })(); }, []);
  async function readTheirs(p: Person) {
    const r = await apiFetch(`/settings/email-templates/${p.kind}/${p.lang}/of/${p.user_id}`);
    const h = await apiFetch(`/settings/email-templates/${p.kind}/${p.lang}/history?scope=user&user_id=${p.user_id}`);
    if (!r.ok) { setErr(await errorText(r)); return; }
    const t = ((await r.json()) as { template: { subject: string; body: string } | null }).template;
    setTheirs(t ? { who: p.name, subject: t.subject, body: t.body, versions: h.ok ? ((await h.json()) as unknown[]).length : 0 } : null);
  }
  const call = async (path: string, method: string, b?: unknown) => apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });

  async function load(k: string, l: 'en' | 'ar', sc = scope) {
    setErr(null); setMsg(null); setPreview(null);
    const r = await apiFetch(`/settings/email-templates/${k}/${l}`);
    if (!r.ok) { setErr(await errorText(r)); return; }
    const x = (await r.json()) as Detail; setD(x);
    const layer = sc === 'company' ? x.company : x.yours;
    const base = layer ?? x.company ?? x.default;
    setSubject(base.subject); setBody(base.body); setCc((layer?.defaultCc ?? []).join(', ')); setSig(x.signature ?? '');
  }
  useEffect(() => { if (kind) void load(kind, lang); }, [kind, lang]);
  useEffect(() => { if (kind) void load(kind, lang, scope); }, [scope]);

  async function refreshList() { const r = await apiFetch('/settings/email-templates'); if (r.ok) setList((await r.json()) as KindRow[]); }
  async function save() {
    setBusy(true); setErr(null); setMsg(null);
    const r = await call(`/settings/email-templates/${kind}/${lang}/${scope}`, 'PUT', { subject, body, signature: null, default_cc: cc.split(/[,;\s]+/).filter(Boolean) });
    if (r.ok && scope === 'user') await call('/settings/email-signature', 'PUT', { signature: sig });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    await load(kind!, lang); await refreshList(); setMsg(tr('Saved.'));   // after the reload, which clears the message
  }
  async function reset() {
    if (!window.confirm(tr('Go back to the default wording? Your changes stay in the history.'))) return;
    setBusy(true); const r = await call(`/settings/email-templates/${kind}/${lang}/${scope}`, 'DELETE'); setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    await load(kind!, lang); await refreshList(); setMsg(tr('Back to the default.'));
  }
  async function lock(locked: boolean) {
    setBusy(true); const r = await call(`/settings/email-templates/${kind}/${lang}/lock`, 'POST', { locked }); setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    await load(kind!, lang); await refreshList();
  }
  async function show() {
    setErr(null);
    const r = await call(`/settings/email-templates/${kind}/${lang}/preview`, 'POST', { subject, body, job_id: job || null });
    if (!r.ok) return setErr(await errorText(r));
    setPreview((await r.json()) as Preview);
  }
  const insert = (n: string) => setBody((b) => `${b}{{${n}}}`);
  const NAMES: Record<string, string> = {
    document_request: tr('Request for documents'), document_followup: tr('Reminder for documents still missing'), handover_intro: tr('Introduction of the next department to the customer'),
    status_update: tr('Status update to the customer'), customs_status: tr('Customs status notice to the customer'), chase: tr('Chaser for a message nobody answered'),
    partner_request: tr('Request for a rate to a freight partner'), truck_request: tr('Request for a truck price to a haulier'), supplier_request: tr('Request to a supplier for the shipment an invoice is for'),
  };
  const nameOf = (k: string, fallback: string) => NAMES[k] ?? fallback;
  const word = (a: string) => (a === 'user' ? tr('Yours') : a === 'company' ? tr('Company') : tr('Default'));
  const lockedByCompany = !!d?.company?.locked;
  const canEditHere = scope === 'company' ? !!d?.can_edit_company : !lockedByCompany;

  return (
    <div className="stack">
      <Card className="card-pad" data-testid="email-template-list">
        <p className="secondary"><T>Each email MARSA drafts uses your own template if you have one, otherwise the company's, otherwise the default. A company template marked locked cannot be overridden. Every email is still a draft that you approve and send from your own mailbox.</T></p>
        <ul className="plain-list">
          {list.map((k) => (
            <li key={k.kind} data-testid={`tpl-${k.kind}`}>
              <b>{nameOf(k.kind, k.label)}</b>{' '}
              {(['en', 'ar'] as const).filter((l) => k.languages[l]).map((l) => (
                <button key={l} className="button small" aria-pressed={kind === k.kind && lang === l} onClick={() => { setKind(k.kind); setLang(l); }}>
                  {l === 'en' ? tr('English') : tr('Arabic')}: {word(k.languages[l]!.applies)}{k.languages[l]!.locked ? ` · ${tr('locked')}` : ''}
                </button>
              ))}
            </li>
          ))}
        </ul>
      </Card>
      {people.length > 0 && (
        <Card className="card-pad" data-testid="people-templates">
          <h2 className="card-title"><T>People's own templates (read only)</T></h2>
          <p className="secondary"><T>As an Owner or Manager you can read the templates people made for themselves and their history. You cannot change them.</T></p>
          <ul className="plain-list">
            {people.map((p) => <li key={`${p.user_id}${p.kind}${p.lang}`}><button className="button small" onClick={() => readTheirs(p)} data-testid={`person-tpl-${p.kind}-${p.lang}`}>{p.name} · {nameOf(p.kind, p.kind)} · {p.lang === 'en' ? tr('English') : tr('Arabic')}</button></li>)}
          </ul>
          {theirs && (
            <div className="card-pad" data-testid="person-tpl-text">
              <b>{theirs.who}</b> · {theirs.versions} <T>versions in the history</T>
              <p dir="auto"><b>{theirs.subject}</b></p>
              <pre dir="auto" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{theirs.body}</pre>
            </div>
          )}
        </Card>
      )}
      {kind && d && (
        <Card className="card-pad" data-testid="email-template-editor">
          <h2 className="card-title">{nameOf(kind, kind)} · {lang === 'en' ? tr('English') : tr('Arabic')}</h2>
          {d.can_edit_company && <div className="actions" role="group" aria-label={tr('Whose template')}>
            <button className="button small" aria-pressed={scope === 'user'} onClick={() => setScope('user')}><T>Yours</T></button>
            <button className="button small" aria-pressed={scope === 'company'} onClick={() => setScope('company')}><T>Company</T></button>
          </div>}
          {lockedByCompany && scope === 'user' && <p className="small" role="status"><T>The company has locked this template: you cannot change it for yourself.</T></p>}
          {(scope === 'company' ? d.warnings?.company : d.warnings?.yours)?.map((w) => <p key={w} className="notice" role="note" data-testid="tpl-warning">{w}</p>)}
          <label className="field"><span><T>Subject</T></span><input className="input" dir={lang === 'ar' ? 'rtl' : 'ltr'} value={subject} disabled={!canEditHere} onChange={(e) => setSubject(e.target.value)} data-testid="tpl-subject" /></label>
          <label className="field"><span><T>Message</T></span><textarea className="input" rows={12} dir={lang === 'ar' ? 'rtl' : 'ltr'} value={body} disabled={!canEditHere} onChange={(e) => setBody(e.target.value)} data-testid="tpl-body" style={{ fontFamily: 'inherit' }} /></label>
          <div className="small"><T>Fields you can use in this email (click to add):</T>{' '}
            {d.fields.map((f) => <button key={f.name} type="button" className="button small" title={f.label} disabled={!canEditHere} onClick={() => insert(f.name)}>{`{{${f.name}}}`}{f.required ? ' *' : ''}</button>)}
            <div className="muted"><T>A field marked * must have a value, or the email is held back until it is filled in.</T></div></div>
          {scope === 'user' && <label className="field"><span><T>Your signature (added to your emails)</T></span><textarea className="input" rows={3} dir="auto" value={sig} onChange={(e) => setSig(e.target.value)} /></label>}
          <label className="field"><span><T>Default CC (people registered in your company, separated by commas)</T></span><input className="input" dir="ltr" value={cc} disabled={!canEditHere} onChange={(e) => setCc(e.target.value)} /></label>
          <div className="actions">
            <button className="button primary" disabled={busy || !canEditHere} onClick={save} data-testid="tpl-save"><T>Save</T></button>
            <button className="button" disabled={busy || !canEditHere || !(scope === 'company' ? d.company : d.yours)} onClick={reset} data-testid="tpl-reset"><T>Reset to default</T></button>
            {scope === 'company' && d.can_edit_company && <button className="button" disabled={busy} onClick={() => lock(!d.company?.locked)} data-testid="tpl-lock">{d.company?.locked ? tr('Unlock') : tr('Lock so nobody can override it')}</button>}
          </div>
          <div className="actions">
            <select className="input" value={job} onChange={(e) => setJob(e.target.value)} aria-label={tr('Preview with a job')}>
              <option value="">{tr('Preview with sample data')}</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.reference}</option>)}
            </select>
            <button className="button" onClick={show} data-testid="tpl-preview"><T>Preview</T></button>
          </div>
          {preview && (
            <div className="card-pad" dir={lang === 'ar' ? 'rtl' : 'ltr'} data-testid="tpl-preview-text">
              <b>{preview.subject}</b>
              <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{preview.body}</pre>
              {preview.empty.length > 0 && <p className="form-error" role="alert">{tr('A required field would be empty here:')} {preview.empty.join(', ')}</p>}
            </div>
          )}
          {msg && <p className="small" role="status">{msg}</p>}{err && <p className="form-error" role="alert">{err}</p>}
        </Card>
      )}
    </div>
  );
}
