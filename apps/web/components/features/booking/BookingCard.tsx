'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { BOOKING_DECLINE_REASONS, LEG_STATE_WORDS, PROTECTION_DECLINE_REASONS, SKIP_REASONS, type BookingData, type BookingLeg } from '@/lib/booking';
import type { PendingAnswer, PendingChoice } from '@/lib/choices';
import { Card, Icon, StatusPill, type Tone } from '@/components/ui';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { AskOnce } from '@/components/features/choices/AskOnce';
import { DraftFooter } from '@/components/features/quotation/DraftFooter';

const TONE: Record<string, Tone> = { asking: 'need', protection_drafted: 'need', protection_sent: 'wait', reply_in: 'need', skip_pending: 'wait', ready: 'need', confirmed: 'ok', protection_declined: 'need', booking_declined: 'need', cancelled: 'neutral' };

/**
 * AFTER WON: the Booking card (round 2.3; docs/plans/AFTER-WON.md as reconciled), below the Outcome card of a won RFQ. One partner (one "leg") at a time, ONE question or ONE next button at a time (decision 29).
 * Nothing here sends mail by itself: "Write the booking confirmation" makes a DRAFT, and a person reads it and presses Send (the one Send route, with every check). "Booking confirmed" means a person sent the
 * confirmation to the partner; it is not the partner's guarantee, and the card says so.
 */
