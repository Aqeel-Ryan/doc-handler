/** The result page of TrackandTrace.com, the page that opens after its own search box: it detects the carrier from the number, or takes the kind you name. */
export const TRACK_KINDS = ['auto', 'container', 'aircargo'] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

/** What a tracking number may look like: letters, digits and the dashes (and spaces, which are dropped) people type (container, B/L, AWB, parcel). Anything else is not sent. */
export function cleanTrackingNumber(raw: string | null | undefined): string | null {
  const n = (raw ?? '').trim().replace(/\s+/g, '');
  return /^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/.test(n) ? n : null;
}

/** The address TrackandTrace.com shows its result at for this number. Null when the number is not plausible. Only the number and the kind leave MARSA. */
export function trackAndTraceUrl(number: string | null | undefined, kind: TrackKind = 'auto'): string | null {
  const n = cleanTrackingNumber(number);
  if (!n) return null;
  const p = new URLSearchParams({ track: n });
  if (kind !== 'auto') { p.set('carrier', kind); p.set('autodetect', 'true'); }
  return `https://trackandtrace.com/track.html?${p}`;
}

/**
 * The shipping line's OWN tracking page, when the number says which line it is. A container number starts with four letters that name its owner (ISO 6346): MSCU is MSC, MAEU or MRKU Maersk.
 * Those letters are used for a container number (4 letters + 7 digits) and for a B/L that starts with the line's own letters. A prefix we do not know, or a line whose page cannot be filled in from
 * an address, falls back to TrackandTrace.com. The lines can change their addresses: a link that stops working is a one-line fix here.
 */
const LINES: Array<{ prefixes: string[]; url: (n: string) => string }> = [
  { prefixes: ['MAEU', 'MSKU', 'MRKU', 'MRSU', 'SUDU'], url: (n) => `https://www.maersk.com/tracking/${n}` },
  { prefixes: ['MSCU', 'MEDU', 'MSMU'], url: (n) => `https://www.msc.com/en/track-a-shipment?trackingNumber=${n}` },
  { prefixes: ['CMDU', 'CMAU', 'CGMU', 'APHU'], url: (n) => `https://www.cma-cgm.com/ebusiness/tracking/search?SearchBy=Container&Reference=${n}` },
  { prefixes: ['HLCU', 'HLXU', 'HLBU'], url: (n) => `https://www.hapag-lloyd.com/en/online-business/track/track-by-container-solution.html?container=${n}` },
  { prefixes: ['ONEY', 'ONEU'], url: (n) => `https://ecomm.one-line.com/one-ecom/manage-shipment/cargo-tracking?trakNoParam=${n}` },
  { prefixes: ['COSU', 'CBHU', 'CSLU'], url: (n) => `https://elines.coscoshipping.com/ebusiness/cargoTracking?trackingType=CONTAINER&number=${n}` },
  { prefixes: ['ZIMU', 'ZCSU'], url: (n) => `https://www.zim.com/tools/track-a-shipment?consnumber=${n}` },
];

export function carrierTrackUrl(number: string | null | undefined): string | null {
  const n = cleanTrackingNumber(number)?.toUpperCase();
  if (!n) return null;
  const isContainer = /^[A-Z]{4}\d{7}$/.test(n);
  const isLineBill = /^[A-Z]{4}[A-Z0-9]{6,20}$/.test(n);   // a B/L number that starts with the line's letters
  if (!isContainer && !isLineBill) return null;
  const line = LINES.find((l) => l.prefixes.includes(n.slice(0, 4)));
  return line ? line.url(encodeURIComponent(n)) : null;
}

/** Where Track sends the person: the line's own page when it can be told, else TrackandTrace.com. Air cargo always goes to TrackandTrace.com (the airline is told by its 3-digit prefix there). */
export function trackDestination(number: string | null | undefined, kind: TrackKind = 'auto'): { url: string; via: 'carrier' | 'trackandtrace' } | null {
  if (kind !== 'aircargo') { const c = carrierTrackUrl(number); if (c) return { url: c, via: 'carrier' }; }
  const t = trackAndTraceUrl(number, kind);
  return t ? { url: t, via: 'trackandtrace' } : null;
}
