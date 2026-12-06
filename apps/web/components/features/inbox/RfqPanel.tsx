'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import {
  changeLine, countryName, daysSince, FIELD_WORDS, moodWords, NEXT_WORDS, nextHref, PARTY_WORDS, CANNOT_MAKE_WORDS, POSSIBLE_WORDS, RFQ_STAGE_WORDS, RFQ_STATE_WORDS, STATUS_BADGE_WORDS,
  type InboxPanel, type InboxPanelRfq, type MadeRfq, type PlaceView,
} from '@/lib/inbox';
import { flagEmoji, READINESS_WORDS } from '@/lib/rfq';
import { Icon } from '@/components/ui';
import { T, TD, useLang, useTr } from '@/components/T';

/**
 * The right-hand panel, "What Aqeel found" (decision 30): only for the mail of ONE RFQ and for a Possible RFQ. Ordinary mail never gets here (the list's marks say so before anything is asked: no
 * request, no column). It is asked ONCE per selection, with look=1 (that is what sets "last looked", so it is the person's own choosing: never a hover, never a refresh).
 * Everything shown is what the product holds about the RFQ; the mail text is not in it. Mood labels come with the customer's own sentence, small, in the mail's own direction, for this person only.
 */
export function RfqPanel({ target, onGone, onNotForUs }: {
  target: { mailboxId: string; messageId: string } | { rfqId: string };
  /** The panel answered "nothing here" (ordinary mail, or an RFQ this person may not see): the screen drops the column. */
  onGone: () => void;
  onNotForUs: (mailboxId: string, messageId: string, undo: () => Promise<void>) => void;
}) {
  const tr = useTr();
  const [panel, setPanel] = useState<InboxPanel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);
  const key = 'rfqId' in target ? `r:${target.rfqId}` : `m:${target.mailboxId}:${target.messageId}`;
  useEffect(() => {
    const mine = ++seq.current;
    setPanel(null); setErr(null);
    const qs = new URLSearchParams('rfqId' in target ? { rfqId: target.rfqId, look: '1' } : { mailbox: target.mailboxId, message: target.messageId, look: '1' });
    void (async () => {
      const r = await apiFetch(`/inbox/panel?${qs}`).catch(() => null);
      if (mine !== seq.current) return;
      if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
      if (r.status === 204 || r.status === 404) return onGone();
      if (!r.ok) return setErr(await errorText(r));
      const p = (await r.json()) as InboxPanel;
      if (mine === seq.current) setPanel(p);
    })();
  }, [key]);

  return (
    <aside className="inbox-panel" aria-labelledby="panel-h" data-testid="rfq-panel" data-kind={panel?.kind}>
      <h2 id="panel-h" className="panel-h"><Icon name="sparkles" /><T>What Aqeel found</T></h2>
      {err && <p className="form-error" role="alert">{err}</p>}
      {!err && !panel && <p className="muted small" role="status" aria-busy="true"><T>Reading what is known about this…</T></p>}
      {panel?.kind === 'rfq' && <RfqBody p={panel} />}
      {panel?.kind === 'partner_reply' && 'messageId' in target && <PartnerReplyBody p={panel} mailboxId={target.mailboxId} messageId={target.messageId} onNotForUs={onNotForUs} />}
      {panel?.kind === 'possible' && 'messageId' in target && <PossibleBody p={panel} mailboxId={target.mailboxId} messageId={target.messageId} onNotForUs={onNotForUs} />}
    </aside>
  );
}

const PlaceLine = ({ p }: { p: PlaceView | null }) => {
  const lang = useLang();
  const tr = useTr();
  if (!p) return <span className="muted"><T>Not given</T></span>;
  const flag = flagEmoji(p.country);
  const name = p.name ?? p.text ?? p.locode ?? '';
  return (
    <span className="place">
      {flag && <><span className="flag" aria-hidden="true">{flag}</span><span className="visually-hidden">{countryName(p.country, lang) || tr('Country')}: </span></>}
      <bdi dir="auto">{name}</bdi>
      {p.locode && <span className="small muted"> <bdi dir="ltr">({p.locode})</bdi></span>}
    </span>
  );
};

