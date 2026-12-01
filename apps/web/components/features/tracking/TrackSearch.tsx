'use client';
import { useState } from 'react';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { cleanTrackingNumber } from '@/lib/track-link';

/**
 * The search box of the Tracking page: a number (container, B/L, air waybill or parcel) and, if you know it, what kind. Track opens the result of TrackandTrace.com in a new tab
 * through /tracking/go. It is a plain navigation, not a form post: the site's security policy (form-action 'self') rightly keeps a form from sending anyone to another site.
 */
export function TrackSearch({ bad }: { bad: boolean }) {
  const tr = useTr();
  const [number, setNumber] = useState('');
  const [kind, setKind] = useState('auto');
  const [problem, setProblem] = useState(bad);
  function go(e: React.FormEvent) {
    e.preventDefault();
    const n = cleanTrackingNumber(number);
    if (!n) { setProblem(true); return; }
    setProblem(false);
    window.open(`/tracking/go?number=${encodeURIComponent(n)}&kind=${encodeURIComponent(kind)}`, '_blank', 'noopener');
  }
  return (
    <section className="track-search" aria-label={tr('Track a shipment')}>
      <h2><T>Track any shipment</T></h2>
      <p className="muted"><T>Type a container, B/L, air waybill or parcel number. The carrier is detected for you.</T></p>
      <form action="/tracking/go" method="get" className="track-form" onSubmit={go}>
        <label className="track-num"><Icon name="search" size={18} /><span className="visually-hidden"><T>Tracking number</T></span>
          <input name="number" required minLength={4} maxLength={60} autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} placeholder={tr('Container, B/L, AWB or parcel number')} /></label>
        <label><span className="visually-hidden"><T>Kind of number</T></span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="auto">{tr('Detect the carrier')}</option><option value="container">{tr('Container')}</option><option value="aircargo">{tr('Air cargo (AWB)')}</option></select></label>
        <button className="button primary" type="submit"><T>Track</T> <Icon name="arrow" size={16} /></button>
      </form>
      {problem && <p className="form-error" role="alert"><T>That does not look like a tracking number. Use letters and digits only (4 to 40).</T></p>}
      <p className="small muted"><T>The shipping line&apos;s own tracking page opens when the line can be told from the number; otherwise TrackandTrace.com opens. Only the number you type is sent.</T></p>
    </section>
  );
}
