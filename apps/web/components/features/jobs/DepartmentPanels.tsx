'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { Dict } from '@/lib/i18n';
import type { CustomsViewData, DeclarationViewData, FileViewData } from '@/lib/types';
import { Card, StatusPill, type Tone } from '@/components/ui';
import { TariffLine } from '@/components/features/shipment/TariffLine';
import { MessageList } from '@/components/features/jobs/SalesPanel';
import { T, TD, useTr } from '@/components/T';
import { formatHs } from '@/lib/words';

const STATE: Record<string, [Tone, string]> = {
  missing: ['need', 'Missing'], received: ['wait', 'Received'], to_review: ['wait', 'To review'], problem: ['need', 'Problem'], complete: ['ok', 'In order'],
};

/**
 * The shipment file of a job. Operations owns it (document validation and follow-up); Customs works on the same file; Sales sees only
 * whether the customer relationship is at risk. Reading and checking the documents is the existing engine: this shows its result.
 */
/** `embedded`: shown as the Documents step of the job, which opens the shipment file right below it, so the button to the file and the list of required documents (the file lists them) are left out. */
export function FilePanel({ jobId, f, embedded = false }: { jobId: string; f: FileViewData; embedded?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  if (f.level === 'summary') {
    return (
      <Card className="card-pad">
        <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Documents and follow-up</T></h2>
        {!f.has_file ? <p className="secondary" style={{ margin: 0 }}><T>The shipment file is not open yet.</T></p> : (
          <>
            <p style={{ margin: '0 0 8px' }}>
              {f.at_risk ? <StatusPill tone="need"><T>Customer at risk</T></StatusPill> : <StatusPill tone="ok"><T>On track</T></StatusPill>}{' '}
              <span className="secondary">{f.received} <T>of</T> {f.total} <T>required documents in</T>{f.open_problems ? tr(', {open_problems} open problem{v1}', { open_problems: f.open_problems, v1: f.open_problems === 1 ? '' : 's' }) : ''}.</span>
            </p>
            {f.risk_reasons.map((r) => <p key={r} className="small" style={{ margin: '0 0 4px', color: 'var(--danger)' }}>{r}</p>)}
            <p className="small muted" style={{ margin: 0 }}><T>Operations chases the documents</T>{f.chases.sent ? tr(' (asked {sent} time{v1})', { sent: f.chases.sent, v1: f.chases.sent === 1 ? '' : 's' }) : ''}<T>. You only need to step in if the customer relationship is at risk.</T></p>
          </>
        )}
      </Card>
    );
  }

  async function call(key: string, path: string, body?: unknown, method = 'POST') {
    setBusy(key);
    setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(null);
    if (!r.ok) { setErr(await errorText(r)); router.refresh(); return null; }
    router.refresh();
    return r.json().catch(() => ({}));
  }
  const s = f.signals;
  const canSend = f.mailbox.connected && f.mailbox.can_send;
  return (
    <div className="stack">
      {f.can_work && !canSend && f.messages.some((m) => m.status === 'draft') && <p className="notice" role="note" style={{ margin: 0 }}>{f.mailbox.connected ? tr('Allow MARSA to send from your mailbox first.') : tr('Connect your mailbox to send.')} <Link href="/account"><T>Account → Your email</T></Link></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <Card className="card-pad">
        <div className="actions" style={{ justifyContent: 'space-between', marginBlockEnd: 8 }}>
          {!embedded ? <h2 className="card-title" style={{ margin: 0 }}><T>Documents</T></h2> : <span />}
          <span className="actions">
            {f.shipment_id && !embedded && <Link className="button" href={`/shipments/${f.shipment_id}`}><T>Open the shipment file</T></Link>}
            {f.can_work && <button className="button" disabled={!!busy} onClick={() => call('check', `/jobs/${jobId}/file/check`)}>{busy === 'check' ? tr('Checking…') : embedded ? tr('Check again') : tr('Check now')}</button>}
          </span>
        </div>
        {!s ? <p className="secondary" style={{ margin: 0 }}><T>The shipment file is not open yet.</T></p> : (
          <>
            {!embedded && <p className="secondary" style={{ marginBlockStart: 0 }}>
              {s.requiredKnown ? tr('{received} of {total} required documents received.', { received: s.received, total: s.total }) : tr('No document requirements are set for this lane, so nothing is called missing.')}
              {s.toReview ? tr(' {toReview} to review.', { toReview: s.toReview }) : ''}{' '}<T>MARSA reads each document, checks it against the others and raises problems; it checks again every minute and moves the job on when everything is in order.</T>
            </p>}
            {!embedded && <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {s.documents.map((d) => { const [tone, label] = STATE[d.state] ?? ['neutral' as Tone, d.state]; return <li key={d.label} className="actions" style={{ justifyContent: 'space-between' }}><span>{d.label}</span><StatusPill tone={tone}>{label}</StatusPill></li>; })}
            </ul>}
            {f.mismatches.length > 0 && (
              <div className="notice" role="note" style={{ margin: '12px 0 0' }}>
                <b><T>The documents do not match this job.</T></b> <T>Check that they are the right ones before the file is called in order:</T>
                <ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{f.mismatches.map((m) => <li key={m.field}><b><TD>{m.label}</TD></b>: <T>the documents say</T> {m.documents}<T>, the job says</T> {m.job}</li>)}</ul>
              </div>
            )}
            {!embedded && s.problems.length > 0 && (
              <>
                <h3 style={{ margin: '16px 0 6px', fontSize: 16 }}><T>Problems the check found (</T>{s.problems.length})</h3>
                <ul style={{ margin: 0, paddingInlineStart: 20 }}>{s.problems.map((p) => <li key={p.id}>{p.title} <span className="small muted">({p.severity})</span></li>)}</ul>
                <p className="small muted" style={{ margin: '6px 0 0' }}><T>Fix them, ask the other party for a correction, or close them in the shipment file. Customs: if a mistake slipped through to the declaration, comment on it there.</T></p>
              </>
            )}
            {f.at_risk && f.risk_reasons.map((r) => <p key={r} className="small" style={{ margin: '8px 0 0', color: 'var(--danger)' }}>{r}</p>)}
          </>
        )}
      </Card>
      {f.messages.length > 0 && (
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Follow-up messages</T></h2>
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>Drafted for you. Read one, change it if you like, and send it with one click.</T></p>
          <MessageList messages={f.messages} canWork={f.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
        </Card>
      )}
    </div>
  );
}

const DEPT: Record<string, string> = { sales: 'Sales', operations: 'Operations', customs: 'Customs', transport: 'Transport', accounts: 'Accounts' };

/** The HS code and duty. Customs owns the code; Sales may enter a provisional one early; Operations flags a doubtful description; Accounts reads the duty. */
export function CustomsPanel({ jobId, c, d }: { jobId: string; c: CustomsViewData; d: Dict }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function post(path: string, body: unknown, method = 'POST') {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  const l = c.lookup;
  return (
    <Card className="card-pad">
      <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>HS code and duty</T></h2>
      {c.hs_flag && <p className="notice" role="note" style={{ margin: '0 0 12px' }}><b><T>Flagged by Operations:</T></b> {c.hs_flag}</p>}
      {c.hs_code ? (
        <p style={{ margin: '0 0 8px' }}><span className="mono"><b>{formatHs(c.hs_code)}</b></span>{' '}
          <StatusPill tone={c.hs_status === 'confirmed' ? 'ok' : 'wait'}>{c.hs_status === 'confirmed' ? tr('Confirmed by Customs') : tr('Provisional ({v0})', { v0: DEPT[c.hs_set_by ?? ''] ?? 'entered early' })}</StatusPill></p>
      ) : <p className="secondary" style={{ marginBlockStart: 0 }}><T>No HS code yet.</T>{c.commodity ? tr(' Cargo: {commodity}.', { commodity: c.commodity }) : ''}</p>}
      {l?.status === 'unavailable' && <p className="small muted">{l.message}</p>}
      {l && l.status !== 'unavailable' && <TariffLine r={l} d={d} />}
      {l?.status === 'found' && l.is_prohibited && <p className="notice" role="alert" style={{ marginBlock: 8 }}><T>This tariff line is prohibited. Do not quote or book without Customs.</T></p>}
      {c.estimate && <p style={{ margin: '12px 0 0' }}><b><T>Duty estimate:</T> {c.estimate.currency} {c.estimate.amount.toLocaleString('en-US')}</b> ({c.estimate.percent}<T>% of</T> {c.cargo_currency} {c.cargo_value?.toLocaleString('en-US')})<br /><span className="small muted">{c.estimate.note}</span></p>}
      {c.hs_code && !c.estimate && l?.status === 'found' && !l.is_prohibited && <p className="small muted" style={{ margin: '8px 0 0' }}>{l.duty_percent == null ? tr('The tariff prints no percentage for this line.') : tr('Add the cargo value to see a duty estimate.')}</p>}
      {c.hs_code && c.duty_message && <p className="small" data-testid="duty-message" style={{ margin: '8px 0 0' }}><b><T>Duty:</T></b> {c.duty_message}</p>}
      <div data-testid="customs-rules" style={{ marginBlockStart: 12 }}>
        <b><T>Required documents and permits</T></b>
        {c.rules.status === 'none'
          ? <p className="small" style={{ margin: '4px 0 0' }}><b data-testid="no-rule">{c.rules.message}</b>. <span className="muted">{c.rules.reason} <T>They come only from the rules your company uploads (Customs rules).</T></span></p>
          : <>
              <p className="small" style={{ margin: '4px 0 0' }}><T>Documents:</T> {c.rules.documents.join('; ') || '-'}<br /><T>Permits:</T> {c.rules.permits.join('; ') || '-'}{c.rules.notes.length ? <><br /><T>Notes:</T> {c.rules.notes.join(' / ')}</> : null}</p>
              <p className="small muted" style={{ margin: '2px 0 0' }}><T>From your upload:</T> {c.rules.sources.map((s) => `${s.set} ${s.version}, line ${s.line}`).join('; ')} <T>(code prefix</T> {c.rules.hs_prefix}).</p>
            </>}
      </div>
      <div style={{ marginBlockStart: 12 }} data-testid="duty-paid-at">
        <b><T>Where the duty is paid</T></b>{' '}<span data-testid="duty-paid-at-now">{c.duty_paid_at === 'destination' ? tr('At the destination') : c.duty_paid_at === 'first_gcc_entry' ? tr('At the first entry into the customs bloc') : tr('Not recorded: an import declaration is not ready without it')}</span>
        {c.can_regime && (
          <select className="input" style={{ marginInlineStart: 8, inlineSize: 'auto' }} aria-label={tr('Where the duty is paid')} data-testid="duty-paid-at-select" value={c.duty_paid_at ?? ''} disabled={busy}
            onChange={(e) => { void post(`/jobs/${jobId}/duty-paid-at`, { value: e.target.value || null }, 'PUT'); }}>
            <option value="">{tr('Not recorded')}</option><option value="first_gcc_entry">{tr('At the first entry into the customs bloc')}</option><option value="destination">{tr('At the destination')}</option>
          </select>
        )}
      </div>
      <div style={{ marginBlockStart: 12 }}>
        <b><T>Procedure</T></b>{' '}{c.through_country && <span className="chip" data-testid="through-country"><T>Passing through, not imported</T></span>}{' '}<span data-testid="regime-now">{c.regime ?? tr('not recorded')}{c.regime === 'bonded' ? tr(' · {v0} · until {v1}', { v0: c.bonded_warehouse ?? '-', v1: c.bonded_until ?? 'not recorded' }) : ''}</span>
        {c.can_regime && (
          <form className="form-stack" style={{ marginBlockStart: 8 }} onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const r = String(f.get('regime') ?? '');
            post(`/jobs/${jobId}/regime`, { regime: r || null, bonded_warehouse: String(f.get('warehouse') ?? '').trim() || null, bonded_until: String(f.get('until') ?? '').trim() || null, through_country: f.get('through') === 'on' });
          }}>
            <div className="grid-2" style={{ gap: 8 }}>
              <label className="field"><span><T>Customs procedure</T></span><select className="input" name="regime" defaultValue={c.regime ?? ''}><option value=""><T>Not recorded</T></option><option value="clearance"><T>Import clearance</T></option><option value="bonded"><T>Bonded warehouse</T></option><option value="transit"><T>Transit</T></option><option value="re_export"><T>Re-export</T></option></select></label>
              <label className="field"><span><T>Bonded warehouse (if bonded)</T></span><input className="input" name="warehouse" defaultValue={c.bonded_warehouse ?? ''} /></label>
              <label className="field"><span><T>Bonded until (the date you were given)</T></span><input className="input" name="until" type="date" defaultValue={c.bonded_until ?? ''} /></label>
            </div>
            <label className="field" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><input type="checkbox" name="through" defaultChecked={c.through_country} /><span><T>The cargo only passes through this country (transshipment or transit): it is not an import into it</T></span></label>
            <div><button className="button" type="submit" disabled={busy}><T>Save the procedure</T></button></div>
          </form>
        )}
      </div>
      {c.can_set && (
        <form className="form-stack" style={{ marginBlockStart: 14 }} onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const v = String(f.get('value') ?? '').trim();
          post(`/jobs/${jobId}/hs-code`, { code: String(f.get('code') ?? ''), cargo_value: v ? Number(v) : null, cargo_currency: String(f.get('currency') ?? '').trim() || null });
        }}>
          <div className="grid-2">
            <label className="field"><span>{c.can_set === 'confirmed' ? tr('Confirm the tariff code') : tr('Provisional tariff code, for an early duty estimate')}</span><input className="input" name="code" defaultValue={c.hs_code ?? ''} placeholder="8708.99.00.0000" inputMode="numeric" /></label>
            <div className="grid-2" style={{ gap: 8 }}>
              <label className="field"><span><T>Cargo value</T></span><input className="input" name="value" type="number" min={0} step="any" defaultValue={c.cargo_value ?? ''} /></label>
              <label className="field"><span><T>Currency</T></span><input className="input" name="currency" maxLength={3} defaultValue={c.cargo_currency ?? 'USD'} /></label>
            </div>
          </div>
          <div><button className="button primary" type="submit" disabled={busy}>{c.can_set === 'confirmed' ? tr('Confirm the code') : tr('Save provisional code')}</button></div>
        </form>
      )}
      {c.can_flag && (
        <form className="form-stack" style={{ marginBlockStart: 14 }} onSubmit={(e) => { e.preventDefault(); post(`/jobs/${jobId}/hs-flag`, { note: String(new FormData(e.currentTarget).get('note') ?? '') }); }}>
          <label className="field"><span><T>Is the cargo description missing or doubtful? Tell Customs.</T></span><input className="input" name="note" maxLength={500} placeholder={tr('For example: invoice only says “spare parts”')} defaultValue={c.hs_flag ?? ''} /></label>
          <div><button className="button" type="submit" disabled={busy}><T>Flag it for Customs</T></button></div>
        </form>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </Card>
  );
}

const DECL: Record<string, [Tone, string]> = {
  draft: ['need', 'Not ready'], ready: ['ok', 'Ready to file'], submitted: ['wait', 'Filed'], inspection: ['need', 'Customs query'], duty_paid: ['wait', 'Duty paid'], released: ['ok', 'Released'],
};

/**
 * The customs declaration worksheet. MARSA prepares it from the shipment file and the HS code and says what is missing; a person files it in
 * the customs system and records here what happened (declaration number, a customs query, duty paid, release). MARSA files nothing.
 */
export function DeclarationPanel({ jobId, v, canFile = true }: { jobId: string; v: DeclarationViewData; canFile?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [know, setKnow] = useState(false);
  const [pack, setPack] = useState<string | null>(null);
  const d = v.declaration;
  async function call(key: string, path: string, body?: unknown) {
    setBusy(key);
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  const form = (fn: (f: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); fn(new FormData(e.currentTarget)); };
  return (
    <Card className="card-pad">
      <div className="actions" style={{ justifyContent: 'space-between', marginBlockEnd: 8 }}>
        <h2 className="card-title" style={{ margin: 0 }}><T>Customs declaration</T></h2>
        <span className="actions">
          {d && <StatusPill tone={DECL[d.status]![0]}>{DECL[d.status]![1]}</StatusPill>}
          {v.can_work && <button className="button" disabled={!!busy} onClick={() => call('check', `/jobs/${jobId}/declaration/check`)}>{busy === 'check' ? tr('Checking…') : tr('Check now')}</button>}
        </span>
      </div>
      {!d ? <p className="secondary" style={{ margin: 0 }}><T>The worksheet is prepared when the job reaches Customs.</T></p> : (
        <>
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>MARSA assembles this from the shipment file and checks it every minute. It does not file anything: you file it in the customs system and record it below.</T></p>
          {d.missing.length > 0 && <div className="notice" role="note"><b><T>Still missing before it can be filed:</T></b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{d.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
          {d.warnings.length > 0 && <div className="notice info" role="note"><b><T>Check:</T></b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{d.warnings.map((m) => <li key={m}>{m}</li>)}</ul></div>}
          {v.worksheet && (
            <>
              <pre style={{ background: 'var(--chip-bg)', borderRadius: 'var(--r-button)', padding: 12, overflowX: 'auto', fontSize: 13, margin: '12px 0' }}>{v.worksheet}</pre>
              <button className="button" onClick={async () => { await navigator.clipboard.writeText(v.worksheet!); setCopied(true); }}>{copied ? tr('Copied') : tr('Copy the worksheet')}</button>
            </>
          )}
          <div className="actions" style={{ marginBlockStart: 12, flexWrap: 'wrap' }}>
            <button className="button" data-testid="download-pack" disabled={!!busy} onClick={async () => {
              setBusy('pack'); setErr(null);
              const r = await apiFetch(`/jobs/${jobId}/declaration/pack`);
              setBusy(null);
              if (!r.ok) return setErr(await errorText(r));
              const pack = (await r.json()) as { filename: string; text: string; csv: string };
              setPack(pack.text);
              for (const [name, body, type] of [[pack.filename, pack.text, 'text/plain'], [pack.filename.replace(/\.txt$/, '.csv'), pack.csv, 'text/csv']] as const) {
                const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type })); a.download = name; a.click();
              }
            }}><T>Download the declaration pack</T></button>
            {v.can_work && (d.status === 'draft' || d.status === 'ready') && (
              <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><T>Kind</T>
                <select className="input" name="kind" data-testid="decl-kind" value={d.kind ?? 'import'} onChange={(e) => call('kind', `/jobs/${jobId}/declaration/kind`, { kind: e.target.value })}>
                  <option value="import"><T>Import clearance</T></option><option value="export"><T>Export clearance</T></option><option value="bonded_entry"><T>Bonded entry</T></option><option value="bonded_release"><T>Bonded release</T></option><option value="transit"><T>Transit</T></option><option value="re_export"><T>Re-export</T></option>
                </select>
              </label>
            )}
          </div>
          <p className="small muted" style={{ margin: '6px 0 0' }}><T>The pack is for the declarant to enter in the customs system by hand. MARSA submits nothing.</T></p>
          {pack && <pre data-testid="pack-text" style={{ background: 'var(--chip-bg)', borderRadius: 'var(--r-button)', padding: 12, overflowX: 'auto', fontSize: 13, margin: '8px 0' }}>{pack}</pre>}
          {d.declaration_no && <p style={{ margin: '12px 0 0' }}><T>Declaration number:</T> <b className="mono">{d.declaration_no}</b></p>}
          {d.inspection_note && <p style={{ margin: '8px 0 0' }}><T>Customs query:</T> {d.inspection_note}</p>}
          {d.duty_amount != null && <p style={{ margin: '8px 0 0' }}><T>Duty paid:</T> <b>{d.duty_currency} {d.duty_amount.toLocaleString('en-US')}</b>{d.receipt_ref ? tr(' (receipt {receipt_ref})', { receipt_ref: d.receipt_ref }) : ''}</p>}
          {v.can_work && (
            <div className="form-stack" style={{ marginBlockStart: 14, borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 14 }}>
              {(d.status === 'draft' || d.status === 'ready') && !canFile && (
                <p className="notice" role="note" style={{ margin: 0 }}><T>Only a customs declarant can record that the declaration was filed. Ask one, or ask the Owner to tick “Can record declarations as filed” for you in Team.</T></p>
              )}
              {(d.status === 'draft' || d.status === 'ready') && canFile && (
                <form className="form-stack" onSubmit={form((f) => call('filed', `/jobs/${jobId}/declaration/filed`, { declaration_no: String(f.get('no') ?? ''), acknowledge_missing: know }))}>
                  <label className="field"><span><T>You filed it. The declaration number the customs system gave you</T></span><input className="input" name="no" /></label>
                  {d.missing.length > 0 && <label className="check-row"><input type="checkbox" checked={know} onChange={(e) => setKnow(e.target.checked)} /><T>I know the worksheet is incomplete</T></label>}
                  <div><button className="button primary" type="submit" disabled={!!busy}><T>Record that it was filed</T></button></div>
                </form>
              )}
              {(d.status === 'submitted' || d.status === 'inspection') && (
                <>
                  <form className="form-stack" onSubmit={form((f) => call('insp', `/jobs/${jobId}/declaration/inspection`, { note: String(f.get('note') ?? '') }))}>
                    <label className="field"><span><T>Customs asked a question or wants to inspect</T></span><input className="input" name="note" /></label>
                    <div><button className="button" type="submit" disabled={!!busy}><T>Record the query</T></button></div>
                  </form>
                  <form className="form-stack" onSubmit={form((f) => call('duty', `/jobs/${jobId}/declaration/duty-paid`, { amount: Number(f.get('amount')), currency: String(f.get('currency') ?? ''), receipt_ref: String(f.get('receipt') ?? '') || null, vat_amount: String(f.get('vat') ?? '').trim() === '' ? null : Number(f.get('vat')) }))}>
                    <div className="grid-2">
                      <label className="field"><span><T>Duty paid (0 if none)</T></span><input className="input" name="amount" type="number" min={0} step="any" required /></label>
                      <div className="grid-2" style={{ gap: 8 }}>
                        <label className="field"><span><T>Currency</T></span><input className="input" name="currency" maxLength={3} defaultValue={d.duty_currency ?? 'QAR'} /></label>
                        <label className="field"><span><T>Import VAT paid (if any)</T></span><input className="input" name="vat" inputMode="decimal" dir="ltr" /></label>
                        <label className="field"><span><T>Receipt no.</T></span><input className="input" name="receipt" /></label>
                      </div>
                    </div>
                    <div><button className="button primary" type="submit" disabled={!!busy}><T>Record the duty as paid</T></button></div>
                  </form>
                </>
              )}
              {d.status === 'duty_paid' && <div><button className="button primary" disabled={!!busy} onClick={() => call('rel', `/jobs/${jobId}/declaration/released`)}><T>Customs released the cargo</T></button></div>}
            </div>
          )}
        </>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </Card>
  );
}
