'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';
import { apiFetch, json } from '@/lib/client';
import { readWords, type CompareCoverage, type CoverageAnswer, type CoverageAsk } from '@/lib/compare';
import type { Resolution } from '@/lib/types';
import type { PlaceKind } from '@/lib/rfq';

/**
 * The owner's coverage rule: a person confirms the coverage of EVERY chosen quote. The dialog shows the coverage as Spot read it, the partner's own sentence, and asks once
 * "This rate covers delivery to <destination>?". The answer the reading suggests is highlighted, so one click confirms it; "No, it stops at…" asks where the rate stops
 * (the same place field as a new RFQ, pre-filled with the place the partner named; a place is never guessed) and says the second-lane review opens. When the partner's sentence has limiting words or names another place (preAnswer null)
 * NOTHING is highlighted but the sentence, and the person has to read it and click. The suggestion is only a suggestion:
 * what is recorded is the person's click, and a different answer is noted.
 */
export function CoverageDialog({ ask, kind, busy, onCancel, onAnswer }: { ask: CoverageAsk; kind: PlaceKind; busy: boolean; onCancel: () => void; onAnswer: (a: CoverageAnswer) => void }) {
  const tr = useTr();
  const [no, setNo] = useState(false);
  const [place, setPlace] = useState<PlaceValue>(emptyPlace);
  const box = useRef<HTMLDivElement>(null);
  const read = readWords(ask.read as CompareCoverage | null);
  useEffect(() => { box.current?.focus(); const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); }; document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc); }, [onCancel]);
  // the place the partner named, looked up the way a typed place is (it is only settled when the lookup is sure; otherwise the person picks)
  useEffect(() => {
    if (!no || !ask.prePlace || place.text) return;
    let live = true;
    void (async () => {
      const r = await apiFetch('/places/resolve', json('POST', { text: ask.prePlace, mode: kind })).catch(() => null);
      if (!live) return;
      if (!r || !r.ok) { setPlace({ ...emptyPlace, text: ask.prePlace }); return; }
      const res = (await r.json()) as Resolution;
      setPlace({ text: ask.prePlace, locode: res.status === 'known' ? res.code : null, resolution: res });
    })();
    return () => { live = false; };
  }, [no, ask.prePlace, kind, place.text]);
  const pre = ask.preAnswer;
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.4)', display: 'grid', placeItems: 'center', zIndex: 50, padding: 16 }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="cov-h" data-testid="coverage-dialog" className="card stack" style={{ background: 'var(--surface, #fff)', maxWidth: 520, width: '100%', padding: 20, borderRadius: 12, gap: 12 }}>
        <h3 id="cov-h" style={{ margin: 0 }} data-testid="coverage-question" dir="auto"><T vars={{ destination: ask.destination }}>{'This rate covers delivery to {destination}?'}</T></h3>
        <div className="stack" style={{ gap: 4 }}>
          <p className="small" style={{ margin: 0 }} data-testid="coverage-read" data-pre={pre ?? 'none'}><b><T>Coverage as read</T>:</b> <TD vars={read.vars}>{read.text}</TD></p>
          {ask.sentence && <blockquote className={pre === null ? 'small' : 'small muted'} style={pre === null ? { margin: 0, padding: '6px 10px', background: '#fef3c7', color: '#1f2937', borderInlineStart: '3px solid #d97706' } : { margin: 0, paddingInlineStart: 10, borderInlineStart: '3px solid var(--line, #d1d5db)' }} data-testid="coverage-sentence" data-highlight={pre === null ? 'yes' : 'no'} dir="auto">{ask.sentence}</blockquote>}
        </div>
        {!no && (
          <>
            <div className="row-wrap">
              <button type="button" className={`button${pre === 'yes' ? ' primary' : ''}`} data-testid="coverage-yes" data-preferred={pre === 'yes' ? 'yes' : 'no'} disabled={busy} onClick={() => onAnswer({ answer: 'yes' })}><Icon name="check" size={16} /><T>Yes</T></button>
              <button type="button" className={`button${pre === 'no' ? ' primary' : ''}`} data-testid="coverage-no" data-preferred={pre === 'no' ? 'yes' : 'no'} disabled={busy} onClick={() => setNo(true)}><T>No, it stops at…</T></button>
              <button type="button" className="button" onClick={onCancel}><T>Cancel</T></button>
            </div>
            {pre === null && <p className="small muted" style={{ margin: 0 }} data-testid="coverage-unanswered-note"><Icon name="info" size={14} /> <T>Read the partner’s words before answering: Spot suggests no answer here.</T></p>}
            {pre === 'no' && <p className="small muted" style={{ margin: 0 }} data-testid="coverage-override-note"><Icon name="info" size={14} /> <T>The partner’s words say the rate stops short. If you answer Yes, it is noted that you overrode the reading.</T></p>}
          </>
        )}
        {no && (
          <div className="stack" style={{ gap: 10 }} data-testid="coverage-no-panel">
            <PlaceField label={tr('Where does the rate stop? (type the place)')} name="coverage-stop" kind={kind} value={place} onChange={setPlace} />
            {pre === 'yes' && <p className="small muted" style={{ margin: 0 }} data-testid="coverage-override-note"><Icon name="info" size={14} /> <T>This differs from what Spot read. It is noted that you overrode the reading.</T></p>}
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
