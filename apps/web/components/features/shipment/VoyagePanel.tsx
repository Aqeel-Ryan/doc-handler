'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtDay, fmtInZone } from '@/lib/format';

export interface VoyageLeg { id: string | null; sequence: number; vessel: string | null; imo: string | null; voyage: string | null; loadPort: string | null; dischargePort: string | null;
  scheduledDeparture: string | null; latestDeparture: string | null; scheduledArrival: string | null; latestArrival: string | null; lastUpdateAt: string | null; updateSource: string | null; fromDocuments: boolean;
  mmsi?: string | null; mmsiStatus?: 'confirmed' | null; mmsiSuggested?: string | null; imoSource?: 'person' | 'document' | null }
export interface VoyageChange { id: string; legSequence: number; field: 'departure' | 'arrival'; oldAt: string | null; newAt: string | null; deltaHours: number | null; source: string; changedBy: string; changedAt: string }
export interface Voyage { enabled: boolean; legs: VoyageLeg[]; history: VoyageChange[]; alert_hours: number; provider: string }

const day = (v: string | null) => (v ? fmtDay(v) : '—');
const asInput = (v: string | null) => (v ? v.slice(0, 16) : '');

/** The journey as a small timeline: vessel (IMO when known), voyage, ports, scheduled and latest times, when it was last updated and by what. */
export function VoyagePanel({ shipmentId, voyage, canEdit }: { shipmentId: string; voyage: Voyage; canEdit: boolean }) {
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
      <div className="checklist-head"><h2 id="voyage-h">Voyage</h2><span className="checklist-count">{voyage.legs.length ? `${voyage.legs.length} leg${voyage.legs.length === 1 ? '' : 's'}` : ''}</span></div>
      {voyage.legs.length === 0 && <p className="secondary" style={{ margin: '6px 0' }}>No vessel or ports read from the documents yet.</p>}
      <ol className="legs">
        {voyage.legs.map((l) => (
          <li key={l.sequence} className="leg">
            <div className="leg-main">
              <b>{l.vessel ?? 'Vessel not known'}</b>{l.imo ? <span className="muted small"> · IMO {l.imo}</span> : null}{l.voyage ? <span className="muted"> · {l.voyage}</span> : null}
              <div>{l.loadPort ?? '?'} → {l.dischargePort ?? '?'}</div>
              {l.imo && l.imoSource === 'document' && <div className="small muted">IMO from the documents</div>}
              {l.mmsi && l.mmsiStatus === 'confirmed' && <div className="small muted" data-testid="mmsi-confirmed">MMSI {l.mmsi} (confirmed): watched by AIS</div>}
              {l.mmsiSuggested && (
                <div className="small" data-testid="mmsi-suggestion">AIS suggests MMSI <b>{l.mmsiSuggested}</b> for this vessel. It is not watched or compared until you confirm it.{' '}
                  {canEdit && <><button className="button" disabled={busy} onClick={() => decideMmsi(l.sequence, true)}>Confirm</button> <button className="button" disabled={busy} onClick={() => decideMmsi(l.sequence, false)}>Not this vessel</button></>}
                </div>
              )}
            </div>
            <dl className="leg-times">
              <dt>Departs</dt><dd>{day(l.latestDeparture)}{l.scheduledDeparture && l.latestDeparture && l.scheduledDeparture !== l.latestDeparture ? <span className="muted small"> (scheduled {day(l.scheduledDeparture)})</span> : null}</dd>
              <dt>Arrives</dt><dd>{day(l.latestArrival)}{l.scheduledArrival && l.latestArrival && l.scheduledArrival !== l.latestArrival ? <span className="muted small"> (scheduled {day(l.scheduledArrival)})</span> : null}</dd>
            </dl>
            <div className="muted small leg-src">{l.lastUpdateAt ? `Updated ${fmtInZone(l.lastUpdateAt)} · ${l.updateSource === 'manual' ? 'entered by hand' : l.updateSource}` : l.fromDocuments ? 'From the documents; no dates yet' : 'Not updated yet'}</div>
            {canEdit && editing !== l.sequence && <button className="button link small" onClick={() => { setEditing(l.sequence); setDep(asInput(l.latestDeparture)); setArr(asInput(l.latestArrival)); }}>Update dates</button>}
            {editing === l.sequence && (
              <div className="inline leg-edit">
                <label className="field"><span>Departs</span><input className="input" type="datetime-local" value={dep} onChange={(e) => setDep(e.target.value)} /></label>
                <label className="field"><span>Arrives</span><input className="input" type="datetime-local" value={arr} onChange={(e) => setArr(e.target.value)} /></label>
                <button className="btn primary" disabled={busy} onClick={() => save(l)}>Save</button>
                <button className="button" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {err && <p className="form-error" role="alert">{err}</p>}
      {voyage.history.length > 0 && (
        <details className="versions">
          <summary>History of time changes ({voyage.history.length})</summary>
          {voyage.history.map((h) => (
            <div key={h.id} className="version-row">
              <span>Leg {h.legSequence} {h.field}: {h.oldAt ? day(h.oldAt) : 'not set'} → {h.newAt ? day(h.newAt) : 'cleared'}{h.deltaHours !== null ? ` (${h.deltaHours > 0 ? '+' : ''}${h.deltaHours} h)` : ''}</span>
              <span className="muted small">{fmtInZone(h.changedAt)} · {h.source === 'manual' ? 'by hand' : h.source}</span>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
