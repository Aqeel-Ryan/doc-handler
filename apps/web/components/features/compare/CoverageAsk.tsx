'use client';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';
import { apiFetch, json } from '@/lib/client';
import { readWords, type CompareCoverage, type CoverageAsk as Ask } from '@/lib/compare';
import type { Resolution } from '@/lib/types';
import type { PlaceKind } from '@/lib/rfq';

/** The person's answer to one coverage question, as held on the screen: nothing until they pick Yes or No (the radios start empty); a No also holds the place the rate stops at. */
export type CoverageValue = { answer: 'yes' } | { answer: 'no'; place: PlaceValue } | null;

/**
 * The owner's coverage rule: a person confirms the coverage of EVERY chosen quote. Shown inside "Review the price" for the option picked: the coverage as Spot read it, the partner's own sentence, and what Spot's
 * reading suggests, all as TEXT. Yes / No start empty: the suggestion is never selected for the person; what is recorded is their answer, and a different one is noted. "No" asks where the rate stops (the same place field as a
 * new RFQ, pre-filled with the place the partner named; a place is never guessed) and says the second-lane review opens.
 */
export function CoverageAsk({ rfqId, ask, kind, value, onChange }: { rfqId: string; ask: Ask; kind: PlaceKind; value: CoverageValue; onChange: (v: CoverageValue) => void }) {
  const tr = useTr();
  const [place, setPlace] = useState<PlaceValue>(emptyPlace);
  const read = readWords(ask.read as CompareCoverage | null);
  const no = value?.answer === 'no';
  // the place the partner named, looked up the way a typed place is (it is only settled when the lookup is sure; otherwise the person picks)
  useEffect(() => {
    if (!no || !ask.prePlace || place.text) return;
    let live = true;
    void (async () => {
      const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/places/resolve`, json('POST', { text: ask.prePlace, mode: kind })).catch(() => null);
      if (!live) return;
      const p: PlaceValue = !r || !r.ok ? { ...emptyPlace, text: ask.prePlace } : await (async () => { const res = (await r.json()) as Resolution; return { text: ask.prePlace, locode: res.status === 'known' ? res.code : null, resolution: res }; })();
      setPlace(p); onChange({ answer: 'no', place: p });
    })();
    return () => { live = false; };
  }, [no, ask.prePlace, kind, rfqId]);
  const pre = ask.preAnswer;
  return (
    <div className="stack" data-testid="coverage-ask" data-quote={ask.quoteId} style={{ gap: 8, border: '1px solid var(--line, #d1d5db)', borderRadius: 8, padding: 12 }}>
      <h3 style={{ margin: 0 }} data-testid="coverage-question" dir="auto"><T vars={{ destination: ask.destination }}>{'This rate covers delivery to {destination}?'}</T></h3>
      <p className="small" style={{ margin: 0 }} data-testid="coverage-read" data-pre={pre ?? 'none'}><b><T>Coverage as read</T>:</b> <TD vars={read.vars}>{read.text}</TD></p>
      {ask.sentence && <blockquote className={pre === null ? 'small' : 'small muted'} style={pre === null ? { margin: 0, padding: '6px 10px', background: '#fef3c7', color: '#1f2937', borderInlineStart: '3px solid #d97706' } : { margin: 0, paddingInlineStart: 10, borderInlineStart: '3px solid var(--line, #d1d5db)' }} data-testid="coverage-sentence" data-highlight={pre === null ? 'yes' : 'no'} dir="auto">{ask.sentence}</blockquote>}
      <p className="small muted" style={{ margin: 0 }} data-testid="coverage-pre-read" data-pre={pre ?? 'none'}><Icon name="info" size={14} /> {pre === 'yes' ? <T>Spot’s reading of the partner’s words: Yes. It is only a suggestion: you answer.</T> : pre === 'no' ? <T>Spot’s reading of the partner’s words: the rate stops short. It is only a suggestion: you answer.</T> : <T>Read the partner’s words before answering: Spot suggests no answer here.</T>}</p>
      <div className="row-wrap">
        <label className="check-row"><input type="radio" name={`coverage-${ask.quoteId}`} data-testid="coverage-yes" checked={value?.answer === 'yes'} onChange={() => onChange({ answer: 'yes' })} /><span><T>Yes</T></span></label>
        <label className="check-row"><input type="radio" name={`coverage-${ask.quoteId}`} data-testid="coverage-no" checked={no} onChange={() => onChange({ answer: 'no', place })} /><span><T>No, it stops at…</T></span></label>
      </div>
      {no && (
        <div className="stack" style={{ gap: 10 }} data-testid="coverage-no-panel">
          <PlaceField label={tr('Where does the rate stop? (type the place)')} name={`coverage-stop-${ask.quoteId}`} kind={kind} value={place} onChange={(p) => { setPlace(p); onChange({ answer: 'no', place: p }); }} confirmPath={`/rfqs/${encodeURIComponent(rfqId)}/quotes/${encodeURIComponent(ask.quoteId)}/places/confirm`} />
          {pre === 'yes' && <p className="small muted" style={{ margin: 0 }} data-testid="coverage-override-note"><Icon name="info" size={14} /> <T>This differs from what Spot read. It is noted that you overrode the reading.</T></p>}
          <p className="note-box" style={{ margin: 0 }}><Icon name="info" /><span><T>Spot will open the second-lane review.</T></span></p>
        </div>
      )}
      {value?.answer === 'yes' && pre === 'no' && <p className="small muted" style={{ margin: 0 }} data-testid="coverage-override-note"><Icon name="info" size={14} /> <T>The partner’s words say the rate stops short. If you answer Yes, it is noted that you overrode the reading.</T></p>}
    </div>
  );
}
