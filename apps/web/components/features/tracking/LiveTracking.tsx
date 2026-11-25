'use client';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import type { CircleMarker, Map as LeafletMap } from 'leaflet';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

/** One aisstream.io message as the API relays it (packages/module-tracking/src/aisstream.ts). */
interface AisMessage { MessageType: string; MetaData: Record<string, any>; Message: Record<string, Record<string, any>> }
interface Vessel { mmsi: string; name?: string; lat?: number; lon?: number; at?: string; position?: Record<string, any>; info?: Record<string, any> }

const NAV_STATUS = ['Under way using engine', 'At anchor', 'Not under command', 'Restricted manoeuvrability', 'Constrained by draught', 'Moored', 'Aground', 'Fishing', 'Under way sailing'];
const KEEP = 50;

/**
 * Live AIS for vessels typed by MMSI. The browser opens a server-sent event stream to the API (GET /tracking/live), which holds the
 * aisstream.io key and relays every message. Shows each vessel on a map, its latest position and static data, and the raw messages.
 */
export function LiveTracking() {
  const tr = useTr();
  const [input, setInput] = useState('');
  const [watching, setWatching] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [vessels, setVessels] = useState<Record<string, Vessel>>({});
  const [raw, setRaw] = useState<AisMessage[]>([]);

  useEffect(() => {
    if (!watching.length) return;
    setStatus('Connecting… A vessel shows up when it next sends a report (usually within a few minutes).');
    const es = new EventSource(`/api/proxy/tracking/live?mmsi=${watching.join(',')}`);
    es.onopen = () => setStatus('Listening for AIS messages.');
    es.addEventListener('ais', (e) => {
      const m = JSON.parse((e as MessageEvent).data) as AisMessage;
      const body = m.Message[m.MessageType] ?? {};
      const mmsi = String(m.MetaData.MMSI);
      setVessels((v) => {
        const cur = v[mmsi] ?? { mmsi };
        const next: Vessel = { ...cur, name: (m.MetaData.ShipName as string)?.trim() || cur.name, at: m.MetaData.time_utc };
        if (typeof m.MetaData.latitude === 'number' && m.MetaData.latitude !== 91) { next.lat = m.MetaData.latitude; next.lon = m.MetaData.longitude; }
        if (m.MessageType === 'ShipStaticData') next.info = body;
        else if ('Sog' in body || 'Cog' in body) next.position = body;
        return { ...v, [mmsi]: next };
      });
      setRaw((r) => [m, ...r].slice(0, KEEP));
    });
    es.addEventListener('end', (e) => { setStatus(JSON.parse((e as MessageEvent).data).reason); es.close(); });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) setStatus('The stream stopped. Check that AISSTREAM_API_KEY is set on the API.'); };
    return () => es.close();
  }, [watching]);

  function start(e: React.FormEvent) {
    e.preventDefault();
    const ids = [...new Set(input.split(/[\s,]+/).filter(Boolean))];
    const bad = ids.filter((s) => !/^\d{9}$/.test(s));
    if (!ids.length || bad.length) return setStatus(bad.length ? `Not a vessel number (9 digits): ${bad.join(', ')}` : 'Type at least one vessel number.');
    setVessels({}); setRaw([]); setWatching(ids);
  }

  const list = Object.values(vessels);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card className="card-pad">
        <form onSubmit={start} style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
          <label className="field" style={{ flex: '1 1 260px' }}>
            <span><T>Vessel number</T></span>
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. 636091234, 477123400" inputMode="numeric" />
            <span className="hint-text"><T>9 digits each; separate several with commas. Live data from aisstream.io.</T></span>
          </label>
          <button className="button primary" type="submit"><T>Track</T></button>
          {watching.length > 0 && <button className="button" type="button" onClick={() => { setWatching([]); setStatus(null); }}><T>Stop</T></button>}
        </form>
        {status && <p className="hint-text" role="status" style={{ marginBlockEnd: 0 }}>{status}</p>}
      </Card>

      <Card style={{ overflow: 'hidden' }}><VesselMap vessels={list} /></Card>

      {list.map((v) => (
        <Card key={v.mmsi} className="card-pad">
          <h2 className="card-title">{v.name || tr('Unknown name')} <span className="hint-text"><T>Vessel number</T> {v.mmsi}</span></h2>
          <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '8px 16px', marginBlockEnd: 0 }}>
            <Fact k="Position" v={v.lat !== undefined ? `${v.lat.toFixed(4)}, ${v.lon!.toFixed(4)}` : undefined} />
            <Fact k="Speed" v={v.position?.Sog !== undefined ? `${v.position.Sog} kn` : undefined} />
            <Fact k="Course" v={v.position?.Cog !== undefined ? `${v.position.Cog}°` : undefined} />
            <Fact k="Status" v={v.position?.NavigationalStatus !== undefined ? NAV_STATUS[v.position.NavigationalStatus] ?? `Code ${v.position.NavigationalStatus}` : undefined} />
            <Fact k="IMO" v={v.info?.ImoNumber || undefined} />
            <Fact k="Call sign" v={v.info?.CallSign?.trim()} />
            <Fact k="Destination" v={v.info?.Destination?.trim()} />
            <Fact k="ETA (crew-entered)" v={v.info?.Eta?.Month ? `${v.info.Eta.Day}/${v.info.Eta.Month} ${String(v.info.Eta.Hour).padStart(2, '0')}:${String(v.info.Eta.Minute).padStart(2, '0')} UTC` : undefined} />
            <Fact k="Last report" v={v.at} />
          </dl>
        </Card>
      ))}

      {raw.length > 0 && (
        <Card className="card-pad">
          <details>
            <summary><b><T>Raw messages</T></b> <span className="hint-text"><T>(latest</T> {raw.length})</span></summary>
            <pre style={{ maxBlockSize: 420, overflow: 'auto', fontSize: 13 }}>{raw.map((m) => JSON.stringify(m, null, 2)).join('\n\n')}</pre>
          </details>
        </Card>
      )}
    </div>
  );
}

