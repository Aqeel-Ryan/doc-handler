'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtDay, fmtInZone } from '@/lib/format';
import { T, useTr } from '@/components/T';

export interface VoyageLeg { id: string | null; sequence: number; vessel: string | null; imo: string | null; voyage: string | null; loadPort: string | null; dischargePort: string | null;
  scheduledDeparture: string | null; latestDeparture: string | null; scheduledArrival: string | null; latestArrival: string | null; lastUpdateAt: string | null; updateSource: string | null; fromDocuments: boolean;
  mmsi?: string | null; mmsiStatus?: 'confirmed' | null; mmsiSuggested?: string | null; imoSource?: 'person' | 'document' | null;
  mode?: 'sea' | 'air' | 'road' | 'rail'; kind?: 'pre_carriage' | 'main' | 'feeder' | 'on_carriage' | null; carrier?: string | null; actualDeparture?: string | null; actualArrival?: string | null; infoLastFreeDay?: string | null }
export interface VoyageContainer { containerNo: string; currentLeg: number; vessel: string | null; voyage: string | null; eta: string | null; arrived: boolean }
export interface VoyageChange { id: string; legSequence: number; field: 'departure' | 'arrival'; oldAt: string | null; newAt: string | null; deltaHours: number | null; source: string; changedBy: string; changedAt: string }
export interface Voyage { enabled: boolean; legs: VoyageLeg[]; history: VoyageChange[]; alert_hours: number; provider: string; current_leg?: number | null; final_eta?: { at: string | null; state: 'known' | 'pending_connection' } | null; containers?: VoyageContainer[]; arrived?: boolean }

const day = (v: string | null) => (v ? fmtDay(v) : '—');
const asInput = (v: string | null) => (v ? v.slice(0, 16) : '');

