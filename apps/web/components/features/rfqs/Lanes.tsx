'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { equipmentBody, equipmentText, flagEmoji, MODE_META, placeText } from '@/lib/rfq';
import type { LaneReviewView, LanePlace, Mode, RfqLane } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { T, TD, useLang, useTr, useZone } from '@/components/T';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';
import { ModePicker } from '@/components/features/rfqs/ModePicker';
import { AutoTag, UndoButton } from '@/components/features/rfqs/AutoAnswers';
import { EquipmentFields } from '@/components/features/rfqs/CargoFields';

/** "4 Dec" in the reader's language (Latin digits in both). */
function dayMonth(iso: string | null, lang: 'en' | 'ar', timeZone: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone }).format(d);
}

function Place({ p }: { p: LanePlace }) {
  const t = placeText(p);
  return (
    <span className="lane-part">
      {p.status === 'known' && p.locode && <span className="flag" aria-hidden>{flagEmoji(p.locode.slice(0, 2))}</span>}
      <Latin>{t.text || '-'}</Latin>{!t.confirmed && t.text && <span className="chip"><T>to confirm</T></span>}
    </span>
  );
}

const placeValueOf = (p: LanePlace | undefined): PlaceValue => (p && p.status === 'known' && p.locode ? { text: p.text ?? p.name ?? p.locode, locode: p.locode, resolution: { status: 'known', code: p.locode, name: p.name ?? p.locode, country: p.locode.slice(0, 2) } } : emptyPlace);