function RfqBody({ p }: { p: InboxPanelRfq }) {
  const tr = useTr();
  const lang = useLang();
  const mood = (p.mood ?? []).filter((m) => m.sentence);
  const w = p.waiting;
  const lines: Array<{ key: string; text: string }> = [];
  if (w.customerWaitingOnUs) { const n = daysSince(w.customerWaitingOnUs.since); lines.push({ key: 'c', text: n === 0 ? tr('Customer waiting since today') : tr('Customer waiting {n|day}', { n }) }); }
  if (w.usWaitingOnCustomer) { const n = daysSince(w.usWaitingOnCustomer.since); lines.push({ key: 'u', text: n === 0 ? tr('Waiting on the customer since today') : tr('Waiting on the customer {n|day}', { n }) }); }
  if (w.usWaitingOnPartners) { const n = daysSince(w.usWaitingOnPartners.since); const c = w.usWaitingOnPartners.count; lines.push({ key: 'p', text: `${c === 1 ? tr('Waiting on 1 partner') : tr('Waiting on {n|partner}', { n: c })}${n === 0 ? '' : ` (${tr('{n|day}', { n })})`}` }); }
  if (w.usWaitingOnColleague) { const n = daysSince(w.usWaitingOnColleague.since); const c = w.usWaitingOnColleague.count; lines.push({ key: 'k', text: `${c === 1 ? tr('Waiting on a colleague') : tr('Waiting on {n} colleagues', { n: c })}${n === 0 ? '' : ` (${tr('{n|day}', { n })})`}` }); }
  const ch = p.social.changedSince;
  const h = p.social.habits;
  const stateWord = p.state.status === 'open' ? RFQ_STAGE_WORDS[p.state.stage] ?? RFQ_STATE_WORDS.open! : RFQ_STATE_WORDS[p.state.status] ?? p.state.status;
  const arrow = lang === 'ar' ? '←' : '→';
  return (
    <div className="panel-body" data-testid="panel-rfq">
      <div className="panel-head">
        <Link className="ref" href={`/rfqs/${p.rfqId}`} data-testid="panel-ref"><bdi dir="ltr">{p.reference}</bdi></Link>
        <span className="chip" data-testid="panel-state"><TD>{stateWord}</TD></span>
      </div>

      <p className="panel-route" data-testid="panel-route" aria-label={tr('Route')}>
        <PlaceLine p={p.route.origin} />
        <span className="arrow" aria-hidden="true">{arrow}</span><span className="visually-hidden"> <T>to</T> </span>
        <PlaceLine p={p.route.destination} />
        {p.route.via && <span className="small muted"> · <T>via</T> <PlaceLine p={p.route.via} /></span>}
      </p>

      <dl className="panel-fields" data-testid="panel-fields">
        {p.fields.map((f) => (
          <div key={f.key} className="pf" data-field={f.key} data-status={f.status}>
            <dt><TD>{FIELD_WORDS[f.key]}</TD></dt>
            <dd>
              <span className="pf-value" dir="auto">{f.value ?? <span className="muted">—</span>}</span>
              <span className={`pf-badge ${f.status}`} data-testid={`status-${f.key}`}><TD>{STATUS_BADGE_WORDS[f.status]}</TD></span>
            </dd>
          </div>
        ))}
      </dl>

      {p.missing.length > 0 && (
        <section aria-labelledby="pm-h" data-testid="panel-missing">
          <h3 id="pm-h" className="panel-sub"><T>Still missing</T></h3>
          <ul className="panel-list">
            {p.missing.map((m) => { const k = m.field.replace(/^lane\d+\./, ''); return <li key={m.field}>{READINESS_WORDS[k] ? <TD>{READINESS_WORDS[k]!}</TD> : <span dir="auto">{m.text}</span>}</li>; })}
          </ul>
        </section>
      )}

      {lines.length > 0 && (
        <ul className="panel-list waiting" data-testid="panel-waiting">
          {lines.map((l) => <li key={l.key}><Icon name="clock" size={14} /> {l.text}</li>)}
        </ul>
      )}

      {p.social.whoIsWho.length > 0 && (
        <section aria-labelledby="pw-h" data-testid="panel-who">
          <h3 id="pw-h" className="panel-sub"><T>Who is in this mail</T></h3>
          <ul className="who">
            {p.social.whoIsWho.map((x) => (
              <li key={x.address} data-role={x.role}><bdi dir="auto" title={x.address}>{x.name || x.address}</bdi> <span className={`chip who-${x.role}`}><TD>{PARTY_WORDS[x.role]}</TD></span></li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="pc-h" data-testid="panel-changed">
        <h3 id="pc-h" className="panel-sub"><T>Changed since you last looked</T></h3>
        {ch.firstLook
          ? <p className="small muted"><T>You have not opened this RFQ before.</T></p>
          : ch.events.length === 0
            ? <p className="small muted"><T>Nothing has changed.</T></p>
            : <p className="small" data-testid="changed-line">{changeLine(ch.events, lang)}</p>}
      </section>

      {(h.language || h.lanes.length > 0) && (
        <section aria-labelledby="ph-h" data-testid="panel-habits">
          <h3 id="ph-h" className="panel-sub"><T>This customer usually</T></h3>
          <ul className="panel-list">
            {h.language && <li>{h.language.value === 'ar' ? <T>Writes in Arabic</T> : h.language.value === 'en' ? <T>Writes in English</T> : <T>Writes in English and Arabic</T>}</li>}
            {h.lanes.slice(0, 2).map((l) => <li key={`${l.origin}-${l.destination}`}><T>Ships</T> <bdi dir="ltr">{l.origin}</bdi> <span aria-hidden="true">{arrow}</span><span className="visually-hidden"> <T>to</T> </span> <bdi dir="ltr">{l.destination}</bdi></li>)}
          </ul>
          <p className="small muted"><T vars={{ n: h.earlierRfqs }}>{'From {n} earlier RFQs of this customer.'}</T></p>
        </section>
      )}

      {mood.length > 0 && (
        <section aria-labelledby="pmood-h" data-testid="panel-mood">
          <h3 id="pmood-h" className="panel-sub"><T>In the customer's own words</T></h3>
          <ul className="mood">
            {mood.map((m) => (
              <li key={m.kind} data-kind={m.kind}>
                <span className={`mood-label ${m.kind}`} data-testid={`mood-${m.kind}`}><TD>{moodWords(m.kind, m.reminderCount)}</TD></span>
                <q className="mood-sentence" dir="auto" data-testid={`mood-sentence-${m.kind}`}>{m.sentence}</q>
              </li>
            ))}
          </ul>
          <p className="small muted"><T>From the customer's own words. Only you see this.</T></p>
        </section>
      )}

      <Link className="button primary panel-next" href={nextHref(p.next)} data-testid="next-step" data-key={p.next.key}><TD>{NEXT_WORDS[p.next.key]}</TD><Icon name="arrow" /></Link>
    </div>
  );
}

function PossibleBody({ p, mailboxId, messageId, onNotForUs }: { p: Extract<InboxPanel, { kind: 'possible' }>; mailboxId: string; messageId: string; onNotForUs: (mailboxId: string, messageId: string, undo: () => Promise<void>) => void }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<'make' | 'no' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const base = `/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}`;
  async function make() {
    setBusy('make'); setErr(null);
    const r = await apiFetch(`${base}/make-rfq`, json('POST')).catch(() => null);
    if (!r || !r.ok) { setBusy(null); return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); }
    const made = (await r.json()) as MadeRfq;
    router.push(`/rfqs/${made.id}`);
  }
  async function no() {
    setBusy('no'); setErr(null);
    const r = await apiFetch(`${base}/not-for-us`, json('POST')).catch(() => null);
    setBusy(null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    onNotForUs(mailboxId, messageId, async () => { await apiFetch(`${base}/not-for-us/undo`, json('POST')).catch(() => null); });
  }
  return (
    <div className="panel-body" data-testid="panel-possible">
      <p className="panel-why" data-testid="possible-reason"><TD>{POSSIBLE_WORDS[p.reason]}</TD></p>
      {p.probablyNot && <p className="small muted"><T>It reads more like a bill, an offer or a note from someone we know than a request.</T></p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      {!p.canMakeRfq ? <p className="small muted" data-testid="cannot-make" data-reason={p.reasonKey}><TD>{CANNOT_MAKE_WORDS[p.reasonKey ?? 'bad_id']}</TD></p> : (
      <div className="panel-actions">
        <button type="button" className="button primary" disabled={busy !== null} onClick={() => void make()} data-testid="make-rfq"><T>Make an RFQ from it</T></button>
        <button type="button" className="button" disabled={busy !== null} onClick={() => void no()} data-testid="not-for-us"><T>Not for us</T></button>
      </div>)}
    </div>
  );
}

/** "Partner reply, not linked" (decision 41): the reason, a list of the person's own RFQs (those with a request to this partner first) and "Link this mail to an RFQ"; "Not for us" for a wrong guess. */
function PartnerReplyBody({ p, mailboxId, messageId, onNotForUs }: { p: Extract<InboxPanel, { kind: 'partner_reply' }>; mailboxId: string; messageId: string; onNotForUs: (mailboxId: string, messageId: string, undo: () => Promise<void>) => void }) {
  const tr = useTr();
  const router = useRouter();
  const [pick, setPick] = useState(p.rfqs[0]?.id ?? '');
  const [busy, setBusy] = useState<'link' | 'no' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const base = `/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}`;
  async function link() {
    if (!pick) return;
    setBusy('link'); setErr(null);
    const r = await apiFetch(`${base}/link-rfq`, json('POST', { rfqId: pick })).catch(() => null);
    if (!r || !r.ok) { setBusy(null); return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); }
    router.push(`/rfqs/${pick}`);
  }
  async function no() {
    setBusy('no'); setErr(null);
    const r = await apiFetch(`${base}/not-for-us`, json('POST')).catch(() => null);
    setBusy(null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    onNotForUs(mailboxId, messageId, async () => { await apiFetch(`${base}/not-for-us/undo`, json('POST')).catch(() => null); });
  }
  return (
    <div className="panel-body" data-testid="panel-partner-reply">
      <p className="panel-why" data-testid="partner-reply-reason"><T>This looks like an answer from a freight partner, but no RFQ holds it yet.</T></p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {!p.canLink || !p.rfqs.length ? <p className="small muted" data-testid="cannot-link"><T>You have no open RFQ to link it to.</T></p> : (
        <label className="field"><span><T>Link it to</T></span>
          <select className="input" name="linkRfq" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="link-rfq-pick">
            {p.rfqs.map((x) => <option key={x.id} value={x.id}>{x.reference}{x.customer ? ` · ${x.customer}` : ''}{x.asked ? ` · ${tr('asked this partner')}` : ''}</option>)}
          </select></label>
      )}
      <div className="panel-actions">
        {p.canLink && p.rfqs.length > 0 && <button type="button" className="button primary" disabled={busy !== null || !pick} onClick={() => void link()} data-testid="link-rfq"><T>Link this mail to an RFQ</T></button>}
        <button type="button" className="button" disabled={busy !== null} onClick={() => void no()} data-testid="not-for-us"><T>Not for us</T></button>
      </div>
    </div>
  );
}
