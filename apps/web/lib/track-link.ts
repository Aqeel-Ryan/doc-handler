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