export function BookingCard({ rfqId, data }: { rfqId: string; data: BookingData }) {
  const tr = useTr();
  const router = useRouter();
  const base = `/rfqs/${encodeURIComponent(rfqId)}/booking`;
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // ask-once choice 1 (decision 38): asked here, the first time this person holds a won RFQ
  const [asking, setAsking] = useState<PendingChoice[] | null>(null);
  useEffect(() => {
    if (!data.canEdit) return;
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=passed_on_moment').catch(() => null);
      if (live && r?.ok) { const p = (await r.json()) as PendingAnswer; if (p.choices.length) setAsking(p.choices); }
    })();
    return () => { live = false; };
  }, [data.canEdit]);
  async function post(path: string, body?: unknown): Promise<boolean> {
    setBusy(true); setErr(null);
    const r = await apiFetch(`${base}/${path}`, json('POST', body ?? {})).catch(() => null);
    setBusy(false);
    if (!r) { setErr(tr('The service is not answering. Try again in a moment.')); return false; }
    if (!r.ok) { setErr(await errorText(r)); return false; }
    router.refresh();
    return true;
  }
  const sh = data.parties.find((p) => p.role === 'shipper'), co = data.parties.find((p) => p.role === 'consignee');
  const needsParties = data.legs.some((l) => l.state === 'ready' && !l.confirmation.messageId);
  return (
    <Card as="section" className="section-card" aria-labelledby="booking-h" data-testid="booking-card">
      <h2 id="booking-h"><T>Booking</T></h2>
      {data.allConfirmed && (
        <div className="row-wrap" data-testid="booking-confirmed">
          <StatusPill tone="ok" large icon="check"><T>Booking confirmed</T></StatusPill>
          <span className="muted small"><T>You sent the booking confirmation to the partner. This is not the partner’s guarantee: their reply, with the booking number, comes next.</T></span>
        </div>
      )}
      {data.passedOnAt && (
        <p className="notice" role="status" data-testid="passed-on-note">
          <T>This RFQ is now in “Passed on by me”. It is still yours and you can still work on it.</T>{' '}
          <Link href="/rfqs?scope=passed&tab=all" data-testid="passed-on-link"><T>Open the list</T></Link>
        </p>
      )}
      {asking && <AskOnce inline choices={asking} onDone={() => { setAsking(null); router.refresh(); }} />}
      {needsParties && data.canEdit && (
        <div className="stack" style={{ gap: 6 }} data-testid="booking-parties">
          <p style={{ margin: 0 }}><b><T>Shipper and consignee</T></b></p>
          {data.missing.length > 0 ? (
            <p className="notice" role="status" data-testid="parties-missing"><T>Name the shipper and the consignee in the Parties section of this page. The partner sees them only in the booking confirmation.</T></p>
          ) : (
            <>
              <ul className="plain-list" style={{ margin: 0 }}>
                {[sh, co, ...data.parties.filter((p) => p.role === 'notify')].filter((p): p is NonNullable<typeof sh> => !!p).map((p) => (
                  <li key={p.role} dir="auto"><span className="muted">{p.role === 'shipper' ? tr('Shipper') : p.role === 'consignee' ? tr('Consignee') : tr('Notify party')}:</span> {p.name}{p.country ? `, ${p.country}` : ''}{p.address ? `, ${p.address}` : ''}</li>
                ))}
              </ul>
              {!data.partiesConfirmed
                ? <div className="row-wrap"><button type="button" className="button primary" disabled={busy} onClick={() => void post('parties/confirm')} data-testid="parties-confirm"><Icon name="check" size={16} /><T>Looks right</T></button></div>
                : <p className="muted small" style={{ margin: 0 }} data-testid="parties-confirmed"><T>You checked these.</T></p>}
            </>
          )}
        </div>
      )}
      {err && <p className="form-error" role="alert" data-testid="booking-error">{err}</p>}
      {data.legs.map((l) => <Leg key={l.id} rfqId={rfqId} data={data} l={l} post={post} busy={busy} />)}
      {data.anyConfirmed && (
        <div className="stack" style={{ gap: 6 }} data-testid="handover-links">
          <p style={{ margin: 0 }}><b><T>Hand-over documents</T></b></p>
          <div className="row-wrap">
            <a className="button" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/handover/operations.pdf`} target="_blank" rel="noreferrer" data-testid="handover-ops-pdf"><Icon name="file" /><T>For operations (PDF)</T></a>
            <a className="button" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/handover/operations.csv`} data-testid="handover-ops-csv"><Icon name="file" /><T>For operations (CSV)</T></a>
            <a className="button" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/handover/accounts.pdf`} target="_blank" rel="noreferrer" data-testid="handover-acc-pdf"><Icon name="file" /><T>For accounts (PDF)</T></a>
            <a className="button" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/handover/accounts.csv`} data-testid="handover-acc-csv"><Icon name="file" /><T>For accounts (CSV)</T></a>
          </div>
          <p className="muted small" style={{ margin: 0 }}><T>For your team only. Operations has no prices. Accounts has the selling price, the partners’ rates and the cost, and no markup. Each lists the partners whose booking confirmation was sent.</T></p>
        </div>
      )}
    </Card>
  );
}