/** The journey as a small timeline: vessel (IMO when known), voyage, ports, scheduled and latest times, when it was last updated and by what. */
export function VoyagePanel({ shipmentId, voyage, canEdit }: { shipmentId: string; voyage: Voyage; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [editing, setEditing] = useState<number | null>(null);
  const [dep, setDep] = useState('');
  const [arr, setArr] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!voyage.enabled) return null;

  async function decideMmsi(sequence: number, accept: boolean) {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/shipments/${shipmentId}/voyage/legs/${sequence}/mmsi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accept }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  async function save(l: VoyageLeg) {
    setBusy(true); setErr(null);
    const iso = (v: string) => (v ? new Date(v).toISOString() : null);
    const r = await apiFetch(`/shipments/${shipmentId}/voyage/legs/${l.sequence}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vessel: l.vessel, imo: l.imo, voyage: l.voyage, load_port: l.loadPort, discharge_port: l.dischargePort, latest_departure: iso(dep), latest_arrival: iso(arr) }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setEditing(null); router.refresh();
  }

  return (
    <section className="voyage" aria-labelledby="voyage-h">
      <div className="checklist-head"><h2 id="voyage-h"><T>Voyage</T></h2><span className="checklist-count">{voyage.legs.length ? tr('{length} leg{v1}', { length: voyage.legs.length, v1: voyage.legs.length === 1 ? '' : 's' }) : ''}</span></div>
      {voyage.legs.length === 0 && <p className="secondary" style={{ margin: '6px 0' }}><T>No vessel or ports read from the documents yet.</T></p>}
      {voyage.legs.length > 1 && voyage.final_eta && (
        <p className="small" data-testid="final-eta" style={{ margin: '4px 0 8px' }}><b><T>Final ETA</T></b>: {voyage.final_eta.state === 'known' && voyage.final_eta.at ? day(voyage.final_eta.at) : <span className="muted"><T>pending connection</T></span>}</p>
      )}
      <ol className="legs">
        {voyage.legs.map((l, i) => (
          <li key={l.sequence} className={`leg${voyage.current_leg === l.sequence && !voyage.arrived ? ' current' : ''}`} aria-current={voyage.current_leg === l.sequence && !voyage.arrived ? 'step' : undefined} data-testid={`leg-${l.sequence}`}>
            <div className="leg-main">
              {voyage.current_leg === l.sequence && !voyage.arrived && voyage.legs.length > 1 && <span className="chip leg-now"><T>Now</T></span>}{' '}
              {l.kind && <span className="chip">{l.kind === 'pre_carriage' ? tr('Pre-carriage') : l.kind === 'feeder' ? tr('Feeder') : l.kind === 'on_carriage' ? tr('On-carriage') : tr('Main leg')}</span>}{l.mode && l.mode !== 'sea' && <span className="chip">{l.mode === 'air' ? tr('By air') : l.mode === 'road' ? tr('By road') : tr('By rail')}</span>}{l.carrier ? <span className="muted small"> {l.carrier}</span> : null}
              <br />
              <b>{l.vessel ?? (l.mode === 'air' ? (l.voyage ?? tr('Flight not known')) : tr('Vessel not known'))}</b>{l.imo ? <span className="muted small"> <T>· IMO</T> {l.imo}</span> : null}{l.voyage && l.vessel ? <span className="muted"> · {l.voyage}</span> : null}
              <div>{l.loadPort ?? '?'} → {l.dischargePort ?? '?'}</div>
              {l.imo && l.imoSource === 'document' && <div className="small muted"><T>IMO from the documents</T></div>}
              {l.mmsi && l.mmsiStatus === 'confirmed' && <div className="small muted" data-testid="mmsi-confirmed"><T>Vessel number</T> {l.mmsi} <T>(confirmed): followed live</T></div>}
              {l.mmsiSuggested && (
                <div className="small" data-testid="mmsi-suggestion"><T>Live tracking suggests vessel number</T> <b>{l.mmsiSuggested}</b> <T>for this vessel. It is not watched or compared until you confirm it.</T>{' '}
                  {canEdit && <><button className="button" disabled={busy} onClick={() => decideMmsi(l.sequence, true)}><T>Confirm</T></button> <button className="button" disabled={busy} onClick={() => decideMmsi(l.sequence, false)}><T>Not this vessel</T></button></>}
                </div>
              )}
            </div>
            <dl className="leg-times">
              <dt>{l.actualDeparture ? <T>Departed</T> : <T>Departs</T>}</dt><dd>{day(l.actualDeparture ?? l.latestDeparture)}{l.scheduledDeparture && l.latestDeparture && l.scheduledDeparture !== l.latestDeparture ? <span className="muted small"> <T>(scheduled</T> {day(l.scheduledDeparture)})</span> : null}</dd>
              <dt>{l.actualArrival ? <T>Arrived</T> : <T>Arrives</T>}</dt><dd>{day(l.actualArrival ?? l.latestArrival)}{l.actualArrival && l.latestArrival ? <span className="muted small"> <T>(estimate</T> {day(l.latestArrival)})</span> : null}{l.scheduledArrival && l.latestArrival && l.scheduledArrival !== l.latestArrival ? <span className="muted small"> <T>(scheduled</T> {day(l.scheduledArrival)})</span> : null}</dd>
            </dl>
            {l.infoLastFreeDay && <div className="muted small leg-src"><T>Last free day at this port, from its agent (information only):</T> {day(l.infoLastFreeDay)}</div>}
            {i < voyage.legs.length - 1 && l.dischargePort && <div className="muted small leg-hub"><T>Transshipment at</T> {l.dischargePort}</div>}
            <div className="muted small leg-src">{l.lastUpdateAt ? tr('Updated {v0} · {v1}', { v0: fmtInZone(l.lastUpdateAt), v1: l.updateSource === 'manual' ? 'entered by hand' : l.updateSource }) : l.fromDocuments ? tr('From the documents; no dates yet') : tr('Not updated yet')}</div>
            {canEdit && editing !== l.sequence && <button className="button link small" onClick={() => { setEditing(l.sequence); setDep(asInput(l.latestDeparture)); setArr(asInput(l.latestArrival)); }}><T>Update dates</T></button>}
            {editing === l.sequence && (
              <div className="inline leg-edit">
                <label className="field"><span><T>Departs</T></span><input className="input" type="datetime-local" value={dep} onChange={(e) => setDep(e.target.value)} /></label>
                <label className="field"><span><T>Arrives</T></span><input className="input" type="datetime-local" value={arr} onChange={(e) => setArr(e.target.value)} /></label>
                <button className="btn primary" disabled={busy} onClick={() => save(l)}><T>Save</T></button>
                <button className="button" onClick={() => setEditing(null)}><T>Cancel</T></button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {voyage.containers && voyage.containers.length > 0 && voyage.legs.length > 1 && (
        <div className="small" data-testid="containers" style={{ marginBlockStart: 10 }}>
          <b><T>Containers</T></b>
          <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0' }}>{voyage.containers.map((c) => (
            <li key={c.containerNo}><span dir="ltr">{c.containerNo}</span> · <T>leg</T> {c.currentLeg}{c.vessel ? <> · {c.vessel}{c.voyage ? ` ${c.voyage}` : ''}</> : null} · {c.arrived ? <T>Arrived</T> : c.eta ? day(c.eta) : <span className="muted"><T>pending connection</T></span>}</li>
          ))}</ul>
        </div>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
      {voyage.history.length > 0 && (
        <details className="versions">
          <summary><T>History of time changes (</T>{voyage.history.length})</summary>
          {voyage.history.map((h) => (
            <div key={h.id} className="version-row">
              <span><T>Leg</T> {h.legSequence} {h.field}: {h.oldAt ? day(h.oldAt) : tr('not set')} → {h.newAt ? day(h.newAt) : tr('cleared')}{h.deltaHours !== null ? ` (${h.deltaHours > 0 ? '+' : ''}${h.deltaHours} h)` : ''}</span>
              <span className="muted small">{fmtInZone(h.changedAt)} · {h.source === 'manual' ? tr('by hand') : h.source}</span>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
