'use client';
import { useState, type ReactNode } from 'react';
import { fmtInZone } from '@/lib/format';
import { Card, StatusPill } from '@/components/ui';

export interface ReceivedReply {
  id: string; partner_id: string; partner_name: string; from_addr: string | null; subject: string | null; received_at: string | null; body: string; truncated?: boolean; attachments: string[]; files?: Array<{ id: string; filename: string; size_bytes: number }>;
  outcome: 'quote' | 'declined' | 'unread' | 'options'; options?: Array<{ currency: string; unit_amount: number; unit: string; unit_said?: string; label: string }>; entered_by: string | null;
  quote: null | { id: string; currency: string; unit_amount: number; unit: string; unit_said?: string | null; total_amount: number; transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null; confidence: string; status: string; charges?: Charge[]; warnings?: string[]; charge_notes?: string[] };
  followups: Array<{ id: string; status: string; subject: string; created_at: string }>;
}

export interface Charge { section: 'freight' | 'origin' | 'destination' | 'other'; label: string; currency: string; amount: number; basis: string; basis_said?: string; qty: number | null; stated_total: number | null; total?: number | null; all_in?: boolean; part?: boolean }
const BASIS: Record<string, string> = { per_cbm: 'per cbm (W/M)', per_container: 'per container', per_bl: 'per B/L', per_shipment: 'per shipment', flat: '' };
const SECTION: Record<string, string> = { freight: 'Freight', origin: 'Origin local charges', destination: 'Destination charges', other: 'Other charges' };

/** Every charge line the partner gave, by section, with a total per section and currency. Parts of an all-in rate are shown but not added on top. */
export function ChargeTable({ charges }: { charges: Charge[] }) {
  if (!charges.length) return null;
  const sections = (['freight', 'origin', 'destination', 'other'] as const).filter((s) => charges.some((c) => c.section === s));
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Charge</th><th>As quoted</th><th>For this job</th></tr></thead>
      <tbody>
        {sections.flatMap((s) => {
          const rows = charges.filter((c) => c.section === s);
          const counted = rows.filter((c) => !c.part && c.total != null && !(s === 'freight' && rows.some((o) => o.all_in) && !c.all_in));
          const totals = [...new Set(counted.map((c) => c.currency))].map((cur) => fmt(counted.filter((c) => c.currency === cur).reduce((t, c) => t + (c.total ?? 0), 0), cur));
          return [
            ...rows.map((c, i) => (
              <tr key={`${s}-${i}`}>
                <td>{i === 0 && <div className="small muted">{SECTION[s]}</div>}{c.part ? <span className="muted">included in the all-in rate: {c.label}</span> : c.label}</td>
                <td>{fmt(c.amount, c.currency)} {c.basis_said ? `per ${c.basis_said}` : BASIS[c.basis] ?? ''}{c.qty != null ? ` x ${c.qty}` : ''}</td>
                <td>{c.total != null ? (c.part ? <span className="muted">{fmt(c.total, c.currency)}</span> : fmt(c.total, c.currency)) : '—'}</td>
              </tr>
            )),
            <tr key={`${s}-total`}><td colSpan={2}><b>{SECTION[s]} total</b></td><td><b>{totals.join(' + ') || '—'}</b></td></tr>,
          ];
        })}
      </tbody>
    </table></div>
  );
}

const UNIT: Record<string, string> = { per_container: 'per container', per_cbm: 'per cbm', lump_sum: 'in total' };
const fmt = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
type Call = (key: string, path: string, body?: unknown, method?: string) => Promise<unknown>;

