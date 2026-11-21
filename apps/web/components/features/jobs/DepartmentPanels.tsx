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

const STATE: Record<string, [Tone, string]> = {
  missing: ['need', 'Missing'], received: ['wait', 'Received'], to_review: ['wait', 'To review'], problem: ['need', 'Problem'], complete: ['ok', 'In order'],
};

/**
 * The shipment file of a job. Operations owns it (document validation and follow-up); Customs works on the same file; Sales sees only
 * whether the customer relationship is at risk. Reading and checking the documents is the existing engine: this shows its result.
 */
export function FilePanel({ jobId, f }: { jobId: string; f: FileViewData }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  if (f.level === 'summary') {
    return (
      <Card className="card-pad">
        <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Documents and follow-up</h2>
        {!f.has_file ? <p className="secondary" style={{ margin: 0 }}>The shipment file is not open yet.</p> : (
          <>
            <p style={{ margin: '0 0 8px' }}>
              {f.at_risk ? <StatusPill tone="need">Customer at risk</StatusPill> : <StatusPill tone="ok">On track</StatusPill>}{' '}
              <span className="secondary">{f.received} of {f.total} required documents in{f.open_problems ? `, ${f.open_problems} open problem${f.open_problems === 1 ? '' : 's'}` : ''}.</span>
            </p>
            {f.risk_reasons.map((r) => <p key={r} className="small" style={{ margin: '0 0 4px', color: 'var(--danger)' }}>{r}</p>)}
            <p className="small muted" style={{ margin: 0 }}>Operations chases the documents{f.chases.sent ? ` (asked ${f.chases.sent} time${f.chases.sent === 1 ? '' : 's'})` : ''}. You only need to step in if the customer relationship is at risk.</p>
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
      {f.can_work && !canSend && f.messages.some((m) => m.status === 'draft') && <p className="notice" role="note" style={{ margin: 0 }}>{f.mailbox.connected ? 'Allow MARSA to send from your mailbox first.' : 'Connect your mailbox to send.'} <Link href="/account">Account → Your email</Link></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <Card className="card-pad">
        <div className="actions" style={{ justifyContent: 'space-between', marginBlockEnd: 8 }}>
          <h2 className="card-title" style={{ margin: 0 }}>Documents</h2>
          <span className="actions">
            {f.shipment_id && <Link className="button" href={`/shipments/${f.shipment_id}`}>Open the shipment file</Link>}
            {f.can_work && <button className="button" disabled={!!busy} onClick={() => call('check', `/jobs/${jobId}/file/check`)}>{busy === 'check' ? 'Checking…' : 'Check now'}</button>}
          </span>
        </div>
        {!s ? <p className="secondary" style={{ margin: 0 }}>The shipment file is not open yet.</p> : (
          <>
            <p className="secondary" style={{ marginBlockStart: 0 }}>
              {s.requiredKnown ? `${s.received} of ${s.total} required documents received.` : 'No document requirements are set for this lane, so nothing is called missing.'}
              {s.toReview ? ` ${s.toReview} to review.` : ''}{' '}MARSA reads each document, checks it against the others and raises problems; it checks again every minute and moves the job on when everything is in order.
            </p>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {s.documents.map((d) => { const [tone, label] = STATE[d.state] ?? ['neutral' as Tone, d.state]; return <li key={d.label} className="actions" style={{ justifyContent: 'space-between' }}><span>{d.label}</span><StatusPill tone={tone}>{label}</StatusPill></li>; })}
            </ul>
            {s.problems.length > 0 && (
              <>
                <h3 style={{ margin: '16px 0 6px', fontSize: 16 }}>Problems the check found ({s.problems.length})</h3>
                <ul style={{ margin: 0, paddingInlineStart: 20 }}>{s.problems.map((p) => <li key={p.id}>{p.title} <span className="small muted">({p.severity})</span></li>)}</ul>
                <p className="small muted" style={{ margin: '6px 0 0' }}>Fix them, ask the other party for a correction, or close them in the shipment file. Customs: if a mistake slipped through to the declaration, comment on it there.</p>
              </>
            )}
            {f.at_risk && f.risk_reasons.map((r) => <p key={r} className="small" style={{ margin: '8px 0 0', color: 'var(--danger)' }}>{r}</p>)}
          </>
        )}
      </Card>
      {f.messages.length > 0 && (
        <Card className="card-pad">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}>Follow-up messages</h2>
          <p className="secondary" style={{ marginBlockStart: 0 }}>Drafted for you. Read one, change it if you like, and send it with one click.</p>
          <MessageList messages={f.messages} canWork={f.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
        </Card>
      )}
    </div>
  );
}

const DEPT: Record<string, string> = { sales: 'Sales', operations: 'Operations', customs: 'Customs', transport: 'Transport', accounts: 'Accounts' };

/** The HS code and duty. Customs owns the code; Sales may enter a provisional one early; Operations flags a doubtful description; Accounts reads the duty. */
export function CustomsPanel({ jobId, c, d }: { jobId: string; c: CustomsViewData; d: Dict }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function post(path: string, body: unknown) {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  const l = c.lookup;
  return (
    <Card className="card-pad">
      <h2 className="card-title" style={{ marginBlockEnd: 8 }}>HS code and duty</h2>
      {c.hs_flag && <p className="notice" role="note" style={{ margin: '0 0 12px' }}><b>Flagged by Operations:</b> {c.hs_flag}</p>}
      {c.hs_code ? (
        <p style={{ margin: '0 0 8px' }}><span className="mono"><b>{c.hs_code}</b></span>{' '}
          <StatusPill tone={c.hs_status === 'confirmed' ? 'ok' : 'wait'}>{c.hs_status === 'confirmed' ? 'Confirmed by Customs' : `Provisional (${DEPT[c.hs_set_by ?? ''] ?? 'entered early'})`}</StatusPill></p>
      ) : <p className="secondary" style={{ marginBlockStart: 0 }}>No HS code yet.{c.commodity ? ` Cargo: ${c.commodity}.` : ''}</p>}
      {l?.status === 'unavailable' && <p className="small muted">{l.message}</p>}
      {l && l.status !== 'unavailable' && <TariffLine r={l} d={d} />}
      {l?.status === 'found' && l.is_prohibited && <p className="notice" role="alert" style={{ marginBlock: 8 }}>This tariff line is prohibited. Do not quote or book without Customs.</p>}
      {c.estimate && <p style={{ margin: '12px 0 0' }}><b>Duty estimate: {c.estimate.currency} {c.estimate.amount.toLocaleString('en-US')}</b> ({c.estimate.percent}% of {c.cargo_currency} {c.cargo_value?.toLocaleString('en-US')})<br /><span className="small muted">{c.estimate.note}</span></p>}
      {c.hs_code && !c.estimate && l?.status === 'found' && !l.is_prohibited && <p className="small muted" style={{ margin: '8px 0 0' }}>{l.duty_percent == null ? 'The tariff prints no percentage for this line.' : 'Add the cargo value to see a duty estimate.'}</p>}
      {c.hs_code && c.duty_message && <p className="small" data-testid="duty-message" style={{ margin: '8px 0 0' }}><b>Duty:</b> {c.duty_message}</p>}
      <div data-testid="customs-rules" style={{ marginBlockStart: 12 }}>
        <b>Required documents and permits</b>
        {c.rules.status === 'none'
          ? <p className="small" style={{ margin: '4px 0 0' }}><b data-testid="no-rule">{c.rules.message}</b>. <span className="muted">{c.rules.reason} They come only from the rules your company uploads (Customs rules).</span></p>
          : <>
              <p className="small" style={{ margin: '4px 0 0' }}>Documents: {c.rules.documents.join('; ') || '-'}<br />Permits: {c.rules.permits.join('; ') || '-'}{c.rules.notes.length ? <><br />Notes: {c.rules.notes.join(' / ')}</> : null}</p>
              <p className="small muted" style={{ margin: '2px 0 0' }}>From your upload: {c.rules.sources.map((s) => `${s.set} ${s.version}, line ${s.line}`).join('; ')} (code prefix {c.rules.hs_prefix}).</p>
            </>}
      </div>
      <div style={{ marginBlockStart: 12 }}>
        <b>Procedure</b>{' '}<span data-testid="regime-now">{c.regime ?? 'not recorded'}{c.regime === 'bonded' ? ` · ${c.bonded_warehouse ?? '-'} · until ${c.bonded_until ?? 'not recorded'}` : ''}</span>
        {c.can_regime && (
          <form className="form-stack" style={{ marginBlockStart: 8 }} onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const r = String(f.get('regime') ?? '');
            post(`/jobs/${jobId}/regime`, { regime: r || null, bonded_warehouse: String(f.get('warehouse') ?? '').trim() || null, bonded_until: String(f.get('until') ?? '').trim() || null });
          }}>
            <div className="grid-2" style={{ gap: 8 }}>
              <label className="field"><span>Customs procedure</span><select className="input" name="regime" defaultValue={c.regime ?? ''}><option value="">Not recorded</option><option value="clearance">Import clearance</option><option value="bonded">Bonded warehouse</option><option value="transit">Transit</option><option value="re_export">Re-export</option></select></label>
              <label className="field"><span>Bonded warehouse (if bonded)</span><input className="input" name="warehouse" defaultValue={c.bonded_warehouse ?? ''} /></label>
              <label className="field"><span>Bonded until (the date you were given)</span><input className="input" name="until" type="date" defaultValue={c.bonded_until ?? ''} /></label>
            </div>
            <div><button className="button" type="submit" disabled={busy}>Save the procedure</button></div>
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
            <label className="field"><span>{c.can_set === 'confirmed' ? 'Confirm the 12-digit tariff code' : 'Provisional tariff code (12 digits), for an early duty estimate'}</span><input className="input" name="code" defaultValue={c.hs_code ?? ''} placeholder="8708.99.00.0000" inputMode="numeric" /></label>
            <div className="grid-2" style={{ gap: 8 }}>
              <label className="field"><span>Cargo value</span><input className="input" name="value" type="number" min={0} step="any" defaultValue={c.cargo_value ?? ''} /></label>
              <label className="field"><span>Currency</span><input className="input" name="currency" maxLength={3} defaultValue={c.cargo_currency ?? 'USD'} /></label>
            </div>
          </div>
          <div><button className="button primary" type="submit" disabled={busy}>{c.can_set === 'confirmed' ? 'Confirm the code' : 'Save provisional code'}</button></div>
        </form>
      )}
      {c.can_flag && (
        <form className="form-stack" style={{ marginBlockStart: 14 }} onSubmit={(e) => { e.preventDefault(); post(`/jobs/${jobId}/hs-flag`, { note: String(new FormData(e.currentTarget).get('note') ?? '') }); }}>
          <label className="field"><span>Is the cargo description missing or doubtful? Tell Customs.</span><input className="input" name="note" maxLength={500} placeholder="For example: invoice only says “spare parts”" defaultValue={c.hs_flag ?? ''} /></label>
          <div><button className="button" type="submit" disabled={busy}>Flag it for Customs</button></div>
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
export function DeclarationPanel({ jobId, v }: { jobId: string; v: DeclarationViewData }) {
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
        <h2 className="card-title" style={{ margin: 0 }}>Customs declaration</h2>
        <span className="actions">
          {d && <StatusPill tone={DECL[d.status]![0]}>{DECL[d.status]![1]}</StatusPill>}
          {v.can_work && <button className="button" disabled={!!busy} onClick={() => call('check', `/jobs/${jobId}/declaration/check`)}>{busy === 'check' ? 'Checking…' : 'Check now'}</button>}
        </span>
      </div>
      {!d ? <p className="secondary" style={{ margin: 0 }}>The worksheet is prepared when the job reaches Customs.</p> : (
        <>
          <p className="secondary" style={{ marginBlockStart: 0 }}>MARSA assembles this from the shipment file and checks it every minute. It does not file anything: you file it in the customs system and record it below.</p>
          {d.missing.length > 0 && <div className="notice" role="note"><b>Still missing before it can be filed:</b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{d.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
          {d.warnings.length > 0 && <div className="notice info" role="note"><b>Check:</b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{d.warnings.map((m) => <li key={m}>{m}</li>)}</ul></div>}
          {v.worksheet && (
            <>
              <pre style={{ background: 'var(--chip-bg)', borderRadius: 'var(--r-button)', padding: 12, overflowX: 'auto', fontSize: 13, margin: '12px 0' }}>{v.worksheet}</pre>
              <button className="button" onClick={async () => { await navigator.clipboard.writeText(v.worksheet!); setCopied(true); }}>{copied ? 'Copied' : 'Copy the worksheet'}</button>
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
            }}>Download the declaration pack</button>
            {v.can_work && (d.status === 'draft' || d.status === 'ready') && (
              <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Kind
                <select className="input" name="kind" data-testid="decl-kind" value={d.kind ?? 'import'} onChange={(e) => call('kind', `/jobs/${jobId}/declaration/kind`, { kind: e.target.value })}>
                  <option value="import">Import clearance</option><option value="export">Export clearance</option><option value="bonded_entry">Bonded entry</option><option value="bonded_release">Bonded release</option><option value="transit">Transit</option><option value="re_export">Re-export</option>
                </select>
              </label>
            )}
          </div>
          <p className="small muted" style={{ margin: '6px 0 0' }}>The pack is for the declarant to enter in the customs system by hand. MARSA submits nothing.</p>
          {pack && <pre data-testid="pack-text" style={{ background: 'var(--chip-bg)', borderRadius: 'var(--r-button)', padding: 12, overflowX: 'auto', fontSize: 13, margin: '8px 0' }}>{pack}</pre>}
          {d.declaration_no && <p style={{ margin: '12px 0 0' }}>Declaration number: <b className="mono">{d.declaration_no}</b></p>}
          {d.inspection_note && <p style={{ margin: '8px 0 0' }}>Customs query: {d.inspection_note}</p>}
          {d.duty_amount != null && <p style={{ margin: '8px 0 0' }}>Duty paid: <b>{d.duty_currency} {d.duty_amount.toLocaleString('en-US')}</b>{d.receipt_ref ? ` (receipt ${d.receipt_ref})` : ''}</p>}
          {v.can_work && (
            <div className="form-stack" style={{ marginBlockStart: 14, borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 14 }}>
              {(d.status === 'draft' || d.status === 'ready') && (
                <form className="form-stack" onSubmit={form((f) => call('filed', `/jobs/${jobId}/declaration/filed`, { declaration_no: String(f.get('no') ?? ''), acknowledge_missing: know }))}>
                  <label className="field"><span>You filed it. The declaration number the customs system gave you</span><input className="input" name="no" /></label>
                  {d.missing.length > 0 && <label className="check-row"><input type="checkbox" checked={know} onChange={(e) => setKnow(e.target.checked)} />I know the worksheet is incomplete</label>}
                  <div><button className="button primary" type="submit" disabled={!!busy}>Record that it was filed</button></div>
                </form>
              )}
              {(d.status === 'submitted' || d.status === 'inspection') && (
                <>
                  <form className="form-stack" onSubmit={form((f) => call('insp', `/jobs/${jobId}/declaration/inspection`, { note: String(f.get('note') ?? '') }))}>
                    <label className="field"><span>Customs asked a question or wants to inspect</span><input className="input" name="note" /></label>
                    <div><button className="button" type="submit" disabled={!!busy}>Record the query</button></div>
                  </form>
                  <form className="form-stack" onSubmit={form((f) => call('duty', `/jobs/${jobId}/declaration/duty-paid`, { amount: Number(f.get('amount')), currency: String(f.get('currency') ?? ''), receipt_ref: String(f.get('receipt') ?? '') || null }))}>
                    <div className="grid-2">
                      <label className="field"><span>Duty paid (0 if none)</span><input className="input" name="amount" type="number" min={0} step="any" required /></label>
                      <div className="grid-2" style={{ gap: 8 }}>
                        <label className="field"><span>Currency</span><input className="input" name="currency" maxLength={3} defaultValue={d.duty_currency ?? 'QAR'} /></label>
                        <label className="field"><span>Receipt no.</span><input className="input" name="receipt" /></label>
                      </div>
                    </div>
                    <div><button className="button primary" type="submit" disabled={!!busy}>Record the duty as paid</button></div>
                  </form>
                </>
              )}
              {d.status === 'duty_paid' && <div><button className="button primary" disabled={!!busy} onClick={() => call('rel', `/jobs/${jobId}/declaration/released`)}>Customs released the cargo</button></div>}
            </div>
          )}
        </>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '8px 0 0' }}>{err}</p>}
    </Card>
  );
}
