/**
 * aisstream.io: free live AIS over a websocket (https://aisstream.io/documentation). There is no request/response API: you open
 * wss://stream.aisstream.io/v0/stream, send a subscription within 3 seconds, and it pushes every matching message until you close.
 * Filtering is by MMSI (not IMO). The API key must stay on the server; aisstream refuses browser connections.
 * Prototype: used by the Tracking page to watch vessels a person names by MMSI. Not a TrackingProvider yet.
 */
export const AISSTREAM_URL = 'wss://stream.aisstream.io/v0/stream';
const WHOLE_WORLD = [[[-90, -180], [90, 180]]];

/** One aisstream message, as sent: { MessageType, MetaData: { MMSI, ShipName, latitude, longitude, time_utc }, Message: { [MessageType]: {...} } }. */
export interface AisMessage { MessageType: string; MetaData: Record<string, unknown>; Message: Record<string, Record<string, unknown>> }

export const isMmsi = (s: string) => /^\d{9}$/.test(s);

/**
 * Watches vessels until `signal` aborts or aisstream closes. Calls `onMessage` for each message and `onClose` once, with the reason
 * when it was not our own abort (bad key, network, aisstream's own error message).
 */
export function watchVessels(o: { apiKey: string; mmsi: string[]; signal: AbortSignal; onMessage: (m: AisMessage) => void; onClose: (reason: string | null) => void }) {
  const ws = new WebSocket(AISSTREAM_URL);
  let closed = false;
  const finish = (reason: string | null) => {
    if (closed) return;
    closed = true;
    try { ws.close(); } catch { /* already closed */ }
    o.onClose(reason);
  };
  o.signal.addEventListener('abort', () => finish(null), { once: true });
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ APIKey: o.apiKey, BoundingBoxes: WHOLE_WORLD, FiltersShipMMSI: o.mmsi }));
  });
  ws.addEventListener('message', async (e) => {
    const text = typeof e.data === 'string' ? e.data : e.data instanceof Blob ? await e.data.text() : Buffer.from(e.data as ArrayBuffer).toString('utf8');
    let m: any;
    try { m = JSON.parse(text); } catch { return; }
    if (m?.error) return finish(`aisstream: ${m.error}`);
    // Skips SubscriptionConfirmation and anything else that is not about a vessel.
    if (m?.MessageType && m.MetaData) o.onMessage(m as AisMessage);
  });
  ws.addEventListener('error', () => finish('Could not reach aisstream.io.'));
  ws.addEventListener('close', (e) => finish(e.reason ? `aisstream closed the connection: ${e.reason}` : 'aisstream closed the connection.'));
}