/** Where the person is told what to do about the lanes: the review cards, the lane lines, and the add / remove controls. Everything is read-only once a quotation was sent. */
export function Lanes({ rfqId, canEdit, lanes, reviews, quotationSent, transshipment }: { rfqId: string; canEdit: boolean; lanes: RfqLane[]; reviews: LaneReviewView[]; quotationSent: boolean; transshipment: string }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | { fromCode: string | null; fromName: string | null }>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const second = lanes.find((l) => l.seq === 2) ?? null;
  const first = lanes[0];
  const open = reviews.filter((r) => r.state === 'open');
  const answered = reviews.filter((r) => r.state === 'answered');
  const needsLane = !second && answered.some((r) => r.answer === 'add_lane');
  const can = canEdit && !quotationSent;

  async function post(path: string, body: unknown, what: string): Promise<Response | null> {
    setBusy(what); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}${path}`, json('POST', body)).catch(() => null);
    setBusy(null);
    if (!r) { setErr(tr('The service is not answering. Try again in a moment.')); return null; }
    if (!r.ok) { setErr(await errorText(r)); return null; }
    return r;
  }
  async function answer(rv: LaneReviewView, a: 'one_lane_enough' | 'add_lane') {
    const r = await post(`/reviews/${rv.id}/answer`, { answer: a }, `${rv.id}:${a}`);
    if (!r) return;
    const done = (await r.json()) as { prefill: { from: { locode: string; name: string } | null } | null };
    if (a === 'add_lane') setAdding({ fromCode: done.prefill?.from?.locode ?? null, fromName: done.prefill?.from?.name ?? null });
    router.refresh();
  }
  async function reopen(rv: LaneReviewView) { if (await post(`/reviews/${rv.id}/reopen`, {}, `${rv.id}:reopen`)) router.refresh(); }
  async function removeSecond() {
    if (!second?.id) return;
    setBusy('remove'); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/lanes/${encodeURIComponent(second.id)}`, { method: 'DELETE' }).catch(() => null);
    setBusy(null);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    setConfirmRemove(false);
    router.refresh();
  }

  const stopText = (rv: LaneReviewView) => (rv.stopsAt
    ? <T vars={{ place: rv.stopsAt.name }}>{'This rate stops at {place}. Does this RFQ need a second lane?'}</T>
    : <T>This rate stops short of the destination. Does this RFQ need a second lane?</T>);

  return (
    <>
      {open.map((rv) => (
        <Card key={rv.id} as="section" className="section-card" aria-labelledby={`rv-${rv.id}`} data-testid="lane-review" data-kind={rv.kind} data-state="open">
          <h2 id={`rv-${rv.id}`} style={{ fontSize: '1.05rem' }}><Icon name="alert" size={18} /> {rv.kind === 'price_stops_short' ? stopText(rv) : <T vars={{ phrase: rv.evidence ?? '' }}>{"The customer's mail names a second leg ({phrase}). Does this RFQ need a second lane?"}</T>}</h2>
          {rv.evidence && (
            <blockquote className="note-box" data-testid="review-evidence" dir="auto" style={{ margin: 0 }}>
              “{rv.evidence}”
              {rv.kind === 'price_stops_short' && rv.quote?.partnerName && <div className="muted small"><T>From</T> <span dir="auto">{rv.quote.partnerName}</span></div>}
            </blockquote>
          )}
          {rv.kind === 'customer_named_second_leg' && <p className="muted small" style={{ margin: 0 }}><T>Spot has not made a second lane: you decide.</T></p>}
          {quotationSent ? <p className="muted" style={{ margin: 0 }} data-testid="review-locked"><T>A quotation was sent, so this review can no longer be answered.</T></p> : canEdit && (
            <div className="row-wrap">
              <button type="button" className="button" data-testid="review-one-lane" disabled={busy !== null} onClick={() => void answer(rv, 'one_lane_enough')}><Icon name="check" size={16} /><T>No, one lane is enough</T></button>
              <button type="button" className="button primary" data-testid="review-add-lane" disabled={busy !== null} onClick={() => void answer(rv, 'add_lane')}><Icon name="plus" size={16} /><T>Yes, add a lane</T></button>
            </div>
          )}
          {rv.kind === 'price_stops_short' && <p className="muted small" style={{ margin: 0 }}><T>If you say one lane is enough, this quote is marked as not reaching the destination: it is never the cheaper one or marked Lowest price.</T></p>}
        </Card>
      ))}

      {answered.map((rv) => (
        <p key={rv.id} className="status-line ok" data-testid="review-answered" data-answer={rv.answer ?? ''} style={{ margin: 0, flexWrap: 'wrap' }}>
          <Icon name="check" size={18} />
          <span dir="auto">
            {rv.answer === 'one_lane_enough'
              ? <T vars={{ name: rv.answeredByName ?? '', date: dayMonth(rv.answeredAt, lang, zone) }}>{'Answered by {name} on {date}: one lane is enough'}</T>
              : <T vars={{ name: rv.answeredByName ?? '', date: dayMonth(rv.answeredAt, lang, zone) }}>{'Answered by {name} on {date}: a second lane is needed'}</T>}
            {rv.kind === 'price_stops_short' && rv.stopsAt && <> (<T vars={{ place: rv.stopsAt.name }}>{'the rate stops at {place}'}</T>)</>}
          </span>
          {rv.basis === 'carried' && <b data-testid="auto-tag" data-basis="carried"><AutoTag basis="carried" /></b>}
          {rv.basis === 'carried' && can && <UndoButton rfqId={rfqId} field="second_lane" target={rv.id} />}
          {can && <button type="button" className="button small" data-testid="review-change" disabled={busy !== null} onClick={() => void reopen(rv)}><T>Change my answer</T></button>}
        </p>
      ))}

      {needsLane && !adding && (
        <div className="notice" data-testid="second-lane-needed" role="status">
          <T>You said a second lane is needed: add it.</T>{' '}
          {can && <button type="button" className="button small" data-testid="needed-add" onClick={() => setAdding({ fromCode: null, fromName: null })}><T>Add a second lane</T></button>}
        </div>
      )}

      <Card as="section" className="section-card" aria-labelledby="lane-h" data-testid="lanes">
        <h2 id="lane-h">{second ? <T>Lanes</T> : <T>Lane</T>}</h2>
        {lanes.length === 0 && <p className="muted" style={{ margin: 0 }}><T>No lane yet.</T></p>}
        {lanes.map((l) => (
          <div key={l.seq} className="stack" style={{ gap: 4 }}>
            {second && <div className="eyebrow"><T vars={{ n: l.seq }}>{'Lane {n}'}</T></div>}
            <div className="lane-line" data-testid={l.seq === 1 ? 'lane' : `lane-${l.seq}`}>
              <span className="mode-line"><Icon name={MODE_META[l.mode].icon} /><b><TD>{MODE_META[l.mode].label}</TD></b></span>
              <Place p={l.origin} /><Icon name="arrow" size={16} /><Place p={l.dest} />
            </div>
            {equipmentText(l.mode, l.equipment, tr) && <p className="muted" style={{ margin: 0 }} dir="auto">{equipmentText(l.mode, l.equipment, tr)}</p>}
          </div>
        ))}
        {transshipment && <p style={{ margin: 0 }}><b><T>Transshipment</T>:</b> {transshipment}</p>}   {/* round 5.4 (P3): nothing to say, nothing shown */}

        {quotationSent && <p className="muted" style={{ margin: 0 }} data-testid="lanes-locked"><T>A quotation was sent, so the lanes can no longer be changed.</T></p>}
        {can && !second && first && !adding && (
          <div><button type="button" className="button" data-testid="add-second-lane" onClick={() => setAdding({ fromCode: null, fromName: null })}><Icon name="plus" size={16} /><T>Add a second lane</T></button></div>
        )}
        {can && second && !confirmRemove && (
          <div><button type="button" className="button" data-testid="remove-second-lane" onClick={() => setConfirmRemove(true)}><Icon name="x" size={16} /><T>Remove the second lane</T></button></div>
        )}
        {can && second && confirmRemove && (
          <div className="notice" data-testid="remove-confirm" role="alert">
            <p style={{ margin: '0 0 8px' }}><T>Remove the second lane? The prices partners gave for it are set aside, the chosen option is cleared, and the prices are compared again.</T></p>
            <div className="row-wrap">
              <button type="button" className="button primary" data-testid="remove-yes" disabled={busy !== null} onClick={() => void removeSecond()}><T>Yes, remove it</T></button>
              <button type="button" className="button" onClick={() => setConfirmRemove(false)}><T>Keep it</T></button>
            </div>
          </div>
        )}
        {err && <p className="form-error" role="alert" data-testid="lanes-error" style={{ margin: 0 }}>{err}</p>}
        {can && adding && first && <AddLane rfqId={rfqId} first={first} prefill={adding} onDone={() => { setAdding(null); router.refresh(); }} onCancel={() => setAdding(null)} />}
      </Card>
    </>
  );
}