/** The partners' answers to our rate requests: what was read from each, their own email to read, a way to enter the price when none was read, and a way to answer them. */
export function ReceivedQuotes({ jobId, replies, canWork, canChoose, selectedId, call, busy, drafts, zone, title = 'Received quotes', who = 'partner', selectPath }: {
  jobId: string; replies: ReceivedReply[]; canWork: boolean; canChoose: boolean; selectedId: string | null; call: Call; busy: string | null; drafts: ReactNode; zone: string;
  title?: string; who?: string; selectPath?: (quoteId: string) => string;
}) {
  const [reading, setReading] = useState<string | null>(null);
  const [replying, setReplying] = useState<string | null>(null);
  const [entering, setEntering] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [f, setF] = useState({ currency: 'USD', unit_amount: '', unit: 'per_cbm', transit_days: '', etd: '', valid_until: '', carrier: '', notes: '' });
  if (!replies.length) return null;
  const draft = async (r: ReceivedReply) => { const ok = await call(`fu-${r.id}`, `/jobs/${jobId}/replies/${r.id}/followup`, { text: text.trim() || undefined }); if (ok) { setReplying(null); setText(''); } };
  const enter = async (r: ReceivedReply) => {
    const ok = await call(`hand-${r.id}`, `/jobs/${jobId}/replies/${r.id}/quote`, {
      currency: f.currency, unit_amount: Number(f.unit_amount), unit: f.unit, transit_days: f.transit_days ? Number(f.transit_days) : null, etd: f.etd || null, valid_until: f.valid_until || null, carrier: f.carrier || null, notes: f.notes || null,
    });
    if (ok) setEntering(null);
  };
  return (
    <Card className="card-pad" id="received-quotes">
      <h2 className="card-title" style={{ marginBlockEnd: 8 }}>{title}</h2>
      <p className="secondary" style={{ marginBlockStart: 0 }}>What each {who} answered, newest first. Open the email to read it, answer them if you need more before you can decide, or use the quote.</p>
      <div className="stack">
        {replies.map((r) => (
          <div key={r.id} className="received-reply">
            <p style={{ margin: 0 }}>
              <b>{r.partner_name}</b>{' '}
              {r.outcome === 'quote' ? ((r.quote?.warnings ?? []).length ? <StatusPill tone="need">Quote read: the partner warns about the schedule</StatusPill> : <StatusPill tone="ok">Quote read{r.entered_by ? ' (entered by hand)' : ''}</StatusPill>) : r.outcome === 'options' ? <StatusPill tone="need">Several options: choose one</StatusPill> : r.outcome === 'declined' ? <StatusPill tone="neutral">Cannot offer</StatusPill> : <StatusPill tone="need">No price could be read</StatusPill>}
              {r.received_at && <span className="small muted"> · {fmtInZone(r.received_at, zone)}</span>}
            </p>
            {r.quote && (
              <dl className="facts">
                <div><dt>Rate</dt><dd>{fmt(r.quote.unit_amount, r.quote.currency)} {r.quote.unit_said ? `per ${r.quote.unit_said}` : UNIT[r.quote.unit]}</dd></div>
                <div><dt>For this job</dt><dd><b>{fmt(r.quote.total_amount, r.quote.currency)}</b></dd></div>
                <div><dt>Carrier</dt><dd>{r.quote.carrier ?? '—'}</dd></div>
                <div><dt>Sails</dt><dd>{r.quote.etd ?? '—'}</dd></div>
                <div><dt>Transit</dt><dd>{r.quote.transit_days ? `${r.quote.transit_days} days` : '—'}</dd></div>
                <div><dt>Valid until</dt><dd>{r.quote.valid_until ?? '—'}</dd></div>
              </dl>
            )}
            {(r.quote?.warnings ?? []).length > 0 && (
              <div role="alert" style={{ color: 'var(--danger)' }}>
                <b>The partner warns:</b>
                <ul style={{ margin: '4px 0 0', paddingInlineStart: 20 }}>{(r.quote?.warnings ?? []).map((w) => <li key={w}>{w}</li>)}</ul>
              </div>
            )}
            {r.quote && <ChargeTable charges={r.quote.charges ?? []} />}
            {(r.quote?.charge_notes ?? []).map((n) => <p key={n} className="small" style={{ margin: 0 }}><b>{n}</b></p>)}
            {r.quote?.notes && <p className="small muted" style={{ margin: 0 }}>Conditions: {r.quote.notes}</p>}
            {r.quote?.confidence === 'unsure' && <p className="small" style={{ margin: 0, color: 'var(--danger)' }}>Read with low certainty: check it against the email.</p>}
            {r.outcome === 'options' && (
              <div>
                <p className="small" style={{ margin: 0 }}>The partner gave more than one price. None was taken and nothing is suggested: read the email, then choose.</p>
                <ul style={{ margin: '4px 0 0', paddingInlineStart: 20 }}>
                  {(r.options ?? []).map((o, i) => (
                    <li key={i}><b>{fmt(o.unit_amount, o.currency)} {o.unit_said ? `per ${o.unit_said}` : UNIT[o.unit]}</b> <span className="small muted">{o.label}</span>{' '}
                      {canWork && <button className="button" disabled={!!busy} onClick={() => call(`opt-${r.id}-${i}`, `/jobs/${jobId}/replies/${r.id}/quote`, { currency: o.currency, unit_amount: o.unit_amount, unit: o.unit, unit_said: o.unit_said ?? null, notes: `Chosen from ${(r.options ?? []).length} options: ${o.label}`.slice(0, 400) })}>Use this option</button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {r.outcome === 'declined' && <p className="small muted" style={{ margin: 0 }}>The partner cannot offer this. Open the email to see why.</p>}
            <div className="actions">
              <button className="button" onClick={() => setReading(reading === r.id ? null : r.id)}>{reading === r.id ? 'Close the email' : 'Read the email'}</button>
              {canWork && <button className="button" onClick={() => { setReplying(replying === r.id ? null : r.id); setEntering(null); }}>Reply to {r.partner_name}</button>}
              {canWork && !r.entered_by && r.outcome !== 'declined' && <button className="button" disabled={!!busy} onClick={() => call(`rr-${r.id}`, `/jobs/${jobId}/replies/${r.id}/reread`)}>Read again</button>}
              {canWork && (r.outcome === 'unread' || r.outcome === 'options') && <button className="button" onClick={() => { setEntering(entering === r.id ? null : r.id); setReplying(null); }}>Enter the price</button>}
              {canWork && r.quote && (r.quote.id === selectedId ? <StatusPill tone="ok">Chosen</StatusPill> : canChoose && <button className="button primary" disabled={!!busy} onClick={() => call(`sel-${r.quote!.id}`, selectPath ? selectPath(r.quote!.id) : `/jobs/${jobId}/quotes/${r.quote!.id}/select`)}>Use this quote</button>)}
            </div>
            {reading === r.id && (
              <div className="mail-view">
                <p className="small muted" style={{ margin: 0 }}>From {r.from_addr ?? 'the partner'} · {r.subject ?? '(no subject)'}{r.attachments.length ? ` · attached: ${r.attachments.join(', ')}` : ''}</p>
                <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }}>{r.body || '(no text)'}</pre>
                <p className="small muted" style={{ margin: 0 }}>Shows what they wrote in this mail; the quoted history is cut.{r.truncated ? ' TRUNCATED: this mail is longer than 20,000 characters and only the first 20,000 are kept here. Open the original in your mailbox for the rest.' : ''}</p>
                {(r.files ?? []).length > 0 ? (
                  <p className="small" style={{ margin: 0 }}>Their files, as sent: {(r.files ?? []).map((x) => <a key={x.id} href={`/api/proxy/jobs/${jobId}/replies/${r.id}/attachments/${x.id}`} style={{ marginInlineEnd: 12 }}>{x.filename} ({Math.max(1, Math.round(x.size_bytes / 1024))} KB)</a>)}</p>
                ) : r.attachments.length > 0 ? <p className="small muted" style={{ margin: 0 }}>The attached files were not kept (received before files were stored, or refused): open the original email for them.</p> : null}
              </div>
            )}
            {replying === r.id && canWork && (
              <div className="stack">
                <label className="field"><span>What do you want to ask or say? (optional; you can edit the draft)</span>
                  <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: can you confirm space on the 1 Dec sailing, and the rate valid to 20 Dec?" /></label>
                <div className="actions"><button className="button primary" disabled={!!busy} onClick={() => draft(r)}>Create the draft</button></div>
                <p className="small muted" style={{ margin: 0 }}>A draft is made below. Nothing is sent until you review it and send it.</p>
              </div>
            )}
            {entering === r.id && canWork && (
              <div className="stack">
                <div className="grid-2">
                  <label className="field"><span>Currency</span><input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
                  <label className="field"><span>Price as quoted</span><input className="input" inputMode="decimal" value={f.unit_amount} onChange={(e) => setF({ ...f, unit_amount: e.target.value })} /></label>
                  <label className="field"><span>Per</span><select className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="per_cbm">cbm</option><option value="per_container">container</option><option value="lump_sum">whole shipment</option></select></label>
                  <label className="field"><span>Transit days</span><input className="input" inputMode="numeric" value={f.transit_days} onChange={(e) => setF({ ...f, transit_days: e.target.value })} /></label>
                  <label className="field"><span>Sails (YYYY-MM-DD)</span><input className="input" value={f.etd} onChange={(e) => setF({ ...f, etd: e.target.value })} /></label>
                  <label className="field"><span>Valid until (YYYY-MM-DD)</span><input className="input" value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></label>
                  <label className="field"><span>Carrier</span><input className="input" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} /></label>
                  <label className="field"><span>Conditions</span><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
                </div>
                <div className="actions"><button className="button primary" disabled={!!busy || !Number(f.unit_amount)} onClick={() => enter(r)}>Save as {r.partner_name}’s quote</button></div>
              </div>
            )}
            {r.followups.length > 0 && <p className="small muted" style={{ margin: 0 }}>{r.followups.map((x) => `${x.status === 'sent' ? 'Replied' : x.status === 'draft' ? 'Reply drafted' : x.status}`).join(' · ')}</p>}
          </div>
        ))}
      </div>
      {drafts}
    </Card>
  );
}
