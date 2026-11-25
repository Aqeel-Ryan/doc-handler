'use client';
import { useState, type ReactNode } from 'react';
import { fmtInZone } from '@/lib/format';
import { Card, StatusPill } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';
import { uiText } from '@/lib/tr';
import { legacyOfficeFiles } from '@/lib/words';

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
  const tr = useTr();
  if (!charges.length) return null;
  const sections = (['freight', 'origin', 'destination', 'other'] as const).filter((s) => charges.some((c) => c.section === s));
  return (
    <div className="table-wrap"><table>
      <thead><tr><th><T>Charge</T></th><th><T>As quoted</T></th><th><T>For this job</T></th></tr></thead>
      <tbody>
        {sections.flatMap((s) => {
          const rows = charges.filter((c) => c.section === s);
          const counted = rows.filter((c) => !c.part && c.total != null && !(s === 'freight' && rows.some((o) => o.all_in) && !c.all_in));
          const totals = [...new Set(counted.map((c) => c.currency))].map((cur) => fmt(counted.filter((c) => c.currency === cur).reduce((t, c) => t + (c.total ?? 0), 0), cur));
          return [
            ...rows.map((c, i) => (
              <tr key={`${s}-${i}`}>
                <td>{i === 0 && <div className="small muted">{SECTION[s]}</div>}{c.part ? <span className="muted"><T>included in the all-in rate:</T> {c.label}</span> : c.label}</td>
                <td>{fmt(c.amount, c.currency)} {c.basis_said ? tr('per {basis_said}', { basis_said: c.basis_said }) : BASIS[c.basis] ?? ''}{c.qty != null ? ` x ${c.qty}` : ''}</td>
                <td>{c.total != null ? (c.part ? <span className="muted">{fmt(c.total, c.currency)}</span> : fmt(c.total, c.currency)) : '—'}</td>
              </tr>
            )),
            <tr key={`${s}-total`}><td colSpan={2}><b>{SECTION[s]} <T>total</T></b></td><td><b>{totals.join(' + ') || '—'}</b></td></tr>,
          ];
        })}
      </tbody>
    </table></div>
  );
}

const UNIT: Record<string, string> = { per_container: uiText('per container'), per_cbm: uiText('per cbm'), lump_sum: uiText('in total') };
const isRulesReading = (o: { label: string }) => o.label.startsWith('Read by the rules');
/** The rules' reading of the price is left out whenever the model also gave one (the rules only match text, and have misread totals); when only the rules read a price, it stays. */
function optionsShown<O extends { label: string }>(all: O[]): Array<{ o: O; i: number }> {
  const indexed = all.map((o, i) => ({ o, i }));
  const withoutRules = indexed.filter((x) => !isRulesReading(x.o));
  return withoutRules.length ? withoutRules : indexed;
}
const fmt = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
type Call = (key: string, path: string, body?: unknown, method?: string) => Promise<unknown>;

