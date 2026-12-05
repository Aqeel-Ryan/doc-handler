'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Button, Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { PARTY_ROLE_WORDS, type SanctionsHit, type SanctionsStatusData } from './sanctions';

/**
 * The sanctions card for an RFQ page: the "not screened" line, stale-list warnings, and each open possible match with the two decisions. It reads the RFQ's status from the API itself,
 * so any page can embed it with the RFQ id. `canDecide` is a hint (the API's own answer also counts). A name check against the lists the company loaded, not clearance.
 */
export function SanctionsReview({ rfqId, canDecide = false }: { rfqId: string; canDecide?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [data, setData] = useState<SanctionsStatusData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/rfqs/${encodeURIComponent(rfqId)}/sanctions`;
  const load = useCallback(async () => {
    const r = await apiFetch(base).catch(() => null);
    if (r?.ok) setData((await r.json()) as SanctionsStatusData);
  }, [base]);
  useEffect(() => { void load(); }, [load]);

  async function screenNow() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`${base}/screen`, json('POST')).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    await load(); router.refresh();
  }
  if (!data) return <Card as="section" className="section-card" aria-labelledby="sanc-h" data-testid="sanctions-review"><h2 id="sanc-h"><T>Sanctions check</T></h2><p className="muted" style={{ margin: 0 }}><T>Loading.</T></p></Card>;
  const mayDecide = canDecide || data.canDecide;
  return (
    <Card as="section" className="section-card" aria-labelledby="sanc-h" data-testid="sanctions-review">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <h2 id="sanc-h"><T>Sanctions check</T></h2>
        {data.confirmedMatch ? <StatusPill tone="need" icon="ban"><T>Confirmed match: stopped</T></StatusPill>
          : data.blocked ? <StatusPill tone="need" icon="alert"><T>Waiting for a decision</T></StatusPill>
            : data.noLists ? <StatusPill tone="neutral" icon="info"><T>Not screened</T></StatusPill>
              : <StatusPill tone="ok" icon="check"><T>No possible match open</T></StatusPill>}
      </div>
      <p className="muted small" style={{ margin: 0 }} data-testid="sanctions-note"><T>This is a name check against the lists you loaded, not clearance.</T></p>
      {data.notScreenedLine && <p className="notice" style={{ margin: 0 }} data-testid="sanctions-not-screened" role="status"><T>Sanctions lists are not loaded: this was not screened.</T></p>}
      {data.staleLists.map((l) => (
        <p key={l.id} className="notice" style={{ margin: 0 }} data-testid="sanctions-stale" role="status"><T vars={{ name: l.name, days: l.ageDays }}>{'The list “{name}” is {days|day} old, older than you allow. The check may miss recent additions.'}</T></p>
      ))}
      {data.confirmedMatch && (
        <p className="notice" style={{ margin: 0 }} data-testid="sanctions-confirmed" role="status"><T>A match was confirmed. This RFQ is stopped: nothing can be sent for it, and the named reviewers have been told.</T></p>
      )}
      {data.confirmedHits.map((h) => <HitFacts key={h.id} hit={h} />)}
      {data.openHits.map((h) => <Hit key={h.id} hit={h} canDecide={mayDecide} noReviewer={data.noReviewer === true} onDone={async () => { await load(); router.refresh(); }} />)}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><Button icon="search" disabled={busy} onClick={() => void screenNow()} data-testid="sanctions-screen"><T>Check now</T></Button></div>
    </Card>
  );
}

function HitFacts({ hit }: { hit: SanctionsHit }) {
  return (
    <div className="stack" data-testid="sanctions-hit" data-status={hit.status} style={{ gap: 6 }}>
      <p style={{ margin: 0 }}>
        <b>{PARTY_ROLE_WORDS[hit.partyRole] ? <TD>{PARTY_ROLE_WORDS[hit.partyRole]!}</TD> : hit.partyRole}</b>{': '}<span dir="auto" data-testid="hit-party">{hit.partyName}</span>
      </p>
      {hit.partyRole === 'country' || hit.partyRole.endsWith('_country') ? (
        <p style={{ margin: 0 }}><T>This country is on the list of blocked countries the Owner keeps.</T></p>
      ) : (
        <>
          <p style={{ margin: 0 }}><T>Possible match with</T>{' '}<b dir="auto" data-testid="hit-entry">{hit.entryName}</b>{hit.entryRef && <> <span className="muted">(<Latin>{hit.entryRef}</Latin>)</span></>}</p>
          <p className="muted small" style={{ margin: 0 }}>
            <T vars={{ list: hit.listName, date: hit.listDate ?? '-', score: Math.round(hit.score * 100) }}>{'List: {list}, dated {date}. How alike the names are: {score}%.'}</T>
            {hit.entryCountry && <>{' '}<T vars={{ country: hit.entryCountry }}>{'Country on the list: {country}.'}</T></>}
          </p>
          {hit.remarks && <p className="small" style={{ margin: 0 }} dir="auto" data-testid="hit-remarks">{hit.remarks}</p>}
        </>
      )}
      {hit.note && <p className="muted small" style={{ margin: 0 }} dir="auto">{hit.note}</p>}
    </div>
  );
}

export function Hit({ hit, canDecide, noReviewer = false, onDone }: { hit: SanctionsHit; canDecide: boolean; noReviewer?: boolean; onDone: () => Promise<void> }) {
  const tr = useTr();
  const [mode, setMode] = useState<'not_same' | 'confirmed' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const long = note.trim().length >= 10;
  async function submit() {
    if (!mode || !long) return;
    setBusy(true); setErr(null);
    const r = await apiFetch(`/sanctions/hits/${encodeURIComponent(hit.id)}/decide`, json('POST', { decision: mode, note: note.trim() })).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    await onDone();
  }
  return (
    <div className="stack" data-testid="sanctions-open-hit" style={{ borderBlockStart: '1px solid var(--line, #ddd)', paddingBlockStart: 12 }}>
      <HitFacts hit={hit} />
      {canDecide ? (
        <>
          {!mode && (
            <div className="row-wrap">
              <Button icon="check" onClick={() => setMode('not_same')} data-testid="hit-not-same"><T>Not the same party</T></Button>
              <Button variant="danger" icon="ban" onClick={() => setMode('confirmed')} data-testid="hit-confirmed"><T>Confirmed match</T></Button>
            </div>
          )}
          {mode && (
            <div className="stack">
              {mode === 'confirmed'
                ? <p className="notice" style={{ margin: 0 }} data-testid="hit-confirm-warning"><T>Confirming a match stops this RFQ: nothing can be sent for it, and the named reviewers are told.</T></p>
                : <p className="muted" style={{ margin: 0 }}><T>This clears the possible match. It is not asked again unless the listed entry changes.</T></p>}
              <label className="field"><span><T>Why? (at least 10 characters; kept with your name)</T></span>
                <textarea className="input" name="sanctionsNote" rows={3} value={note} onChange={(e) => setNote(e.target.value)} data-testid="hit-note" /></label>
              <div className="row-wrap">
                <Button variant={mode === 'confirmed' ? 'danger' : 'primary'} disabled={!long || busy} onClick={() => void submit()} data-testid="hit-submit">{mode === 'confirmed' ? <T>Confirm the match</T> : <T>Clear it: not the same party</T>}</Button>
                <Button variant="link" onClick={() => { setMode(null); setNote(''); setErr(null); }}><T>Cancel</T></Button>
              </div>
              {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
            </div>
          )}
        </>
      ) : <p className="muted small" style={{ margin: 0 }} data-testid="hit-cannot"><Icon name="lock" size={16} /> {noReviewer ? <T>Nobody is named to review sanctions matches yet. Ask the Owner to name a reviewer.</T> : <T>Only a person the Owner named can decide this.</T>}</p>}
    </div>
  );
}