function Leg({ rfqId, data, l, post, busy }: { rfqId: string; data: BookingData; l: BookingLeg; post: (p: string, b?: unknown) => Promise<boolean>; busy: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const [panel, setPanel] = useState<null | 'no' | 'declined' | 'booking_declined'>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState<PendingChoice[] | null>(null);
  const ed = data.canEdit;
  const p = `legs/${l.id}`;
  // ask-once choice 2 (decision 16 holds either way): asked before the first booking confirmation is written
  useEffect(() => {
    if (!ed || l.state !== 'ready' || l.confirmation.messageId) return;
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=shipper_details_in_booking').catch(() => null);
      if (live && r?.ok) { const q = (await r.json()) as PendingAnswer; if (q.choices.length) setAsking(q.choices); }
    })();
    return () => { live = false; };
  }, [ed, l.state, l.confirmation.messageId]);
  const lane = l.lane ? ` (${l.lane})` : '';
  const close = () => { setPanel(null); setReason(''); setNote(''); };
  const reasons = (list: Array<{ code: string; label: string }>) => (
    <label className="field" style={{ maxInlineSize: 380 }}><span><T>Why?</T></span>
      <select className="input" name="legReason" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="leg-reason">
        <option value="">{tr('Choose a reason')}</option>
        {list.map((x) => <option key={x.code} value={x.code}>{trd(x.label)}</option>)}
      </select></label>
  );
  const no = panel === 'no' ? (
    <div className="stack" style={{ gap: 8 }} data-testid="skip-form">
      {reasons(SKIP_REASONS)}
      <label className="field"><span><T>A short note (optional)</T></span><input className="input" name="skipNote" maxLength={300} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} data-testid="skip-note" /></label>
      {data.manager && <p className="muted small" style={{ margin: 0 }}><T vars={{ name: data.manager }}>{'Your manager, {name}, has to approve skipping the document.'}</T></p>}
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy || !reason} onClick={() => void post(`${p}/protection`, { answer: 'no', reason_code: reason, note: note.trim() || null }).then((ok) => ok && close())} data-testid="skip-save"><T>Skip the document</T></button>
        <button type="button" className="button" onClick={close}><T>Cancel</T></button>
      </div>
    </div>
  ) : null;
  const decline = (path: string, list: Array<{ code: string; label: string }>) => (
    <div className="stack" style={{ gap: 8 }} data-testid="decline-form">
      {reasons(list)}
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy || !reason} onClick={() => void post(`${p}/${path}`, { code: reason }).then((ok) => ok && close())} data-testid="decline-save"><T>Record it</T></button>
        <button type="button" className="button" onClick={close}><T>Cancel</T></button>
      </div>
    </div>
  );
  return (
    <section className="stack" style={{ gap: 8, borderBlockStart: '1px solid var(--line, #ddd)', paddingBlockStart: 10 }} aria-label={l.partner} data-testid="booking-leg" data-state={l.state}>
      <div className="row-wrap">
        <b dir="auto" data-testid="leg-partner">{l.partner}{lane}</b>
        <StatusPill tone={TONE[l.state] ?? 'neutral'}><TD>{LEG_STATE_WORDS[l.state]}</TD></StatusPill>
      </div>
      {l.warnings.map((w) => <p key={w.code} className="muted small" style={{ margin: 0 }} data-testid={`leg-warning-${w.code}`}><Icon name="info" size={16} /> {w.text}</p>)}

      {l.state === 'asking' && ed && (
        <div className="stack" style={{ gap: 8 }} data-testid="protection-question">
          <p style={{ margin: 0 }}><T vars={{ name: l.partner }}>{'Send the partner protection document to {name} first?'}</T></p>
          {l.protection.approval.status === 'declined' && <p className="notice" role="status" data-testid="skip-declined"><T vars={{ name: l.protection.approval.manager ?? '' }}>{'{name} declined skipping it:'}</T> <span dir="auto">{l.protection.approval.reason}</span></p>}
          {!data.document && <p className="notice" role="status" data-testid="no-document"><T>The company has no partner protection document yet. Ask the Owner to upload it. You can answer No.</T></p>}
          {panel !== 'no' && (
            <div className="row-wrap">
              <button type="button" className="button primary" disabled={busy || !data.document || !l.hasAddress} onClick={() => void post(`${p}/protection`, { answer: 'yes' })} data-testid="protection-yes"><T>Yes, send it</T></button>
              <button type="button" className="button" disabled={busy} onClick={() => { setPanel('no'); setReason(''); }} data-testid="protection-no"><T>No</T></button>
            </div>
          )}
          {!l.hasAddress && <p className="muted small" style={{ margin: 0 }}><T>This partner has no email address on file. Add one on the Partners page.</T></p>}
          {no}
        </div>
      )}
      {l.state === 'asking' && !ed && <p className="muted" style={{ margin: 0 }}><T>Waiting for the coordinator to answer whether to send the protection document.</T></p>}

      {l.state === 'protection_drafted' && l.protection.messageId && (
        <div className="stack" style={{ gap: 8 }}>
          {l.protection.document && <p style={{ margin: 0 }} data-testid="attached-document"><Icon name="file" size={16} /> <T vars={{ name: l.protection.document.filename, version: l.protection.document.version }}>{'Attached: {name} (version {version})'}</T></p>}
          {l.documentReplaced && (
            <div className="notice" role="status" data-testid="document-replaced">
              <T>A newer version of the document exists. Bring the draft up to date before you send it.</T>{' '}
              {ed && <button type="button" className="button" disabled={busy} onClick={() => void post(`${p}/refresh-protection`)} data-testid="refresh-document"><T>Bring it up to date</T></button>}
            </div>
          )}
          <PartnerDraft rfqId={rfqId} messageId={l.protection.messageId} canEdit={ed} testId="protection" />
        </div>
      )}

      {l.state === 'protection_sent' && (
        <div className="stack" style={{ gap: 8 }} data-testid="protection-waiting">
          <p className="muted" style={{ margin: 0 }}><T vars={{ name: l.partner }}>{'Sent. Waiting for {name} to send the signed document back.'}</T></p>
          {ed && panel !== 'declined' && <div className="row-wrap"><button type="button" className="button" onClick={() => { setPanel('declined'); setReason(''); }} data-testid="protection-declined"><T>The partner declined the document</T></button></div>}
          {panel === 'declined' && decline('protection-declined', PROTECTION_DECLINE_REASONS)}
        </div>
      )}

      {l.state === 'reply_in' && (
        <div className="stack" style={{ gap: 8 }} data-testid="reply-in">
          {l.replies.filter((r) => r.purpose === 'protection').map((r) => (
            <div key={r.id} className="note-box stack" style={{ gap: 4 }}>
              <span className="muted small">{formatWhen(r.receivedAt, lang, zone)}</span>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto" data-testid="reply-text">{r.body}</p>
              {r.files.length > 0 && <ul className="plain-list" style={{ margin: 0 }}>{r.files.map((f) => <li key={f.id} dir="auto"><Icon name="file" size={16} /> {f.filename}</li>)}</ul>}
            </div>
          ))}
          {ed && panel !== 'declined' && (
            <div className="row-wrap">
              <button type="button" className="button primary" disabled={busy} onClick={() => void post(`${p}/reply-read`)} data-testid="reply-read"><Icon name="check" size={16} /><T>I have read the partner’s reply</T></button>
              <button type="button" className="button" onClick={() => { setPanel('declined'); setReason(''); }} data-testid="protection-declined"><T>The partner declined the document</T></button>
            </div>
          )}
          {panel === 'declined' && decline('protection-declined', PROTECTION_DECLINE_REASONS)}
        </div>
      )}

      {l.state === 'skip_pending' && <p className="notice" role="status" data-testid="skip-pending"><T vars={{ name: l.protection.approval.manager ?? data.manager ?? '' }}>{'Waiting for approval by {name}.'}</T></p>}

      {l.state === 'protection_declined' && (
        <div className="stack" style={{ gap: 8 }} data-testid="protection-declined-state">
          <p className="notice" role="status"><T vars={{ name: l.partner }}>{'{name} declined the protection document. You can book anyway, or reopen the RFQ to choose another partner.'}</T></p>
          {ed && panel !== 'no' && <div className="row-wrap"><button type="button" className="button" onClick={() => { setPanel('no'); setReason(''); }} data-testid="book-anyway"><T>Book anyway</T></button></div>}
          {no}
        </div>
      )}

      {l.state === 'ready' && ed && !l.confirmation.messageId && (
        <div className="stack" style={{ gap: 8 }} data-testid="booking-ready">
          {asking && <AskOnce inline choices={asking} onDone={() => setAsking(null)} />}
          <div className="row-wrap">
            {!asking && <button type="button" className="button primary" disabled={busy || !l.hasAddress} onClick={() => void post(`${p}/draft`)} data-testid="booking-write"><Icon name="edit" size={16} /><T vars={{ name: l.partner }}>{'Write the booking confirmation to {name}'}</T></button>}
            <button type="button" className="button" disabled={busy} onClick={() => void post(`${p}/sent-by-hand`)} data-testid="booking-by-hand"><T>I sent it myself</T></button>
          </div>
          {!l.hasAddress && <p className="muted small" style={{ margin: 0 }}><T>This partner has no email address on file. Add one on the Partners page.</T></p>}
          <p className="muted small" style={{ margin: 0 }}><T>The partner sees the shipper’s details only in this message. It is a draft: you read it and press Send.</T></p>
        </div>
      )}
      {l.state === 'ready' && l.confirmation.messageId && (
        <div className="stack" style={{ gap: 8 }} data-testid="booking-draft-card">
          <PartnerDraft rfqId={rfqId} messageId={l.confirmation.messageId} canEdit={ed} testId="booking" />
          {ed && <div className="row-wrap"><button type="button" className="button" disabled={busy} onClick={() => void post(`${p}/sent-by-hand`)} data-testid="booking-by-hand"><T>I sent it myself</T></button></div>}
        </div>
      )}
      {l.state === 'ready' && !ed && <p className="muted" style={{ margin: 0 }}><T>Waiting for the coordinator to write the booking confirmation.</T></p>}

      {l.state === 'confirmed' && (
        <div className="stack" style={{ gap: 8 }} data-testid="leg-confirmed">
          <p style={{ margin: 0 }}><Icon name="check" size={16} /> <T vars={{ when: formatWhen(l.confirmation.confirmedAt, lang, zone) }}>{'Booking confirmation sent on {when}.'}</T>{l.confirmation.how === 'by_hand' && <> <span className="chip"><T>sent from your own mail</T></span></>}</p>
          {ed && <Details leg={l} post={post} busy={busy} />}
          {!ed && l.details.bookingNumber && <p style={{ margin: 0 }} dir="auto">{l.details.bookingNumber}</p>}
          {ed && panel !== 'booking_declined' && <div className="row-wrap"><button type="button" className="button" onClick={() => { setPanel('booking_declined'); setReason(''); }} data-testid="booking-declined"><T>The partner declined the booking</T></button></div>}
          {panel === 'booking_declined' && decline('booking-declined', BOOKING_DECLINE_REASONS)}
        </div>
      )}
      {l.state === 'booking_declined' && <p className="notice" role="status" data-testid="booking-declined-state"><T vars={{ name: l.partner }}>{'{name} declined the booking. Reopen the RFQ to choose another option.'}</T></p>}
      {l.replies.some((r) => r.purpose === 'booking') && (
        <div className="note-box stack" style={{ gap: 4 }} data-testid="booking-reply">
          <b><T>The partner’s reply to the booking confirmation</T></b>
          {l.replies.filter((r) => r.purpose === 'booking').map((r) => <p key={r.id} style={{ margin: 0, whiteSpace: 'pre-wrap' }} dir="auto">{r.body}</p>)}
        </div>
      )}
    </section>
  );
}

