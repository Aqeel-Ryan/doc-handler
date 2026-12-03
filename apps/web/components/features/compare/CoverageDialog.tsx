'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';
import type { CoverageAnswer } from '@/lib/compare';
import type { PlaceKind } from '@/lib/rfq';

/**
 * The owner's coverage safeguard: when a partner's quote does not say where its rate stops, choosing it asks once whether the rate covers delivery to the RFQ's destination.
 * Yes is recorded. No asks where the rate stops (the same place field as a new RFQ: a place is never guessed) and says the second-lane review opens.
 */
export function CoverageDialog({ destination, kind, busy, onCancel, onAnswer }: { destination: string; kind: PlaceKind; busy: boolean; onCancel: () => void; onAnswer: (a: CoverageAnswer) => void }) {
  const tr = useTr();
  const [no, setNo] = useState(false);
  const [place, setPlace] = useState<PlaceValue>(emptyPlace);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, [onCancel]);
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'grid', placeItems: 'center', zIndex: 50, padding: 16 }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="cov-h" data-testid="coverage-dialog" className="card stack" style={{ background: 'var(--surface, #fff)', maxWidth: 480, width: '100%', padding: 20, borderRadius: 12, gap: 12 }}>
        <h3 id="cov-h" style={{ margin: 0 }} data-testid="coverage-question" dir="auto"><T vars={{ destination }}>{'Does this rate cover delivery to {destination}?'}</T></h3>
        <p className="small muted" style={{ margin: 0 }}><T>The partner did not say where this rate stops.</T></p>
        {!no && (
          <div className="row-wrap">
            <button type="button" className="button primary" data-testid="coverage-yes" disabled={busy} onClick={() => onAnswer({ answer: 'yes' })}><Icon name="check" size={16} /><T>Yes</T></button>
            <button type="button" className="button" data-testid="coverage-no" disabled={busy} onClick={() => setNo(true)}><T>No</T></button>
            <button type="button" className="button" onClick={onCancel}><T>Cancel</T></button>
          </div>
        )}
        {no && (
          <div className="stack" style={{ gap: 10 }} data-testid="coverage-no-panel">
            <PlaceField label={tr('Where does the rate stop? (type the place)')} name="coverage-stop" kind={kind} value={place} onChange={setPlace} />
            <p className="note-box" style={{ margin: 0 }}><Icon name="info" /><span><T>Spot will open the second-lane review.</T></span></p>
            <div className="row-wrap">
              <button type="button" className="button primary" data-testid="coverage-no-confirm" disabled={busy || !place.locode} onClick={() => onAnswer({ answer: 'no', place: place.text.trim() })}><Icon name="check" size={16} /><T>Choose this option</T></button>
              <button type="button" className="button" onClick={() => setNo(false)}><T>Back</T></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
