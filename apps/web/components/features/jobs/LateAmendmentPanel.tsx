'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { LateAmendmentData } from '@/lib/types';
import { MessageList } from '@/components/features/jobs/SalesPanel';
import { Card, StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

const FIELD: Record<string, string> = {
  consignee_name: 'Consignee', notify_party: 'Notify party', shipper_name: 'Shipper', vgm_kg: 'VGM', origin_port: 'Port of loading', destination_port: 'Port of discharge', origin_country: 'Origin country',
  destination_country: 'Destination country', mode: 'FCL or LCL', commodity: 'Cargo', container_type: 'Container type', container_count: 'Containers', weight_kg: 'Weight', volume_cbm: 'Volume',
  incoterm: 'Incoterm', ready_date: 'Cargo ready', required_by: 'Needed by',
};
const shown = (f: string, v: unknown) => (v == null || v === '' ? 'not on file' : f === 'weight_kg' || f === 'vgm_kg' ? `${Number(v).toLocaleString('en-US')} kg` : f === 'volume_cbm' ? `${v} cbm` : String(v));
const TONE = { before_si: 'ok', after_cutoff: 'need', bl_issued: 'need', declaration_filed: 'need' } as const;
const when = (s: string) => s.replace('T', ' ');

/**
 * A change the customer asked for after the job left Sales. The same change costs differently depending on how far the job has gone (nothing, a missed
 * vessel, a B/L fee, a customs penalty), so this shows what it touches, the next cut-off and a drafted message to the carrier. Nothing applies by itself:
 * "Update our record" changes MARSA's record only; the B/L and the declaration are amended with the carrier and customs.
 */
export function LateAmendmentPanel({ jobId, d }: { jobId: string; d: LateAmendmentData }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const p = d.proposal;
  if (!p) return null;
  async function call(key: string, path: string, body?: unknown, method = 'POST') {
    setBusy(key); setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(null);
    if (!r.ok) { setErr(await errorText(r)); router.refresh(); return null; }
    router.refresh();
    return r.json().catch(() => ({}));
  }
  const canSend = !!d.mailbox?.connected && !!d.mailbox?.can_send;
  return (
    <Card className="card-pad" id="late-change">
      <h2 className="card-title" style={{ marginBlockEnd: 6 }}><T>The customer asks for a change</T> <StatusPill tone={TONE[p.level]}>{p.label}</StatusPill></h2>
      <p style={{ margin: '0 0 4px' }}><b>{p.consequence}</b> {p.cost}.</p>
      {p.why.length > 0 && <p className="small muted" style={{ marginBlockStart: 0 }}>{p.why.join('; ')}.</p>}
      <p className="small muted" style={{ marginBlockStart: 0 }}><T>From</T> {p.from}, {fmtInZone(p.at)}<T>. Nothing has been changed.</T></p>
      {err && <p className="form-error" role="alert">{err}</p>}

      <div className="table-wrap"><table>
        <thead><tr><th><T>Detail</T></th><th><T>We have</T></th><th><T>They want</T></th></tr></thead>
        <tbody>{Object.entries(p.changes).map(([f, c]) => <tr key={f}><td>{FIELD[f] ?? f}</td><td>{shown(f, c.from)}</td><td><b>{shown(f, c.to)}</b></td></tr>)}</tbody>
      </table></div>

      <h3 style={{ fontSize: 16, marginBlock: '16px 6px' }}><T>Documents affected</T></h3>
      <div className="table-wrap"><table>
        <thead><tr><th><T>Document</T></th><th><T>On the file</T></th><th><T>What it needs</T></th></tr></thead>
        <tbody>{p.documents.map((x) => <tr key={x.type}><td>{x.label}</td><td>{x.on_file ? tr('Yes') : <span className="muted"><T>Not yet</T></span>}</td><td>{x.action}</td></tr>)}</tbody>
      </table></div>

      <h3 style={{ fontSize: 16, marginBlock: '16px 6px' }}><T>Cut-offs</T>{p.cutoffs.source !== 'none' && <span className="small muted"> · {p.cutoffs.source}{p.cutoffs.note ? ` · ${p.cutoffs.note}` : ''}</span>}</h3>
      {p.cutoff_list.length ? (
        <ul className="small" style={{ marginBlockStart: 0 }}>{p.cutoff_list.map((c) => <li key={c.key}>{c.name}: {when(c.at)} {c.passed ? <b><T>(passed)</T></b> : p.next_cutoff?.name === c.name ? <b><T>(next)</T></b> : null}</li>)}</ul>
      ) : <p className="notice" role="note" style={{ margin: 0 }}><T>No cut-off is recorded for this booking. Confirm them with the carrier, and enter them below.</T></p>}
      {d.can_work && !editing && <button className="button" type="button" onClick={() => setEditing(true)}>{p.cutoff_list.length ? tr('Correct the cut-offs') : tr('Enter the cut-offs')}</button>}
      {d.can_work && editing && (
        <form className="actions" style={{ alignItems: 'end' }} onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const g = (k: string) => String(f.get(k) ?? '') || null;
          if (await call('cut', `/jobs/${jobId}/cutoffs`, { si: g('si'), vgm: g('vgm'), cargo: g('cargo') })) setEditing(false);
        }}>
          {(['si', 'vgm', 'cargo'] as const).map((k) => <label key={k} className="field" style={{ margin: 0 }}><span className="small">{k === 'si' ? tr('SI cut-off') : k === 'vgm' ? tr('VGM cut-off') : tr('Cargo cut-off')}</span><input className="input" type="datetime-local" name={k} defaultValue={p.cutoffs[k] ?? ''} /></label>)}
          <button className="button primary" type="submit" disabled={!!busy}><T>Save</T></button>
          <button className="button" type="button" onClick={() => setEditing(false)}><T>Cancel</T></button>
        </form>
      )}
      <p className="small muted"><T>Times are local at the port of loading.</T></p>

      <h3 style={{ fontSize: 16, marginBlock: '16px 6px' }}><T>Message to</T> {p.carrier?.name ?? tr('the carrier')}</h3>
      {d.messages && d.messages.length > 0
        ? <MessageList messages={d.messages} canWork={!!d.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
        : <p className="secondary" style={{ marginBlockStart: 0 }}><T>No message is drafted.</T></p>}
      {d.can_work && !canSend && <p className="small muted"><T>Connect your mailbox and allow sending (Account → Your email) to send it.</T></p>}

      {d.can_work && (
        <div className="actions" style={{ marginBlockStart: 16 }}>
          <button className="button primary" type="button" disabled={!!busy} onClick={() => call('apply', `/jobs/${jobId}/amendment/apply`)}><T>Update our record</T></button>
          <button className="button" type="button" disabled={!!busy} onClick={() => call('no', `/jobs/${jobId}/amendment/dismiss`)}><T>Dismiss</T></button>
        </div>
      )}
      <p className="small muted" style={{ marginBlockEnd: 0 }}><T>“Update our record” changes MARSA only. The bill of lading, the manifest and the declaration are changed with the carrier and customs.</T></p>
    </Card>
  );
}
