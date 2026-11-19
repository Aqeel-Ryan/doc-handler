'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { LateAmendmentData } from '@/lib/types';
import { MessageList } from '@/components/features/jobs/SalesPanel';
import { Card, StatusPill } from '@/components/ui';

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
      <h2 className="card-title" style={{ marginBlockEnd: 6 }}>The customer asks for a change <StatusPill tone={TONE[p.level]}>{p.label}</StatusPill></h2>
      <p style={{ margin: '0 0 4px' }}><b>{p.consequence}</b> {p.cost}.</p>
      {p.why.length > 0 && <p className="small muted" style={{ marginBlockStart: 0 }}>{p.why.join('; ')}.</p>}
      <p className="small muted" style={{ marginBlockStart: 0 }}>From {p.from}, {fmtInZone(p.at)}. Nothing has been changed.</p>
      {err && <p className="form-error" role="alert">{err}</p>}

      <div className="table-wrap"><table>
        <thead><tr><th>Detail</th><th>We have</th><th>They want</th></tr></thead>
        <tbody>{Object.entries(p.changes).map(([f, c]) => <tr key={f}><td>{FIELD[f] ?? f}</td><td>{shown(f, c.from)}</td><td><b>{shown(f, c.to)}</b></td></tr>)}</tbody>
      </table></div>

      <h3 style={{ fontSize: 16, marginBlock: '16px 6px' }}>Documents affected</h3>
      <div className="table-wrap"><table>
        <thead><tr><th>Document</th><th>On the file</th><th>What it needs</th></tr></thead>
        <tbody>{p.documents.map((x) => <tr key={x.type}><td>{x.label}</td><td>{x.on_file ? 'Yes' : <span className="muted">Not yet</span>}</td><td>{x.action}</td></tr>)}</tbody>
      </table></div>

      <h3 style={{ fontSize: 16, marginBlock: '16px 6px' }}>Cut-offs{p.cutoffs.source !== 'none' && <span className="small muted"> · {p.cutoffs.source}{p.cutoffs.note ? ` · ${p.cutoffs.note}` : ''}</span>}</h3>
      {p.cutoff_list.length ? (
        <ul className="small" style={{ marginBlockStart: 0 }}>{p.cutoff_list.map((c) => <li key={c.key}>{c.name}: {when(c.at)} {c.passed ? <b>(passed)</b> : p.next_cutoff?.name === c.name ? <b>(next)</b> : null}</li>)}</ul>
      ) : <p className="notice" role="note" style={{ margin: 0 }}>No cut-off is recorded for this booking. Confirm them with the carrier, and enter them below.</p>}
      {d.can_work && !editing && <button className="button" type="button" onClick={() => setEditing(true)}>{p.cutoff_list.length ? 'Correct the cut-offs' : 'Enter the cut-offs'}</button>}
      {d.can_work && editing && (
        <form className="actions" style={{ alignItems: 'end' }} onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const g = (k: string) => String(f.get(k) ?? '') || null;
          if (await call('cut', `/jobs/${jobId}/cutoffs`, { si: g('si'), vgm: g('vgm'), cargo: g('cargo') })) setEditing(false);
        }}>
          {(['si', 'vgm', 'cargo'] as const).map((k) => <label key={k} className="field" style={{ margin: 0 }}><span className="small">{k === 'si' ? 'SI cut-off' : k === 'vgm' ? 'VGM cut-off' : 'Cargo cut-off'}</span><input className="input" type="datetime-local" name={k} defaultValue={p.cutoffs[k] ?? ''} /></label>)}
          <button className="button primary" type="submit" disabled={!!busy}>Save</button>
          <button className="button" type="button" onClick={() => setEditing(false)}>Cancel</button>
        </form>
      )}
      <p className="small muted">Times are local at the port of loading.</p>

      <h3 style={{ fontSize: 16, marginBlock: '16px 6px' }}>Message to {p.carrier?.name ?? 'the carrier'}</h3>
      {d.messages && d.messages.length > 0
        ? <MessageList messages={d.messages} canWork={!!d.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
        : <p className="secondary" style={{ marginBlockStart: 0 }}>No message is drafted.</p>}
      {d.can_work && !canSend && <p className="small muted">Connect your mailbox and allow sending (Account → Your email) to send it.</p>}

      {d.can_work && (
        <div className="actions" style={{ marginBlockStart: 16 }}>
          <button className="button primary" type="button" disabled={!!busy} onClick={() => call('apply', `/jobs/${jobId}/amendment/apply`)}>Update our record</button>
          <button className="button" type="button" disabled={!!busy} onClick={() => call('no', `/jobs/${jobId}/amendment/dismiss`)}>Dismiss</button>
        </div>
      )}
      <p className="small muted" style={{ marginBlockEnd: 0 }}>“Update our record” changes MARSA only. The bill of lading, the manifest and the declaration are changed with the carrier and customs.</p>
    </Card>
  );
}