function Fact({ k, v }: { k: string; v?: string | number }) {
  return <div><dt className="hint-text">{k}</dt><dd style={{ margin: 0, fontWeight: 600 }}>{v ?? '—'}</dd></div>;
}

/** OpenStreetMap tiles through Leaflet, loaded in the browser only. One dot per vessel; the map follows the newest positions. */
function VesselMap({ vessels }: { vessels: Vessel[] }) {
  const tr = useTr();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const markers = useRef(new Map<string, CircleMarker>());
  const [L, setL] = useState<typeof import('leaflet') | null>(null);

  useEffect(() => {
    let gone = false;
    import('leaflet').then((mod) => {
      if (gone || !el.current || map.current) return;
      const lib = (mod as any).default ?? mod;
      map.current = lib.map(el.current).setView([25.3, 51.5], 3);
      lib.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' }).addTo(map.current);
      setL(lib);
    });
    return () => { gone = true; map.current?.remove(); map.current = null; markers.current.clear(); };
  }, []);

  useEffect(() => {
    if (!L || !map.current) return;
    const seen = vessels.filter((v) => v.lat !== undefined);
    for (const v of seen) {
      const at: [number, number] = [v.lat!, v.lon!];
      const label = `${v.name || 'Vessel ' + v.mmsi}${v.position?.Sog !== undefined ? ` · ${v.position.Sog} kn` : ''}`;
      const m = markers.current.get(v.mmsi);
      if (m) m.setLatLng(at).setTooltipContent(label);
      else markers.current.set(v.mmsi, L.circleMarker(at, { radius: 8, color: '#0b5cad', fillOpacity: 0.8 }).bindTooltip(label, { permanent: true, direction: 'right' }).addTo(map.current));
    }
    for (const [id, m] of markers.current) if (!vessels.some((v) => v.mmsi === id)) { m.remove(); markers.current.delete(id); }
    if (seen.length === 1) map.current.setView([seen[0].lat!, seen[0].lon!], Math.max(map.current.getZoom(), 7));
    else if (seen.length > 1) map.current.fitBounds(L.latLngBounds(seen.map((v) => [v.lat!, v.lon!] as [number, number])), { padding: [40, 40], maxZoom: 9 });
  }, [L, vessels]);

  return <div ref={el} className="map-box" style={{ blockSize: 420 }} aria-label={tr('Map of tracked vessels')} data-testid="vessel-map" />;
}