/** The partners' answers to our rate requests: what was read from each, their own email to read, a way to enter the price when none was read, and a way to answer them. */
export function ReceivedQuotes({ jobId, replies, canWork, canChoose, selectedId, call, busy, drafts, zone, title = 'Received quotes', who = 'partner', selectPath, unselectPath, embedded = false, customerQuoted = false }: {
  jobId: string; replies: ReceivedReply[]; canWork: boolean; canChoose: boolean; selectedId: string | null; call: Call; busy: string | null; drafts: ReactNode; zone: string;
  /** Inside a step of the job page: no card and no heading of its own. */
  embedded?: boolean;
  /** A quotation built on the chosen quote exists: its price must not change under it, so "Read again" goes. */
  customerQuoted?: boolean;
  title?: string; who?: string; selectPath?: (quoteId: string) => string;
  /** Where to post to take back the choice. When given, once a quote is chosen the others lose their "Use this quote" button and the chosen one offers "Choose another". */
  unselectPath?: string;
}) {
  const tr = useTr();
  const trd = useTrD();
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
  const Wrap = ({ children }: { children: ReactNode }) => (embedded ? <div id="received-quotes">{children}</div> : <Card className="card-pad" id="received-quotes"><h2 className="card-title" style={{ marginBlockEnd: 8 }}>{title}</h2>{children}</Card>);
  return (
    <Wrap>
      <p className="secondary" style={{ marginBlockStart: 0 }}><T>What each</T> {who} <T>answered, newest first. Open the email to read it, answer them if you need more before you can decide, or use the quote.</T></p>
      <div className="stack">
        {replies.map((r) => {
          // Once a quote is chosen the others are closed: they can still be read, but nothing on them can be pressed (choose another first to reopen them).
          const passed = !!selectedId && r.quote?.id !== selectedId;
          const mine = !!selectedId && r.quote?.id === selectedId;
          return (
          <div key={r.id} className={`received-reply${passed ? ' is-passed' : ''}`} data-chosen={mine ? '' : undefined}>
            <p style={{ margin: 0 }}>
              <b>{r.partner_name}</b>{' '}
              {r.outcome === 'quote' ? ((r.quote?.warnings ?? []).length ? <StatusPill tone="need"><T>Quote read: the partner warns about the schedule</T></StatusPill> : <StatusPill tone="ok"><T>Quote read</T>{r.entered_by ? tr(' (entered by hand)') : ''}</StatusPill>) : r.outcome === 'options' ? <StatusPill tone="need"><T>Several options: choose one</T></StatusPill> : r.outcome === 'declined' ? <StatusPill tone="neutral"><T>Cannot offer</T></StatusPill> : <StatusPill tone="need"><T>No price could be read</T></StatusPill>}
              {passed && <StatusPill tone="neutral"><T>Not chosen</T></StatusPill>}
              {r.received_at && <span className="small muted"> · {fmtInZone(r.received_at, zone)}</span>}
            </p>
            {r.quote && (
              <dl className="facts">
                <div><dt><T>Rate</T></dt><dd>{fmt(r.quote.unit_amount, r.quote.currency)} {r.quote.unit_said ? tr('per {unit_said}', { unit_said: r.quote.unit_said }) : trd(UNIT[r.quote.unit]!)}</dd></div>
                <div><dt><T>For this job</T></dt><dd><b>{fmt(r.quote.total_amount, r.quote.currency)}</b></dd></div>
                <div><dt><T>Carrier</T></dt><dd>{r.quote.carrier ?? '—'}</dd></div>
                <div><dt><T>Sails</T></dt><dd>{r.quote.etd ?? '—'}</dd></div>
                <div><dt><T>Transit</T></dt><dd>{r.quote.transit_days ? tr('{transit_days} days', { transit_days: r.quote.transit_days }) : '—'}</dd></div>
                <div><dt><T>Valid until</T></dt><dd>{r.quote.valid_until ?? '—'}</dd></div>
              </dl>
            )}
            {(r.quote?.warnings ?? []).length > 0 && (
              <div role="alert" style={{ color: 'var(--danger)' }}>
                <b><T>The partner warns:</T></b>
                <ul style={{ margin: '4px 0 0', paddingInlineStart: 20 }}>{(r.quote?.warnings ?? []).map((w) => <li key={w}>{w}</li>)}</ul>
              </div>
            )}
            {r.quote && ((r.quote.charges ?? []).length > 0 || (r.quote.charge_notes ?? []).length > 0 || r.quote.notes) && (
              <details className="reply-more">
                <summary><T>Charges and conditions</T></summary>
                <div className="stack" style={{ marginBlockStart: 8 }}>
                  <ChargeTable charges={r.quote.charges ?? []} />
                  {(r.quote.charge_notes ?? []).map((n) => <p key={n} className="small" style={{ margin: 0 }}><b>{n}</b></p>)}
                  {r.quote.notes && <p className="small muted" style={{ margin: 0 }}><T>Conditions:</T> {r.quote.notes}</p>}
                </div>
              </details>
            )}
            {r.quote?.confidence === 'unsure' && <p className="small" style={{ margin: 0, color: 'var(--danger)' }}><T>Read with low certainty: check it against the email.</T></p>}
            {r.outcome === 'options' && (
              <div>
                <p className="small" style={{ margin: 0 }}>{optionsShown(r.options ?? []).length < (r.options ?? []).length
                  ? <T>The model and the rules read different prices. The rules&apos; reading is left out and nothing was taken: check the price against the email, then use it.</T>
                  : <T>The partner gave more than one price. None was taken and nothing is suggested: read the email, then choose.</T>}</p>
                <ul className="reply-options">
                  {optionsShown(r.options ?? []).map(({ o, i }) => (
                    <li key={i}><b>{fmt(o.unit_amount, o.currency)} {o.unit_said ? tr('per {unit_said}', { unit_said: o.unit_said }) : trd(UNIT[o.unit]!)}</b> <span className="small muted">{o.label}</span>{' '}
                      {canWork && !passed && !selectedId && <button className="button" disabled={!!busy} onClick={() => call(`opt-${r.id}-${i}`, `/jobs/${jobId}/replies/${r.id}/quote`, { currency: o.currency, unit_amount: o.unit_amount, unit: o.unit, unit_said: o.unit_said ?? null, notes: `Chosen from ${(r.options ?? []).length} options: ${o.label}`.slice(0, 400) })}><T>Use this option</T></button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {r.outcome === 'declined' && <p className="small muted" style={{ margin: 0 }}><T>The partner cannot offer this. Open the email to see why.</T></p>}
            <div className="actions">
              <button className="button" onClick={() => setReading(reading === r.id ? null : r.id)}>{reading === r.id ? tr('Close the email') : tr('Read the email')}</button>
              {canWork && !passed && <button className="button" onClick={() => { setReplying(replying === r.id ? null : r.id); setEntering(null); }}><T>Reply to</T> {r.partner_name}</button>}
              {canWork && !passed && !(mine && customerQuoted) && !r.entered_by && r.outcome !== 'declined' && <button className="button" disabled={!!busy} onClick={() => call(`rr-${r.id}`, `/jobs/${jobId}/replies/${r.id}/reread`)}><T>Read again</T></button>}
              {canWork && !passed && (r.outcome === 'unread' || r.outcome === 'options') && <button className="button" onClick={() => { setEntering(entering === r.id ? null : r.id); setReplying(null); }}><T>Enter the price</T></button>}
              {canWork && r.quote && (r.quote.id === selectedId
                ? <><StatusPill tone="ok"><T>Chosen</T></StatusPill>{unselectPath && canChoose && <button className="button" disabled={!!busy} onClick={() => call('unsel', unselectPath)}><T>Choose another</T></button>}</>
                : canChoose && !(unselectPath && selectedId) && <button className="button primary" disabled={!!busy} onClick={() => call(`sel-${r.quote!.id}`, selectPath ? selectPath(r.quote!.id) : `/jobs/${jobId}/quotes/${r.quote!.id}/select`)}><T>Use this quote</T></button>)}
            </div>
            {legacyOfficeFiles(r.attachments).length > 0 && (
              <p className="notice" role="note" style={{ margin: 0 }}><b>{legacyOfficeFiles(r.attachments).join(', ')}</b> <T>is in an old Word or Excel format that MARSA cannot read. Ask them to send it as .docx, .xlsx or PDF, or enter the price by hand.</T></p>
            )}
            {reading === r.id && (
              <div className="mail-view">
                <dl className="mail-head small">
                  <div><dt><T>From</T></dt><dd>{r.from_addr ?? tr('the partner')}</dd></div>
                  <div><dt><T>Subject</T></dt><dd>{r.subject ?? tr('(no subject)')}</dd></div>
                  {r.attachments.length > 0 && <div><dt><T>Attached</T></dt><dd>{r.attachments.map((a) => <span key={a} className="mail-file">{a}</span>)}</dd></div>}
                </dl>
                <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }}>{r.body || tr('(no text)')}</pre>
                <p className="small muted" style={{ margin: 0 }}><T>Shows what they wrote in this mail; the quoted history is cut.</T>{r.truncated ? tr(' TRUNCATED: this mail is longer than 20,000 characters and only the first 20,000 are kept here. Open the original in your mailbox for the rest.') : ''}</p>
                {(r.files ?? []).length > 0 ? (
                  <p className="small" style={{ margin: 0 }}><T>Their files, as sent:</T> {(r.files ?? []).map((x) => <a key={x.id} href={`/api/proxy/jobs/${jobId}/replies/${r.id}/attachments/${x.id}`} style={{ marginInlineEnd: 12 }}>{x.filename} ({Math.max(1, Math.round(x.size_bytes / 1024))} <T>KB)</T></a>)}</p>
                ) : r.attachments.length > 0 ? <p className="small muted" style={{ margin: 0 }}><T>The attached files were not kept (received before files were stored, or refused): open the original email for them.</T></p> : null}
              </div>
            )}
            {replying === r.id && canWork && (
              <div className="stack">
                <label className="field"><span><T>What do you want to ask or say? (optional; you can edit the draft)</T></span>
                  <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('For example: can you confirm space on the 1 Dec sailing, and the rate valid to 20 Dec?')} /></label>
                <div className="actions"><button className="button primary" disabled={!!busy} onClick={() => draft(r)}><T>Create the draft</T></button></div>
                <p className="small muted" style={{ margin: 0 }}><T>A draft is made below. Nothing is sent until you review it and send it.</T></p>
              </div>
            )}
            {entering === r.id && canWork && (
              <div className="stack">
                <div className="grid-2">
                  <label className="field"><span><T>Currency</T></span><input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label>
                  <label className="field"><span><T>Price as quoted</T></span><input className="input" inputMode="decimal" value={f.unit_amount} onChange={(e) => setF({ ...f, unit_amount: e.target.value })} /></label>
                  <label className="field"><span><T>Per</T></span><select className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="per_cbm"><T>cbm</T></option><option value="per_container"><T>container</T></option><option value="lump_sum"><T>whole shipment</T></option></select></label>
                  <label className="field"><span><T>Transit days</T></span><input className="input" inputMode="numeric" value={f.transit_days} onChange={(e) => setF({ ...f, transit_days: e.target.value })} /></label>
                  <label className="field"><span><T>Sails (YYYY-MM-DD)</T></span><input className="input" value={f.etd} onChange={(e) => setF({ ...f, etd: e.target.value })} /></label>
                  <label className="field"><span><T>Valid until (YYYY-MM-DD)</T></span><input className="input" value={f.valid_until} onChange={(e) => setF({ ...f, valid_until: e.target.value })} /></label>
                  <label className="field"><span><T>Carrier</T></span><input className="input" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} /></label>
                  <label className="field"><span><T>Conditions</T></span><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
                </div>
                <div className="actions"><button className="button primary" disabled={!!busy || !Number(f.unit_amount)} onClick={() => enter(r)}><T>Save as</T> {r.partner_name}<T>’s quote</T></button></div>
              </div>
            )}
            {r.followups.length > 0 && <p className="small muted" style={{ margin: 0 }}>{r.followups.map((x) => `${x.status === 'sent' ? 'Replied' : x.status === 'draft' ? 'Reply drafted' : x.status}`).join(' · ')}</p>}
          </div>
          );
        })}
      </div>
      {drafts}
    </Wrap>
  );
}
