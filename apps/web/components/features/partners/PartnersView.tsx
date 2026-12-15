'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { flagEmoji, MODES, MODE_META } from '@/lib/rfq';
import { KIND_WORDS, PARTNER_KINDS, splitEmails } from '@/lib/sourcing';
import type { CsvPreview, CsvResult, Partner, PartnerRoute } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';
import { DuplicateNote } from '@/components/features/customers/CustomersView';

/** One country (or port) of a route, as a flag, a code and the port code when there is one. */
function Place({ country, locode }: { country: string; locode: string | null }) {
  return <span className="lane-part"><span className="flag" aria-hidden>{flagEmoji(country)}</span><Latin>{locode ?? country}</Latin></span>;
}

function RouteLine({ r }: { r: PartnerRoute }) {
  return (
    <span className="chip" data-testid="route-chip">
      <Place country={r.origin_country} locode={r.origin_locode} /><Icon name="arrow" size={14} /><Place country={r.destination_country} locode={r.destination_locode} />
      <span className="muted">{r.mode ? <TD>{MODE_META[r.mode].label}</TD> : <T>Every mode</T>}</span>
    </span>
  );
}

export function PartnersView({ partners }: { partners: Partner[] }) {
  const tr = useTr();
  const router = useRouter();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const current = editing && editing !== 'new' ? partners.find((p) => p.id === editing) ?? null : null;

  async function toggle(p: Partner) {
    setErr(null);
    const r = await apiFetch(`/partners/${encodeURIComponent(p.id)}`, json('PATCH', { active: !p.active })).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }

  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="p-list">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <h2 id="p-list"><T>Your partners</T></h2>
          <button type="button" className="button primary" data-testid="partner-add" onClick={() => setEditing('new')}><Icon name="plus" /><T>Add a partner</T></button>
        </div>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        {partners.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No partner yet. Add one, or import a file below.</T></p> : (
          <div className="table-wrap">
            <table className="stack-table" aria-label={tr('Partners')} data-testid="partner-table">
              <thead><tr><th><T>Partner</T></th><th><T>Kind</T></th><th><T>Routes</T></th><th><T>Email addresses</T></th><th><T>Asked for prices</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
              <tbody>
                {partners.map((p) => (
                  <tr key={p.id} data-testid="partner-row" data-name={p.name}>
                    <td data-label={tr('Partner')}><b dir="auto">{p.name}</b>{p.contact_name && <div className="small muted" dir="auto">{p.contact_name}</div>}{(p.possible_duplicates ?? []).map((d) => <DuplicateNote key={d.id} path={`/partners/${p.id}/not-duplicate`} other={d} />)}</td>
                    <td data-label={tr('Kind')}>{KIND_WORDS[p.kind] ? <TD>{KIND_WORDS[p.kind]!}</TD> : p.kind}</td>
                    <td data-label={tr('Routes')}>
                      {p.routes.length === 0 ? <span className="muted"><T>No route yet</T></span> : (
                        <div className="chips">
                          {p.routes.slice(0, 3).map((r) => <RouteLine key={r.id} r={r} />)}
                          {p.routes.length > 3 && <span className="chip"><T vars={{ n: p.routes.length - 3 }}>{'{n} more'}</T></span>}
                        </div>
                      )}
                    </td>
                    <td data-label={tr('Email addresses')}>{p.emails.map((e) => <div key={e}><Latin>{e}</Latin></div>)}</td>
                    <td data-label={tr('Asked for prices')}>
                      <label className="switch-row" style={{ minBlockSize: 0 }}>
                        <span className="switch"><input type="checkbox" role="switch" name={`active-${p.name}`} checked={p.active} aria-label={tr('{name} is asked for prices', { name: p.name })} onChange={() => void toggle(p)} /><i /></span>
                        <span className="switch-text"><span>{p.active ? <T>On</T> : <T>Off</T>}</span></span>
                      </label>
                    </td>
                    <td className="action-col"><button type="button" className="button small" data-testid="partner-edit" onClick={() => setEditing(p.id)}><Icon name="edit" /><T>Edit</T></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing === 'new' && <PartnerForm key="new" onDone={(id) => { setEditing(id ?? null); router.refresh(); }} onCancel={() => setEditing(null)} />}
      {current && (
        <>
          <PartnerForm key={current.id} partner={current} onDone={() => router.refresh()} onCancel={() => setEditing(null)} />
          <Routes partner={current} />
        </>
      )}
      <ImportPanel />
    </div>
  );
}

/** Add a partner, or change one. The email box takes several addresses (spaces, commas or new lines). */
function PartnerForm({ partner, onDone, onCancel }: { partner?: Partner; onDone: (id?: string) => void; onCancel: () => void }) {
  const tr = useTr();
  const trd = useTrD();
  const [name, setName] = useState(partner?.name ?? '');
  const [emails, setEmails] = useState(partner?.emails.join('\n') ?? '');
  const [kind, setKind] = useState(partner?.kind ?? 'agent');
  const [language, setLanguage] = useState<'en' | 'ar'>(partner?.language ?? 'en');
  const [country, setCountry] = useState(partner?.country ?? '');
  const [contact, setContact] = useState(partner?.contact_name ?? '');
  const [notes, setNotes] = useState(partner?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const list = splitEmails(emails);
    if (!name.trim() || list.length === 0) return setMsg({ ok: false, text: tr('Give the partner a name and at least one email address.') });
    setBusy(true); setMsg(null);
    const body = { name: name.trim(), emails: list, kind, language, country: country.trim() ? country.trim().toUpperCase() : null, contact_name: contact.trim() || null, notes: notes.trim() || null };
    const r = await apiFetch(partner ? `/partners/${encodeURIComponent(partner.id)}` : '/partners', json(partner ? 'PATCH' : 'POST', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    const saved = (await r.json().catch(() => null)) as { id?: string } | null;
    setMsg({ ok: true, text: partner ? tr('Saved') : tr('Added. Now say which routes it covers.') });
    onDone(partner ? undefined : saved?.id);
  }

  return (
    <Card as="section" className="section-card" aria-labelledby="p-form" data-testid="partner-form">
      <h2 id="p-form">{partner ? <T>Change this partner</T> : <T>Add a partner</T>}</h2>
      <form className="form-stack" onSubmit={(e) => void save(e)} noValidate>
        <label className="field"><span><T>Name</T></span><input className="input" name="partnerName" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span><T>Email addresses for price requests</T></span>
          <textarea name="partnerEmails" dir="ltr" rows={3} value={emails} onChange={(e) => setEmails(e.target.value)} />
          <span className="hint-text"><T>One or more, separated by a space, a comma or a new line.</T></span></label>
        <div className="inline-form">
          <label className="field"><span><T>Kind</T></span>
            <select className="input" name="partnerKind" value={kind} onChange={(e) => setKind(e.target.value)}>
              {PARTNER_KINDS.map((k) => <option key={k} value={k}>{trd(KIND_WORDS[k]!)}</option>)}
            </select></label>
          <label className="field"><span><T>They write in</T></span>
            <select className="input" name="partnerLanguage" value={language} onChange={(e) => setLanguage(e.target.value === 'ar' ? 'ar' : 'en')}>
              <option value="en">{tr('English')}</option><option value="ar">{tr('العربية')}</option>
            </select></label>
          <label className="field"><span><T>Country (two letters, for example CN)</T></span><input className="input" name="partnerCountry" dir="ltr" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)} /></label>
        </div>
        <label className="field"><span><T>Contact person</T></span><input className="input" name="partnerContact" dir="auto" value={contact} onChange={(e) => setContact(e.target.value)} /></label>
        <label className="field"><span><T>Notes (only your team sees them)</T></span><textarea name="partnerNotes" dir="auto" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        <div className="save-row">
          <button type="submit" className="button primary" disabled={busy} data-testid="partner-save">{partner ? <T>Save</T> : <T>Add the partner</T>}</button>
          <button type="button" className="button" onClick={onCancel}>{partner ? <T>Close</T> : <T>Cancel</T>}</button>
          {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
        </div>
      </form>
    </Card>
  );
}

/** The routes of one partner: remove one, add one. A port code is optional: left empty, the route covers the whole country. */
function Routes({ partner }: { partner: Partner }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [mode, setMode] = useState('');
  const [oc, setOc] = useState('');
  const [op, setOp] = useState('');
  const [dc, setDc] = useState('');
  const [dp, setDp] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[A-Za-z]{2}$/.test(oc.trim()) || !/^[A-Za-z]{2}$/.test(dc.trim())) return setErr(tr('Give both countries as two letters, for example CN and QA.'));
    setBusy(true); setErr(null);
    const body = { mode: mode || null, origin_country: oc.trim().toUpperCase(), origin_locode: op.trim() ? op.trim().toUpperCase() : null, destination_country: dc.trim().toUpperCase(), destination_locode: dp.trim() ? dp.trim().toUpperCase() : null };
    const r = await apiFetch(`/partners/${encodeURIComponent(partner.id)}/routes`, json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    setOc(''); setOp(''); setDc(''); setDp(''); setMode('');
    router.refresh();
  }
  async function remove(id: string) {
    setErr(null);
    const r = await apiFetch(`/partners/routes/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }

  return (
    <Card as="section" className="section-card" aria-labelledby="p-routes" data-testid="partner-routes">
      <h2 id="p-routes"><T vars={{ name: partner.name }}>{'Routes of {name}'}</T></h2>
      <p className="lead"><T>Spot asks this partner when an RFQ goes from one of these places to another, by the way it moves. Leave a port code empty to cover the whole country.</T></p>
      {partner.routes.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No route yet</T></p> : (
        <ul className="plain-list">
          {partner.routes.map((r) => (
            <li key={r.id} className="row-wrap" data-testid="route-row">
              <RouteLine r={r} />
              <button type="button" className="button small danger" data-testid="route-remove" onClick={() => void remove(r.id)}><Icon name="x" size={16} /><T>Remove</T></button>
            </li>
          ))}
        </ul>
      )}
      <form className="form-stack" onSubmit={(e) => void add(e)} noValidate>
        <div className="inline-form">
          <label className="field"><span><T>How it moves</T></span>
            <select className="input" name="routeMode" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="">{tr('Every mode')}</option>
              {MODES.map((m) => <option key={m} value={m}>{trd(MODE_META[m].label)}</option>)}
            </select></label>
        </div>
        <div className="inline-form">
          <label className="field"><span><T>From country (two letters)</T></span><input className="input" name="routeFromCountry" dir="ltr" maxLength={2} value={oc} onChange={(e) => setOc(e.target.value)} /></label>
          <label className="field"><span><T>From port code (optional, for example CNSHA)</T></span><input className="input" name="routeFromPort" dir="ltr" maxLength={5} value={op} onChange={(e) => setOp(e.target.value)} /></label>
          <label className="field"><span><T>To country (two letters)</T></span><input className="input" name="routeToCountry" dir="ltr" maxLength={2} value={dc} onChange={(e) => setDc(e.target.value)} /></label>
          <label className="field"><span><T>To port code (optional, for example QAHMD)</T></span><input className="input" name="routeToPort" dir="ltr" maxLength={5} value={dp} onChange={(e) => setDp(e.target.value)} /></label>
        </div>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div><button type="submit" className="button primary" disabled={busy} data-testid="route-add"><Icon name="plus" /><T>Add the route</T></button></div>
      </form>
    </Card>
  );
}

/** Many partners at once from a spreadsheet saved as CSV: check the file first (nothing is written), then import. */
function ImportPanel() {
  const tr = useTr();
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [result, setResult] = useState<CsvResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fromFile, setFromFile] = useState(false); // a chosen file is read as it is: its raw text is not shown (nobody checks it there; "Check the file" lists any problem by line)

  async function choose(file: File | undefined) {
    if (!file) { setFromFile(false); setCsv(''); setPreview(null); setResult(null); return; }
    setFromFile(true); setCsv(await file.text()); setPreview(null); setResult(null); setErr(null);
  }
  async function post(path: string) {
    setBusy(true); setErr(null);
    const r = await apiFetch(path, json('POST', { csv })).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) { setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return null; }
    return r.json();
  }
  async function check() {
    setResult(null);
    const p = (await post('/partners/import/preview')) as CsvPreview | null;
    if (p) setPreview(p);
  }
  async function run() {
    const p = (await post('/partners/import')) as CsvResult | null;
    if (p) { setResult(p); setPreview(null); router.refresh(); }
  }

  return (
    <Card as="section" className="section-card" aria-labelledby="p-import" data-testid="partner-import">
      <h2 id="p-import"><T>Add many partners from a file</T></h2>
      <p className="lead"><T>Fill in a spreadsheet, save it as CSV, and choose it here. Spot checks it first and writes nothing until you press Import.</T></p>
      <p style={{ margin: 0 }}><a className="task-link" href="/api/proxy/partners/template" download="partners-template.csv" data-testid="partner-template"><Icon name="upload" size={18} /> <T>Download the template</T></a></p>
      <label className="field"><span><T>Choose the file</T></span><input className="input" type="file" name="partnerFile" accept=".csv,text/csv,text/plain" onChange={(e) => void choose(e.target.files?.[0])} /></label>
      {!fromFile && <label className="field"><span><T>Or paste the file here</T></span>
        <textarea name="partnerCsv" dir="ltr" rows={6} value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); setResult(null); }} /></label>}
      <div className="row-wrap">
        <button type="button" className="button" disabled={busy || !csv.trim()} data-testid="csv-check" onClick={() => void check()}><Icon name="search" /><T>Check the file</T></button>
        {preview && preview.rows > 0 && <button type="button" className="button primary" disabled={busy} data-testid="csv-import" onClick={() => void run()}><Icon name="check" /><T>Import</T></button>}
      </div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {preview && (
        <div className="stack" data-testid="csv-preview" role="status">
          <p style={{ margin: 0 }}><b><T vars={{ partners: preview.partners, rows: preview.rows }}>{'The file has {partners|partner} in {rows|row} that can be imported.'}</T></b></p>
          <Problems list={preview.problems} intro={tr('These lines have a problem. They will be left out; fix them in the file and check again to include them.')} />
        </div>
      )}
      {result && (
        <div className="stack" data-testid="csv-result" role="status">
          <p className="status-line ok" style={{ margin: 0 }}><Icon name="check" size={18} /><T vars={{ added: result.partners_added, updated: result.partners_updated, routes: result.routes_added, skipped: result.rows_skipped }}>{'Done. Partners added: {added}. Partners updated: {updated}. Routes added: {routes}. Rows left out: {skipped}.'}</T></p>
          <p className={result.hits ? 'notice' : 'muted'} style={{ margin: 0 }} data-testid="csv-screened"><T vars={{ n: result.screened ?? 0, m: result.hits ?? 0 }}>{'{n|partner} screened, {m} possible matches: open the review.'}</T>{' '}<Link href="/settings/sanctions" className="task-link"><T>Open the review</T></Link></p>
          <Problems list={result.problems} intro={tr('These lines were left out:')} />
        </div>
      )}
    </Card>
  );
}

function Problems({ list, intro }: { list: Array<{ line: number; message: string }>; intro: string }) {
  if (list.length === 0) return null;
  return (
    <div className="notice" data-testid="csv-problems">
      <p style={{ margin: '0 0 6px' }}><b>{intro}</b></p>
      <ul style={{ margin: 0, paddingInlineStart: 22 }}>{list.map((p, i) => <li key={i} data-line={p.line}><T vars={{ line: p.line }}>{'Line {line}:'}</T> <span dir="auto">{p.message}</span></li>)}</ul>
    </div>
  );
}
