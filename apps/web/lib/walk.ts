/** State of a guided review walk, carried in the URL (no server session, nothing in browser storage). */
export interface Walk {
  scope: 'all' | 'shipment' | 'doc';
  sid: string | null;
  /** Documents already visited in this walk, in order (the last one is where Back goes). */
  seen: string[];
  /** Visited and left with something still open. */
  skip: string[];
  /** Where the walk started; "Back to ..." at the end returns here. */
  from: string;
}

const ID = /^[0-9a-f-]{36}$/i;
const ids = (v: string | undefined) => (v ?? '').split(',').filter((x) => ID.test(x));

export function parseWalk(sp: Record<string, string | undefined>, safe: (s: string | undefined) => string): Walk {
  const scope = sp.scope === 'shipment' || sp.scope === 'doc' ? sp.scope : 'all';
  return { scope, sid: sp.sid && ID.test(sp.sid) ? sp.sid : null, seen: ids(sp.seen), skip: ids(sp.skip), from: safe(sp.from) };
}

export function walkQuery(w: Walk): string {
  const q = new URLSearchParams({ scope: w.scope, from: w.from });
  if (w.sid) q.set('sid', w.sid);
  if (w.seen.length) q.set('seen', w.seen.join(','));
  if (w.skip.length) q.set('skip', w.skip.join(','));
  return q.toString();
}

export const itemHref = (docId: string, w: Walk) => `/review/${docId}?${walkQuery(w)}`;
export const doneHref = (w: Walk) => `/review/done?${walkQuery(w)}`;

/** The API query that lists the items of a walk's scope. */
export function scopeQuery(w: Walk, documentId?: string): string {
  if (w.scope === 'shipment' && w.sid) return `?shipment=${w.sid}`;
  if (w.scope === 'doc' && documentId) return `?document=${documentId}`;
  return '';
}

/** Start of a walk: the first item's address. */
export function startHref(first: string, scope: Walk['scope'], from: string, sid?: string | null): string {
  return itemHref(first, { scope, sid: sid ?? null, seen: [], skip: [], from });
}