function Details({ leg, post, busy }: { leg: BookingLeg; post: (p: string, b?: unknown) => Promise<boolean>; busy: boolean }) {
  const [n, setN] = useState(leg.details.bookingNumber ?? '');
  const [v, setV] = useState(leg.details.vesselVoyage ?? '');
  const [d, setD] = useState(leg.details.sailingDate ?? '');
  const [c, setC] = useState(leg.details.cutoffNote ?? '');
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="booking-details">
      <p className="muted small" style={{ margin: 0 }}><T>When the partner replies, type what they said here. These go into the operations document.</T></p>
      <div className="row-wrap">
        <label className="field" style={{ maxInlineSize: 220 }}><span><T>Booking number</T></span><input className="input" name="bookingNumber" maxLength={60} dir="auto" value={n} onChange={(e) => setN(e.target.value)} data-testid="detail-number" /></label>
        <label className="field" style={{ maxInlineSize: 260 }}><span><T>Vessel and voyage</T></span><input className="input" name="vesselVoyage" maxLength={120} dir="auto" value={v} onChange={(e) => setV(e.target.value)} data-testid="detail-vessel" /></label>
        <label className="field" style={{ maxInlineSize: 180 }}><span><T>Sailing date</T></span><input className="input" name="sailingDate" type="date" dir="ltr" value={d} onChange={(e) => setD(e.target.value)} data-testid="detail-sailing" /></label>
      </div>
      <label className="field"><span><T>Cut-off times</T></span><input className="input" name="cutoffNote" maxLength={300} dir="auto" value={c} onChange={(e) => setC(e.target.value)} data-testid="detail-cutoff" /></label>
      <div className="row-wrap"><button type="button" className="button" disabled={busy} onClick={() => void post(`legs/${leg.id}/details`, { booking_number: n || null, vessel_voyage: v || null, sailing_date: d || null, cutoff_note: c || null })} data-testid="detail-save"><T>Save these details</T></button></div>
    </div>
  );
}