/** The add-lane form: mode, from, to and the mode's equipment. "From" is locked to where lane 1 ends unless the person unlocks it (then lane 1 ends there too). A place the first rate stops at pre-fills it, unlocked. */
function AddLane({ rfqId, first, prefill, onDone, onCancel }: { rfqId: string; first: RfqLane; prefill: { fromCode: string | null; fromName: string | null }; onDone: () => void; onCancel: () => void }) {
  const tr = useTr();
  const lane1End = placeValueOf(first.dest);
  const pre: PlaceValue = prefill.fromCode && prefill.fromCode !== first.dest.locode ? { text: prefill.fromName ?? prefill.fromCode, locode: prefill.fromCode, resolution: { status: 'known', code: prefill.fromCode, name: prefill.fromName ?? prefill.fromCode, country: prefill.fromCode.slice(0, 2) } } : lane1End;
  const [mode, setMode] = useState<Mode | null>(null);
  const [unlocked, setUnlocked] = useState(!lane1End.locode || pre !== lane1End);
  const [from, setFrom] = useState<PlaceValue>(pre);
  const [to, setTo] = useState<PlaceValue>(emptyPlace);
  const [equip, setEquip] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const changesFirst = unlocked && !!from.locode && from.locode !== first.dest.locode;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!mode) return setErr(tr('Choose the mode of the second lane.'));
    if (!from.text.trim() || !to.text.trim()) return setErr(tr('Type where the second lane starts and where it ends.'));
    setBusy(true); setErr(null);
    const body = { mode, originText: from.text.trim(), originLocode: from.locode ?? undefined, destText: to.text.trim(), destLocode: to.locode ?? undefined, equipment: equipmentBody(mode, equip), alsoUpdateFirst: changesFirst };
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/lanes`, json('POST', body)).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    onDone();
  }

  return (
    <form className="form-stack" onSubmit={save} noValidate data-testid="add-lane-form">
      <h3 style={{ margin: 0 }}><T>The second lane</T></h3>
      <ModePicker value={mode} onChange={(m) => { setMode(m); setEquip({}); }} />
      <div className="row-2 lane-places">
        {unlocked ? (
          <div className="stack">
            <PlaceField label={tr('From')} name="lane2From" kind={mode ? MODE_META[mode].place : 'sea'} value={from} onChange={setFrom} confirmPath={`/rfqs/${encodeURIComponent(rfqId)}/places/confirm`} />
            {changesFirst && <p className="muted small" style={{ margin: 0 }} data-testid="first-lane-follows"><T>Lane 1 will end here too, so the two lanes join.</T></p>}
            {lane1End.locode && <button type="button" className="button small" onClick={() => { setUnlocked(false); setFrom(lane1End); }}><T>Start where lane 1 ends</T></button>}
          </div>
        ) : (
          <div className="field" data-testid="from-locked">
            <span><T>From</T></span>
            <p className="place-line" style={{ margin: 0 }}><Icon name="check" size={18} /><span dir="auto">{from.text}</span> <b className="mono" dir="ltr">{from.locode}</b></p>
            <p className="muted small" style={{ margin: 0 }}><T>Where lane 1 ends. The lanes must join.</T></p>
            <button type="button" className="button small" data-testid="unlock-from" onClick={() => setUnlocked(true)}><T>Start somewhere else (lane 1 ends there too)</T></button>
          </div>
        )}
        <PlaceField label={tr('To')} name="lane2Dest" kind={mode ? MODE_META[mode].place : 'sea'} value={to} onChange={setTo} confirmPath={`/rfqs/${encodeURIComponent(rfqId)}/places/confirm`} />
      </div>
      {mode ? <EquipmentFields mode={mode} value={equip} onChange={setEquip} /> : <p className="muted small" style={{ margin: 0 }}><T>Choose a mode to see what to fill in for it.</T></p>}
      {err && <p className="form-error" role="alert" data-testid="add-lane-error" style={{ margin: 0 }}>{err}</p>}
      <div className="save-row">
        <button type="submit" className="button primary" disabled={busy} data-testid="add-lane-save"><Icon name="check" /><T>Add the second lane</T></button>
        <button type="button" className="button" onClick={onCancel}><T>Cancel</T></button>
      </div>
    </form>
  );
}
