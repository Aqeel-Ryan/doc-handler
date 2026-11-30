'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { fmtInZone, localToIso } from '@/lib/format';

export interface Milestone { id: string; kind: string; occurredAt: string; containerNo: string | null; source: string; cause: string | null; location?: string | null; legSequence?: number | null; transit?: { number: string; office: string | null; guarantee: { reference: string | null; amount: number | null; currency: string | null } | null; issued_on: string | null; valid_until: string | null; document_ref: string | null } | null }
export interface Pre { id: string; direction: 'pickup' | 'delivery'; containerNo: string; pin: string | null; truckPlate: string | null; slotAt: string | null; terminal: string | null; version: number; status: 'prepared' | 'exported' }
const KINDS = ['booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed', 'transshipment_discharged', 'transshipment_loaded', 'hub_departed', 'unrecognised_discharge'];
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function ShipmentTracking({ id, reference, t, milestones, pre, canWork, canExport, voyageSlot }: { voyageSlot?: React.ReactNode; id: string; reference: string; t: Record<string, string>; milestones: Milestone[]; pre: { rows: Pre[]; history: Array<{ what: string; version: number }> }; canWork: boolean; canExport: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pack, setPack] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [m, setM] = useState({ kind: 'discharged', when: '', container: '', cause: '', location: '' });
  const [tn, setTn] = useState({ number: '', office: '', issued: '', valid: '', gref: '', gamount: '', gcur: '', doc: '' });   // the transit record of a border crossing
  const [p, setP] = useState({ direction: 'pickup', container: '', pin: '', plate: '', slot: '', terminal: '' });
  async function run(fn: () => Promise<Response>, after?: (b: any) => void) { setBusy(true); setErr(null); setMsg(null); const r = await fn(); setBusy(false); if (!r.ok) return setErr(await errorText(r)); after?.(await r.json().catch(() => ({}))); router.refresh(); }
  return (
    <>
      <div className="page-head"><h1>{t.tr_ship_title}: <span dir="ltr">{reference}</span></h1></div>
      {err && <p className="form-error" role="alert">{err}</p>}
      {msg && <p className="notice info small" role="status" data-testid="ship-message">{msg}</p>}
      {voyageSlot && <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>{voyageSlot}</Card>}
      <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
        <h2>{t.tr_timeline}</h2>
        {milestones.length === 0 ? <p>{t.tr_none}</p> : <ul data-testid="timeline" style={{ listStyle: 'none', padding: 0 }}>{milestones.map((x) => (
          <li key={x.id} data-kind={x.kind} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBlock: 6 }}>
            <b dir="auto">{t[`tm_${x.kind}`] ?? x.kind}</b><span dir="ltr">{fmtInZone(x.occurredAt)}</span><span className="muted">{[x.containerNo, x.location, x.cause, x.source].filter(Boolean).join(' · ')}</span>
            {x.transit && <span className="small" dir="auto" data-testid="transit-record">{[x.transit.number, x.transit.office, x.transit.guarantee?.reference, x.transit.valid_until].filter(Boolean).join(' · ')}</span>}
            {canWork && <button className="button" disabled={busy} onClick={() => run(() => post(`/shipments/${id}/milestones/${x.id}/remove`, {}))}>{t.tr_remove}</button>}
          </li>))}</ul>}
      </Card>
      {canWork && (
        <Card as="section" style={{ padding: 20, marginBlockEnd: 16 }}>
          <h2>{t.tr_add}</h2>
          <div className="stack" style={{ maxInlineSize: 480 }}>
            <label className="stack" style={{ gap: 4 }}>{t.tr_kind}<select className="input" name="kind" value={m.kind} onChange={(e) => setM({ ...m, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{t[`tm_${k}`]}</option>)}</select></label>
            <label className="stack" style={{ gap: 4 }}>{t.tr_when}<input className="input" name="when" type="datetime-local" value={m.when} onChange={(e) => setM({ ...m, when: e.target.value })} /></label>
            <label className="stack" style={{ gap: 4 }}>{t.tr_container}<input className="input" name="container" value={m.container} onChange={(e) => setM({ ...m, container: e.target.value })} /></label>
            <label className="stack" style={{ gap: 4 }}>{t.tr_location}<input className="input" name="location" dir="auto" value={m.location} onChange={(e) => setM({ ...m, location: e.target.value })} /></label>
            {m.kind === 'border_crossed' && (
              <fieldset className="stack" style={{ gap: 6 }} data-testid="transit-fields"><legend>{t.tr_transit_title}</legend>
                {([['number', 'tr_transit_number'], ['office', 'tr_transit_office'], ['issued', 'tr_transit_issued'], ['valid', 'tr_transit_valid'], ['gref', 'tr_transit_gref'], ['gamount', 'tr_transit_gamount'], ['gcur', 'tr_transit_gcur'], ['doc', 'tr_transit_doc']] as const).map(([k, label]) => (
                  <label key={k} className="stack" style={{ gap: 4 }}>{t[label]}<input className="input" name={`transit-${k}`} dir="auto" value={tn[k]} onChange={(e) => setTn({ ...tn, [k]: e.target.value })} /></label>))}
              </fieldset>
            )}
            <label className="stack" style={{ gap: 4 }}>{t.tr_cause}<input className="input" name="cause" dir="auto" value={m.cause} onChange={(e) => setM({ ...m, cause: e.target.value })} /></label>
            <button className="button primary" data-testid="add-milestone" disabled={busy || !m.when} onClick={() => run(() => post(`/shipments/${id}/milestones`, { kind: m.kind, occurred_at: localToIso(m.when), container_no: m.container || null, cause: m.cause || null, location: m.location || null, ...(m.kind === 'border_crossed' && tn.number ? { transit: { number: tn.number, office: tn.office || null, issued_on: tn.issued || null, valid_until: tn.valid || null, guarantee: tn.gref || tn.gamount ? { reference: tn.gref || null, amount: tn.gamount ? Number(tn.gamount) : null, currency: tn.gcur || null } : null, document_ref: tn.doc || null } } : {}) }), (b) => setMsg(b.status === 'recorded' ? `${t.tr_recorded}${b.customer_draft ? ` ${t.tr_customer_draft}` : ''}` : b.status === 'duplicate' ? t.tr_duplicate : t.tr_conflict))}>{t.tr_save}</button>
          </div>
        </Card>
      )}
      <Card as="section" style={{ padding: 20 }}>
        <h2>{t.tr_pre_title}</h2>
        <p className="small muted">{t.tr_pre_intro}</p>
        <ul data-testid="prenotifications" style={{ listStyle: 'none', padding: 0 }}>{pre.rows.map((r) => (
          <li key={r.id} data-status={r.status} style={{ marginBlock: 8 }}>
            <b>{r.containerNo}</b> · {t[`tr_${r.direction}`]} · {fill(t.tr_version, { n: r.version })} · {t[`tr_status_${r.status}`]} · {[r.pin && `${t.tr_pin} ${r.pin}`, r.truckPlate, (r.slotAt ? fmtInZone(r.slotAt) : null), r.terminal].filter(Boolean).join(' · ')}
            {canExport && r.status === 'prepared' && <button className="button" data-testid="export-pre" disabled={busy} onClick={() => run(() => post(`/shipments/${id}/prenotifications/${r.id}/export`, { version: r.version }), (b) => setPack(b.pack))}>{t.tr_export}</button>}
          </li>))}</ul>
        {pack && <><h3>{t.tr_pack}</h3><pre data-testid="pack" dir="ltr" style={{ whiteSpace: 'pre-wrap' }}>{pack}</pre></>}
        {canWork && (
          <div className="stack" style={{ maxInlineSize: 480, marginBlockStart: 12 }}>
            <select className="input" name="pre-direction" value={p.direction} onChange={(e) => setP({ ...p, direction: e.target.value })}><option value="pickup">{t.tr_pickup}</option><option value="delivery">{t.tr_delivery}</option></select>
            <input className="input" name="pre-container" placeholder={t.tr_container} value={p.container} onChange={(e) => setP({ ...p, container: e.target.value })} />
            <input className="input" name="pre-pin" placeholder={t.tr_pin} value={p.pin} onChange={(e) => setP({ ...p, pin: e.target.value })} />
            <input className="input" name="pre-plate" placeholder={t.tr_plate} value={p.plate} onChange={(e) => setP({ ...p, plate: e.target.value })} />
            <input className="input" name="pre-slot" type="datetime-local" aria-label={t.tr_slot} value={p.slot} onChange={(e) => setP({ ...p, slot: e.target.value })} />
            <input className="input" name="pre-terminal" placeholder={t.tr_terminal} value={p.terminal} onChange={(e) => setP({ ...p, terminal: e.target.value })} />
            <button className="button primary" data-testid="prepare-pre" disabled={busy || !p.container} onClick={() => run(() => post(`/shipments/${id}/prenotifications`, { direction: p.direction, container_no: p.container, pin: p.pin || null, truck_plate: p.plate || null, slot_at: p.slot ? localToIso(p.slot) : null, terminal: p.terminal || null }), (b) => b.needsReexport && setMsg(t.tr_reexport))}>{t.tr_prepare}</button>
          </div>
        )}
      </Card>
    </>
  );
}