/** A draft to the partner, read here and sent through the ONE Send route (the hash of what is on screen goes with the click). The text is the product's own words; Send is the person's click. */
function PartnerDraft({ rfqId, messageId, canEdit, testId }: { rfqId: string; messageId: string; canEdit: boolean; testId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState<{ hash: string; subject: string; body: string; to: string[]; status: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [footerStale, setFooterStale] = useState(false);
  const [footerKey, setFooterKey] = useState(0);
  const base = `/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(messageId)}`;
  const load = useCallback(async () => {
    const r = await apiFetch(base).catch(() => null);
    if (!r?.ok) return;
    setV((await r.json()) as { hash: string; subject: string; body: string; to: string[]; status: string });
  }, [base]);
  useEffect(() => { void load(); }, [load]);
  const onFooter = useCallback((s: { changed: boolean; hash: string }) => setFooterStale(s.changed), []);
  const down = tr('The service is not answering. Try again in a moment.');
  async function sendIt() {
    setBusy(true); setMsg(null);
    const cur = await apiFetch(base).catch(() => null);
    if (!cur?.ok) { setBusy(false); return setMsg({ ok: false, text: down }); }
    const view = (await cur.json()) as { hash: string };
    const r = await apiFetch(`${base}/send`, json('POST', { content_hash: view.hash })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: down });
    if (!r.ok) {
      const b = (await r.clone().json().catch(() => null)) as { error?: { code?: string } } | null;
      if (b?.error?.code === 'footer_changed') setFooterKey((k) => k + 1);
      return setMsg({ ok: false, text: b?.error?.code === 'sanctions_blocked' ? tr('A possible sanctions match must be reviewed before this can be sent.') : await errorText(r) });
    }
    setMsg({ ok: true, text: tr('Sent') }); router.refresh();
  }
  if (!v) return null;
  return (
    <div className="stack" style={{ gap: 8 }} data-testid={`${testId}-draft`}>
      <p className="muted small" style={{ margin: 0 }}><T>To</T>: <span dir="ltr">{v.to.join(', ')}</span></p>
      <p style={{ margin: 0 }}><b dir="auto" data-testid={`${testId}-subject`}>{v.subject}</b></p>
      <pre className="note-box" style={{ margin: 0, whiteSpace: 'pre-wrap', font: 'inherit' }} dir="auto" data-testid={`${testId}-body`}>{v.body}</pre>
      <DraftFooter rfqId={rfqId} id={messageId} canEdit={canEdit} reload={footerKey} onState={onFooter} />
      {canEdit && v.status === 'draft' && (
        <div className="save-row">
          <button type="button" className="button primary" disabled={busy || footerStale} onClick={() => void sendIt()} data-testid={`${testId}-send`}><Icon name="send" /><T>Send</T></button>
        </div>
      )}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid={`${testId}-send-msg`}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}
