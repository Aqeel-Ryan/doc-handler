'use client';
import { usePaneMessage, useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useRef, useState } from 'react';
import { sendAll } from '@/lib/send-all';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen, READINESS_WORDS } from '@/lib/rfq';
import { CONFIDENCE_WORDS, coverageText, FILE_STATUS_WORDS, KIND_WORDS, MESSAGE_STATUS_WORDS, money, OUTCOME_WORDS, parseAmount, REQUEST_KIND_WORDS, routingText, UNIT_WORDS, UNITS } from '@/lib/sourcing';
import { uiText } from '@/lib/tr';
import { COMPONENT_WORDS } from '@/lib/compare';
import type { Partner, PartnerCapabilities, Sourcing as SourcingData, SourcingLane, SourcingQuote, SourcingReply, SourcingRequest, SourcingSuggestion } from '@/lib/types';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { SheetSource } from '@/components/features/rates/SheetSource';
import { UseSheets } from '@/components/features/rates/UseSheets';
import { DraftFooter } from '@/components/features/quotation/DraftFooter';
import { SheetBreakdown } from '@/components/features/rates/SheetBreakdown';
import { InfoTip } from '@/components/ui/Notice';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { StuckSending } from '@/components/features/quotation/StuckSending';
import { AssumedCurrency } from './AssumedCurrency';

type Missing = Array<{ field: string; text: string }>;
interface Reply<D = unknown> { ok: boolean; data: D | null; text: string; missing?: Missing; code?: string; noReviewer?: boolean }

/** One call to the API. A failure comes back as plain words in the reader's language; a refusal that lists missing fields (409 "not ready") also carries them. */
async function send<D = unknown>(path: string, method: string, body: unknown, down: string): Promise<Reply<D>> {
  const r = await apiFetch(path, json(method, body)).catch(() => null);
  if (!r) return { ok: false, data: null, text: down };
  if (r.ok) return { ok: true, data: (await r.json().catch(() => null)) as D | null, text: '' };
  const copy = r.clone();
  const text = await errorText(r);
  const b = (await copy.json().catch(() => null)) as { error?: { code?: string; params?: { missing?: Missing; noReviewer?: boolean } } } | null;
  return { ok: false, data: null, text, missing: Array.isArray(b?.error?.params?.missing) ? b.error.params.missing : undefined, code: b?.error?.code, noReviewer: b?.error?.params?.noReviewer === true };
}

/** "Lane 1: Shanghai to Jebel Ali" */
const LaneName = ({ l }: { l: SourcingLane }) => <T vars={{ n: l.seq, from: l.origin, to: l.destination }}>{'Lane {n}: {from} to {to}'}</T>;
/** Which lane(s) a quote prices, in words: "Lane 1", "Lane 2" or "Both lanes: through rate". Null while a person has to say. */
function laneWords(q: SourcingQuote, lanes: SourcingLane[]): { key: 'lane1' | 'lane2' | 'both' | 'none'; n?: number } {
  if (q.needs_lane) return { key: 'none' };
  const ids = q.lane_ids && q.lane_ids.length ? q.lane_ids : lanes.length === 1 ? [lanes[0]!.id] : [];
  if (ids.length > 1) return { key: 'both' };
  const l = lanes.find((x) => x.id === ids[0]);
  return l ? { key: l.seq === 1 ? 'lane1' : 'lane2', n: l.seq } : { key: 'none' };
}
/** The lane chooser: Lane 1, Lane 2, or both (a through rate). Only on an RFQ with two lanes. */
function LaneChoice({ lanes, value, onChange, name, withNone }: { lanes: SourcingLane[]; value: string; onChange: (v: string) => void; name: string; withNone?: string }) {
  const tr = useTr();
  const ids = lanes.map((l) => l.id);
  return (
    <select className="input" name={name} value={value} onChange={(e) => onChange(e.target.value)} data-testid="lane-choice">
      <option value="">{withNone ?? tr('Choose the lane')}</option>
      {lanes.map((l) => <option key={l.id} value={l.id}>{tr('Lane {n}', { n: l.seq })}</option>)}
      {lanes.length > 1 && <option value={ids.join(',')}>{tr('Both lanes: through rate')}</option>}
    </select>
  );
}
const laneIdsOf = (v: string): string[] => (v ? v.split(',') : []);

const Said = ({ s }: { s: { text: string; vars?: Record<string, string> } }) => <TD vars={s.vars}>{s.text}</TD>;

/**
 * The sentence of the partner's mail a value was read from: a small quoted line in muted text under the value (long ones are collapsed). It is plain text, never read as HTML, and `dir="auto"`
 * so an Arabic sentence runs the right way inside an English page and the other way round. A value a person typed or corrected has no sentence: it says so.
 */
function Snippet({ q, k, also }: { q: SourcingQuote; k: string; /** Show a second key's sentence as well when it is not the same sentence (the currency written elsewhere in the mail). */ also?: string[] }) {
  const ev = q.evidence ?? {};
  const typed = (ev.typed ?? '').split(',').filter(Boolean);
  const keys = [k, ...(also ?? [])].filter((x, i, all) => ev[x] && all.findIndex((y) => ev[y] === ev[x]) === i);
  if (!keys.length) return typed.includes(k) || (q.source === 'hand' && k === 'price') ? <div className="small muted" data-testid={`evidence-${k}`} data-typed="yes"><T>Typed by a person</T></div> : null;
  return (
    <>
      {keys.map((x) => {
        const text = ev[x]!;
        return text.length > 90 || text.includes('\n')
          ? <details key={x} className="small muted evidence" data-testid={`evidence-${x}`}><summary><T>The sentence it came from</T></summary><q dir="auto" style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{text}</q></details>
          : <div key={x} className="small muted evidence" data-testid={`evidence-${x}`}><q dir="auto">{text}</q></div>;
      })}
    </>
  );
}

/** "Partner prices": who to ask, the requests (as drafts: nothing is sent from here), the replies, and the prices read from them. Edit controls show only when the RFQ is the person's. */
export function Sourcing({ rfqId, canEdit, data, missing, partners, comparison = false }: { rfqId: string; canEdit: boolean; data: SourcingData; missing: Missing; partners: Partner[]; comparison?: boolean }) {
  const lang = useLang();
  const zone = useZone();
  const quotes = data.quotes.filter((q) => q.status === 'received');
  const [askOpen, setAskOpen] = useState(data.requests.length === 0);
  const hadRequests = useRef(data.requests.length > 0);
  useEffect(() => { if (data.requests.length > 0 && !hadRequests.current) setAskOpen(false); hadRequests.current = data.requests.length > 0; }, [data.requests.length]);
  // decision 78: replies and prices appear only once a request has gone out (or one is already here, from a rate sheet say)
  const answering = data.requests.some((m) => !['draft', 'cancelled'].includes(m.status)) || data.replies.length > 0 || quotes.length > 0;
  return (
    <Card as="section" className="section-card" aria-labelledby="src-h" data-testid="sourcing">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap" style={{ gap: 4 }}>
          <h2 id="src-h">{answering || comparison ? <T>Partner prices</T> : <T>Ask the partners</T>}</h2>
          {!comparison && <InfoTip testId="sourcing-no-send"><T>The requests wait as drafts: one goes only when you press Send on it, from your own mailbox. A request never names the customer.</T></InfoTip>}
        </div>
        {data.stage === 'sourcing' && <StatusPill tone="wait" icon="clock"><T>Asking partners</T></StatusPill>}
        {data.stage === 'compare' && <StatusPill tone="ok"><T>Comparing prices</T></StatusPill>}
      </div>
      {data.stage === 'compare' && <p className="small muted" style={{ margin: 0 }} data-testid="sourcing-comparing-note"><T>Prices are being compared; late replies still come in.</T></p>}
      {!comparison && <>
        {/* Once the requests are drafted this part folds away (closed by default) so the drafts are what the person sees; one press opens it again. */}
        <details className="fold" open={askOpen} onToggle={(e) => setAskOpen(e.currentTarget.open)} data-testid="ask-fold">
          <summary><T>Partners and waiting time</T></summary>
          <div className="stack">
            {data.deadline && data.stage !== 'new' && <Deadline rfqId={rfqId} deadline={formatWhen(data.deadline, lang, zone)} canEdit={canEdit} stage={data.stage} />}
            <Suggestions rfqId={rfqId} canEdit={canEdit} suggestions={data.suggestions} lanes={data.lanes ?? []} missing={missing} />
          </div>
        </details>
        {data.requests.length > 0 && <Requests rfqId={rfqId} canEdit={canEdit} requests={data.requests} holding={data.holding} lanes={data.lanes ?? []} />}
      </>}
      {/* only the step that is going on: replies, pasting a reply and prices belong to Compare prices, not to the step that asks the partners */}
      {comparison && answering && <>
        <Replies rfqId={rfqId} canEdit={canEdit} replies={data.replies} partners={partners} lanes={data.lanes ?? []} requests={data.requests} />
        <Quotes rfqId={rfqId} canEdit={canEdit} quotes={quotes} partners={partners} lanes={data.lanes ?? []} quoteCurrency={data.quoteCurrency ?? ""} />
      </>}
      {comparison && canEdit && <UseSheets rfqId={rfqId} />}
    </Card>
  );
}

/** Requests that are finished (sent, or thrown away) fold into a closed dropdown; a draft, one being sent and one that did not go stay in sight. */
const DONE_STATUS = ['sent', 'cancelled'];

/** How long to wait longer: hours (the server allows 1 to 720). */
export const EXTEND_CHOICES = [
  { hours: 24, label: uiText('1 day') }, { hours: 48, label: uiText('2 days') }, { hours: 72, label: uiText('3 days') }, { hours: 120, label: uiText('5 days') },
  { hours: 168, label: uiText('1 week') }, { hours: 336, label: uiText('2 weeks') }, { hours: 720, label: uiText('30 days') },
] as const;
const LINE_SECTIONS = [{ v: 'origin', label: uiText('Origin') }, { v: 'freight', label: uiText('Freight') }, { v: 'destination', label: uiText('Destination') }, { v: 'other', label: uiText('Other') }] as const;
const LINE_BASES = [
  { v: 'flat', label: uiText('Flat amount') }, { v: 'per_container', label: uiText('Per container') }, { v: 'per_cbm', label: uiText('Per cbm') }, { v: 'per_kg', label: uiText('Per kg') },
  { v: 'per_truck', label: uiText('Per truck') }, { v: 'per_pallet', label: uiText('Per pallet') }, { v: 'per_bl', label: uiText('Per bill of lading') }, { v: 'per_shipment', label: uiText('Per shipment') }, { v: 'per_awb', label: uiText('Per air waybill') },
] as const;
interface LineForm { section: string; label: string; amount: string; currency: string; basis: string }

function Deadline({ rfqId, deadline, canEdit, stage }: { rfqId: string; deadline: string; canEdit: boolean; stage: string }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [hours, setHours] = useState('24');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function extend() {
    setBusy(true); setErr(null);
    const r = await send(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/extend`, 'POST', { hours: Number(hours) }, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) return setErr(r.text);
    router.refresh();
  }
  return (
    <div className="stack" data-testid="deadline">
      <p style={{ margin: 0 }}><Icon name="clock" size={18} /> <b><T vars={{ when: deadline }}>{'Replies are expected by {when}.'}</T></b></p>
      {canEdit && stage !== 'new' && (
        <div className="inline-form">
          <label className="field" style={{ maxInlineSize: 240 }}><span><T>Wait longer by</T></span>
            <select className="input" name="extendHours" value={hours} onChange={(e) => setHours(e.target.value)}>
              {EXTEND_CHOICES.map((c) => <option key={c.hours} value={String(c.hours)}>{trd(c.label)}</option>)}
            </select></label>
          <button type="button" className="button" disabled={busy} data-testid="extend" onClick={() => void extend()}><Icon name="clock" /><T>Extend</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}

const CAPABILITY_WORDS: Record<string, string> = { reefer: uiText('Reefer'), dangerous_goods: uiText('Dangerous goods'), oversized: uiText('Oversized') };
const MARK_WORDS: Record<string, string> = { yes: uiText('Can handle it'), no: uiText('Cannot handle it'), unknown: uiText('Not known') };

/** What the partner can handle, for the capabilities THIS request needs: a person can set each one; a reply sets it too, and the partner's own sentence is shown. Marks only order the list. */
function CapabilityMarks({ partnerId, capabilities, needs, canEdit }: { partnerId: string; capabilities?: PartnerCapabilities; needs: string[]; canEdit: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function set(capability: string, mark: string) {
    setErr(null);
    const r = await send(`/partners/${encodeURIComponent(partnerId)}/capability`, 'POST', { capability, mark }, tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) setErr(r.text);
    router.refresh();
  }
  return (
    <div className="small" style={{ marginInlineStart: 26 }} data-testid="capability-marks">
      {needs.map((c) => {
        const e = capabilities?.[c as keyof PartnerCapabilities];
        const mark = e?.mark ?? 'unknown';
        return (
          <div key={c} data-capability={c} data-mark={mark}>
            <label><TD>{CAPABILITY_WORDS[c] ?? c}</TD>: <select name={`cap-${c}-${partnerId}`} value={mark} disabled={!canEdit} onChange={(ev) => void set(c, ev.target.value)}>
              {['yes', 'no', 'unknown'].map((m) => <option key={m} value={m}>{trd(MARK_WORDS[m]!)}</option>)}
            </select></label>
            {e?.source === 'reply' && e.sentence && <span className="muted" dir="auto"> <T>Their words:</T> “{e.sentence}”</span>}
            {e?.source === 'reply' && !e.sentence && <span className="muted"> <T>Learned from a reply.</T></span>}
          </div>
        );
      })}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}

/** Who fits each lane, why, and who nearly does. Tick the ones to ask, then "Draft the requests": ONE request per partner, whatever the number of lanes. */
export function Suggestions({ rfqId, canEdit, suggestions, lanes, missing, onChosen }: { rfqId: string; canEdit: boolean; suggestions: SourcingSuggestion[]; lanes: SourcingLane[]; missing: Missing; /** On "Check the request": the partners picked are reported here and the ONE button of that screen drafts the requests (this component's own button is not shown). */ onChosen?: (partnerIds: string[]) => void }) {
  const tr = useTr();
  const router = useRouter();
  const two = suggestions.length > 1;
  const [off, setOff] = useState<Set<string>>(new Set());
  const [on, setOn] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [notReady, setNotReady] = useState<Missing | null>(null);
  const flip = (set: Set<string>, id: string, put: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); put(n); };
  const lacking = notReady ?? missing;
  // a request that needs reefer, dangerous goods or oversized handling: nobody is ticked for the person (decision 72)
  const needs = [...new Set(suggestions.flatMap((l) => l.needs ?? []))] as string[];
  const isOn = (id: string) => (needs.length ? on.has(id) : !off.has(id));
  const toggle = (id: string) => (needs.length ? flip(on, id, setOn) : flip(off, id, setOff));
  // a partner that fits several lanes is one choice (one request), ticked or not in every lane at once
  const chosen = [...new Set(suggestions.flatMap((l) => [...l.matches.filter((m) => isOn(m.partnerId)).map((m) => m.partnerId), ...l.nearMisses.filter((m) => on.has(m.partnerId)).map((m) => m.partnerId)]))];
  const chosenKey = chosen.join(',');
  useEffect(() => { onChosen?.(chosen); }, [chosenKey]);

  async function start() {
    setBusy(true); setErr(null); setSaid(null); setNotReady(null);
    const r = await send<{ drafted: unknown[]; alreadyDrafted: unknown[]; noPartners: boolean }>(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/start`, 'POST', { partnerIds: chosen }, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) { if (r.missing) setNotReady(r.missing); else setErr(r.text); router.refresh(); return; }
    const d = r.data;
    setSaid(d?.noPartners ? tr('Nobody covers this lane yet. Tick a partner that nearly fits, or add one on the Partners page.') : tr('Drafts written: {n}. Already asked before: {m}. Nothing was sent.', { n: d?.drafted.length ?? 0, m: d?.alreadyDrafted.length ?? 0 }));
    router.refresh();
  }

  return (
    <div className="stack" data-testid="suggestions">
      <div className="row-wrap" style={{ gap: 4 }}>
        <h3><T>Who to ask</T></h3>
        {two && <InfoTip testId="one-request-note"><T>One request per partner: partners that cover both lanes are asked for a rate per lane or a through rate.</T></InfoTip>}
      </div>
      {needs.length > 0 && <p className="note-box" data-testid="capability-note"><Icon name="info" /><span><T>This request needs special handling. Partners that can handle it are listed first, then those not known, then those that cannot. Nobody is ticked for you: tick the ones to ask, and say what a partner can handle if you know.</T></span></p>}
      {suggestions.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No lane yet.</T></p> : suggestions.map((lane) => {
        const info = lanes.find((l) => l.id === lane.laneId);
        return (
          <div key={lane.laneId} className="stack" data-testid="lane-suggestions" data-lane={lane.seq}>
            {two && <h4 style={{ margin: 0 }} data-testid="lane-heading">{info ? <LaneName l={info} /> : <T vars={{ n: lane.seq }}>{'Lane {n}'}</T>}</h4>}
            {lane.problem && <p className="notice" style={{ margin: 0 }} data-testid="lane-problem" dir="auto">{lane.problem}</p>}
            {lane.matches.length > 0 && (
              <ul className="plain-list" data-testid="matches">
                {lane.matches.map((m) => (
                  <li key={m.partnerId} data-testid="match" data-name={m.name}>
                    <label className="check-row">
                      <input type="checkbox" name={`ask-${m.name}${two ? `-${lane.seq}` : ''}`} checked={isOn(m.partnerId)} disabled={!canEdit} onChange={() => toggle(m.partnerId)} />
                      <span><b dir="auto">{m.name}</b> <span className="chip">{KIND_WORDS[m.kind] ? <TD>{KIND_WORDS[m.kind]!}</TD> : m.kind}</span>
                        <span className="small muted" style={{ display: 'block' }} dir="auto" data-testid="match-reason">{m.reason}</span>
                        <span className="small muted" style={{ display: 'block' }} dir="ltr">{m.emails.join(', ')}</span></span>
                    </label>
                    {needs.length > 0 && <CapabilityMarks partnerId={m.partnerId} capabilities={m.capabilities} needs={needs} canEdit={canEdit} />}
                  </li>
                ))}
              </ul>
            )}
            {lane.matches.length === 0 && !lane.problem && <p className="muted" style={{ margin: 0 }} data-testid="no-match"><T>No partner covers this lane yet.</T></p>}
            {lane.nearMisses.length > 0 && (
              <div data-testid="near-misses">
                <div className="eyebrow"><T>Nearly fit: tick one to ask it as well</T></div>
                <ul className="plain-list">
                  {lane.nearMisses.map((m) => (
                    <li key={m.partnerId} data-testid="near-miss" data-name={m.name}>
                      <label className="check-row">
                        <input type="checkbox" name={`near-${m.name}${two ? `-${lane.seq}` : ''}`} checked={on.has(m.partnerId)} disabled={!canEdit} onChange={() => flip(on, m.partnerId, setOn)} />
                        <span><b dir="auto">{m.name}</b> <span className="chip">{KIND_WORDS[m.kind] ? <TD>{KIND_WORDS[m.kind]!}</TD> : m.kind}</span>
                          <span className="small muted" style={{ display: 'block' }} dir="auto">{m.why}</span></span>
                      </label>
                      {needs.length > 0 && <CapabilityMarks partnerId={m.partnerId} capabilities={m.capabilities} needs={needs} canEdit={canEdit} />}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        );
      })}
      {!onChosen && lacking.length > 0 && (
        <div className="notice" data-testid="sourcing-missing" role="status">
          <p style={{ margin: '0 0 6px' }}><b><T>The requests cannot be drafted yet. Still missing:</T></b></p>
          <ul style={{ margin: 0, paddingInlineStart: 22 }}>{lacking.map((m) => <li key={m.field} data-field={m.field}>{READINESS_WORDS[m.field] ? <TD>{READINESS_WORDS[m.field]!}</TD> : m.text}</li>)}</ul>
        </div>
      )}
      {canEdit && !onChosen && (
        <div className="row-wrap">
          <button type="button" className="button primary" disabled={busy || lacking.length > 0 || chosen.length === 0} data-testid="start-sourcing" onClick={() => void start()}><Icon name="fileText" /><T>Draft the requests</T></button>
          {chosen.length === 0 && lacking.length === 0 && <span className="small muted"><T>Tick at least one partner.</T></span>}
        </div>
      )}
      {said && <p className="status-line ok" role="status" style={{ margin: 0 }} data-testid="start-result"><Icon name="check" size={18} />{said}</p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}

/** The requests to partners: drafts first (edit or throw away), then those already sent. */
function Requests({ rfqId, canEdit, requests, holding, lanes }: { rfqId: string; canEdit: boolean; requests: SourcingRequest[]; holding: SourcingData['holding']; lanes: SourcingLane[] }) {
  const lang = useLang();
  const zone = useZone();
  const tr = useTr();
  const runners = useRef(new Map<string, () => Promise<{ ok: boolean; text: string }>>());
  const register = useCallback((id: string, run: (() => Promise<{ ok: boolean; text: string }>) | null) => { if (run) runners.current.set(id, run); else runners.current.delete(id); }, []);
  const drafts = requests.filter((m) => m.status === 'draft');
  const [all, setAll] = useState<{ busy: boolean; result: { sent: number; behind: number } | null }>({ busy: false, result: null });
  /** ONE press of Send for every draft shown: each goes through its own Send (the hash of what is on screen, the address, sanctions, no customer in the text, the limits, the mailbox); one that is stopped stays behind and says why, the others go. */
  async function sendAllNow() {
    setAll({ busy: true, result: null });
    const out = await sendAll(drafts.map((m) => ({ id: m.id, run: () => runners.current.get(m.id)?.() ?? Promise.resolve({ ok: false, text: tr('Save your changes before you send.') }) })));
    setAll({ busy: false, result: { sent: out.sent.length, behind: out.behind.length } });
  }
  return (
    <div className="stack" data-testid="requests">
      <h3><T>Requests to partners</T></h3>
      {canEdit && (drafts.length > 1 || all.result) && (
        <div className="stack" style={{ gap: 6 }} data-testid="send-all-box">
          {drafts.length > 1 && <p className="muted small" style={{ margin: 0 }}><T>Read each request below. One press of Send all sends each of them, one by one, with every check: a request that is stopped stays here and says why.</T></p>}
          {drafts.length > 1 && <div><button type="button" className="button primary" disabled={all.busy} data-testid="send-all" onClick={() => void sendAllNow()}><Icon name="send" /><T vars={{ n: drafts.length }}>{'Send all {n} requests'}</T></button></div>}
          {all.result && <p className={`status-line ${all.result.behind ? 'bad' : 'ok'}`} role="status" data-testid="send-all-result" data-sent={all.result.sent} data-behind={all.result.behind}><Icon name={all.result.behind ? 'alert' : 'check'} size={18} /><T vars={{ sent: all.result.sent, behind: all.result.behind }}>{'{sent} sent, {behind} stayed behind. Each one that stayed says why.'}</T></p>}
        </div>
      )}
      {requests.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No request yet.</T></p> : (
        <ul className="stack plain-list">{requests.filter((m) => !DONE_STATUS.includes(m.status)).map((m) => <li key={m.id}><RequestDraft rfqId={rfqId} m={m} canEdit={canEdit} lanes={lanes} register={register} /></li>)}</ul>
      )}
      {requests.some((m) => DONE_STATUS.includes(m.status)) && (
        <details className="fold" data-testid="sent-requests-fold">
          <summary><T vars={{ n: requests.filter((m) => DONE_STATUS.includes(m.status)).length }}>{'Sent requests ({n})'}</T></summary>
          <ul className="stack plain-list">{requests.filter((m) => DONE_STATUS.includes(m.status)).map((m) => <li key={m.id}><RequestDraft rfqId={rfqId} m={m} canEdit={canEdit} lanes={lanes} register={register} /></li>)}</ul>
        </details>
      )}
      {holding.length > 0 && (
        <p className="muted" style={{ margin: 0 }} data-testid="holding"><T>Asked, and no reply yet:</T> {holding.map((h, i) => <span key={h.partner_id}>{i > 0 && ', '}<b dir="auto">{h.name}</b>{h.sent_at ? <span className="small"> ({formatWhen(h.sent_at, lang, zone)})</span> : null}</span>)}</p>
      )}
    </div>
  );
}

function RequestDraft({ rfqId, m, canEdit, lanes, register }: { rfqId: string; m: SourcingRequest; canEdit: boolean; lanes: SourcingLane[]; register?: (id: string, run: (() => Promise<{ ok: boolean; text: string }>) | null) => void }) {
  const tr = useTr();
  const router = useRouter();
  const isDraft = m.status === 'draft';
  const [subject, setSubject] = useState(m.subject);
  const [body, setBody] = useState(m.body);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; sanctions?: boolean } | null>(null);
  const dirty = subject !== m.subject || body !== m.body;
  const down = tr('The service is not answering. Try again in a moment.');
  // the sender's own footer stored with this draft (decision 36): shown read-only; a changed footer holds Send until the person has read the draft again
  const [footerStale, setFooterStale] = useState(false);
  const [footerKey, setFooterKey] = useState(0);
  const onFooter = useCallback((s: { changed: boolean; hash: string }) => setFooterStale(s.changed), []);
  async function save() {
    setBusy(true); setMsg(null);
    const r = await send(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/drafts/${encodeURIComponent(m.id)}`, 'PATCH', { subject, body }, down);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    setMsg({ ok: true, text: tr('Saved') }); router.refresh();
  }
  async function discard() {
    setBusy(true); setMsg(null);
    const r = await send(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/drafts/${encodeURIComponent(m.id)}/discard`, 'POST', undefined, down);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    router.refresh();
  }
  /**
   * Send: the hash of the text on screen goes with the click (the one Send route checks it, the customer guard, the sanctions check and the mailbox), so what goes is what was read. Returns what happened, so that
   * "Send all" can press this same Send for each draft and say which stayed behind and why. There is no other way a request leaves.
   */
  async function sendIt(): Promise<{ ok: boolean; text: string }> {
    const stop = (text: string, o: { refresh?: boolean; sanctions?: boolean } = {}) => { setBusy(false); setMsg({ ok: false, text, ...(o.sanctions ? { sanctions: true } : {}) }); if (o.refresh) router.refresh(); return { ok: false, text }; };
    setBusy(true); setMsg(null);
    if (dirty) return stop(tr('Save your changes before you send.'));
    const base = `/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(m.id)}`;
    const v = await send<{ hash: string; subject: string; body: string }>(base, 'GET', undefined, down);
    if (!v.ok || !v.data) return stop(v.text);
    if (v.data.subject !== subject || v.data.body !== body) return stop(tr('The message changed after you opened it. Read it again, then press Send.'), { refresh: true });
    const r = await send(`${base}/send`, 'POST', { content_hash: v.data.hash }, down);
    setBusy(false);
    if (!r.ok && r.code === 'footer_changed') { setFooterKey((k) => k + 1); setMsg({ ok: false, text: r.text }); return { ok: false, text: r.text }; }
    if (!r.ok) { const text = r.code === 'sanctions_blocked' ? tr('A possible sanctions match must be reviewed before this can be sent.') + (r.noReviewer ? ' ' + tr('No sanctions reviewer is named: ask the Owner.') : '') : r.text; router.refresh(); setMsg({ ok: false, text, sanctions: r.code === 'sanctions_blocked' }); return { ok: false, text }; }
    setMsg({ ok: true, text: tr('Sent') }); router.refresh();
    return { ok: true, text: tr('Sent') };
  }
  // "Send all" reaches this draft's own Send through the page's registry (only while it is an editable draft)
  useEffect(() => {
    if (!register || !canEdit || !isDraft) return;
    register(m.id, () => sendIt());
    return () => register(m.id, null);
  });
  const kind = REQUEST_KIND_WORDS[m.kind];
  const status = MESSAGE_STATUS_WORDS[m.status];
  return (
    <article className="draft" data-testid="sourcing-draft" data-partner={m.partnerName}>
      <p className="draft-to">
        <Icon name="mail" size={18} />
        <span><T vars={{ name: m.partnerName }}>{'To: {name}'}</T>{kind && <> · <TD>{kind}</TD></>}</span>{' '}
        <StatusPill tone={isDraft ? 'need' : 'ok'} icon={isDraft ? 'edit' : 'check'}>{status ? <TD>{status}</TD> : m.status}</StatusPill>
      </p>
      <p className="muted small" style={{ margin: 0 }} dir="ltr">{m.to.join(', ')}</p>
      {lanes.length > 1 && m.kind === 'partner_request' && (
        <p className="small" style={{ margin: 0 }} data-testid="request-lanes" data-lanes={m.laneIds.length}>
          {m.laneIds.length > 1 ? <T>Asks about both lanes: a rate per lane, or a through rate.</T> : <T vars={{ n: lanes.find((l) => l.id === m.laneIds[0])?.seq ?? 1 }}>{'Asks about lane {n} only.'}</T>}
        </p>
      )}
      <label className="field"><span><T>Subject</T></span><input className="input" name="sdraftSubject" dir="auto" value={subject} readOnly={!canEdit || !isDraft} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="field"><span><T>Message</T></span><textarea name="sdraftBody" dir="auto" rows={9} value={body} readOnly={!canEdit || !isDraft} onChange={(e) => setBody(e.target.value)} /></label>
      {isDraft && <DraftFooter rfqId={rfqId} id={m.id} canEdit={canEdit} reload={footerKey} onState={onFooter} />}
      {m.remindersSent > 0 && <p className="muted small" style={{ margin: 0 }}><T vars={{ n: m.remindersSent }}>{'Reminders sent: {n}'}</T></p>}
      {m.chaseStopped && <p className="muted small" style={{ margin: 0 }}><T>Reminders to this partner have stopped.</T></p>}
      {canEdit && isDraft && (
        <div className="save-row">
          <button type="button" className="button" disabled={busy || !dirty} data-testid="sdraft-save" onClick={() => void save()}><T>Save the draft</T></button>
          <button type="button" className="button danger" disabled={busy} data-testid="sdraft-discard" onClick={() => void discard()}><Icon name="x" size={16} /><T>Throw this draft away</T></button>
          <button type="button" className="button primary" disabled={busy || dirty || footerStale} data-testid="sdraft-send" onClick={() => void sendIt()}><Icon name="send" /><T>Send</T></button>
          {dirty && <span className="muted small"><T>Save your changes before you send.</T></span>}
        </div>
      )}
      {m.status === 'sending' && m.stuck && <StuckSending rfqId={rfqId} id={m.id} canEdit={canEdit} />}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="sdraft-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}
        {msg.sanctions && <> <a className="task-link" href="#sanc-h" data-testid="sdraft-review-link"><T>Go to the sanctions check</T></a></>}</p>}
    </article>
  );
}

/** What each partner answered, with files, "Read again", "Ask a question", and a form to paste a reply that came another way. */
function Replies({ rfqId, canEdit, replies, partners, lanes, requests }: { rfqId: string; canEdit: boolean; replies: SourcingReply[]; partners: Partner[]; lanes: SourcingLane[]; requests: SourcingRequest[] }) {
  return (
    <div className="stack" data-testid="replies">
      <h3><T>Replies</T></h3>
      {replies.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No reply yet.</T></p> : (
        <ul className="stack plain-list">{replies.map((r) => <li key={r.id}><ReplyCard rfqId={rfqId} r={r} canEdit={canEdit} lanes={lanes} asked={requests.find((x) => x.id === r.request_id)?.laneIds ?? []} /></li>)}</ul>
      )}
      {canEdit && <PasteReply rfqId={rfqId} partners={partners} lanes={lanes} />}
    </div>
  );
}

/** The several prices a partner gave (stored with the reply as JSON): shown as a short list for a person to pick from. `reason` is set when ONE figure was ambiguous (3.700). */
function optionsOf(note: string | null): { items: string[]; evidence: Array<string | null>; why: string | null; reason: string | null; seen: string | null; choices: Array<{ figure: string; words: string; amount: string }>; blank: boolean[]; assumed: Array<string | null> } | null {
  if (!note) return null;
  try {
    const o = JSON.parse(note) as { options?: Array<{ currency?: string; unit_amount?: number; unit_said?: string; label?: string; evidence?: string; currency_assumed?: string }>; why?: string | null; reason?: string | null; evidence?: { price?: string } };
    if (!Array.isArray(o.options)) return null;
    const choices = o.options.map((x) => {
      const m = /^(.*?)\s*\((.*)\)\s*$/.exec(x.label ?? '');
      const amount = typeof x.unit_amount === 'number' ? money(x.unit_amount) : '';
      return { figure: (m?.[1] ?? x.label ?? amount).trim(), words: (m?.[2] ?? amount).trim(), amount };
    });
    return { items: o.options.map((x) => `${x.label ? `${x.label}: ` : ''}${x.currency ?? ''} ${typeof x.unit_amount === 'number' ? money(x.unit_amount) : ''} ${x.unit_said ?? ''}`.replace(/\s+/g, ' ').trim()), evidence: o.options.map((x) => (typeof x.evidence === 'string' && x.evidence ? x.evidence : null)), why: o.why ?? null, reason: o.reason ?? null, seen: typeof o.evidence?.price === 'string' ? o.evidence.price : null, choices, blank: o.options.map((x) => !x.currency), assumed: o.options.map((x) => (typeof x.currency_assumed === 'string' ? x.currency_assumed : null)) };
  } catch { return null; }
}

function ReplyCard({ rfqId, r, canEdit, lanes, asked }: { rfqId: string; r: SourcingReply; canEdit: boolean; lanes: SourcingLane[]; asked: string[] }) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // a two-lane RFQ: which lane(s) the chosen price covers (the lane of a one-lane request is taken as the start)
  const [pickLane, setPickLane] = useState(asked.length === 1 ? asked[0]! : '');
  // kept by the pane: a price taken from an option can move the work to its next step (the pane follows); this answer stays on screen there
  const [msg, setMsg] = usePaneMessage<{ ok: boolean; text: string }>(`reply:${r.id}`);
  // an option read with no currency: the person types it; nothing is filled in for them
  const [currency, setCurrency] = useState('');
  const down = tr('The service is not answering. Try again in a moment.');
  const base = `/rfqs/${encodeURIComponent(rfqId)}/sourcing/replies/${encodeURIComponent(r.id)}`;
  async function reread() {
    setBusy(true); setMsg(null);
    const x = await send(`${base}/reread`, 'POST', undefined, down);
    setBusy(false);
    if (!x.ok) return setMsg({ ok: false, text: x.text });
    setMsg({ ok: true, text: tr('Read again.') }); router.refresh();
  }
  async function followup() {
    setBusy(true); setMsg(null);
    const x = await send(`${base}/followup`, 'POST', text.trim() ? { text: text.trim() } : {}, down);
    setBusy(false);
    if (!x.ok) return setMsg({ ok: false, text: x.text });
    setAsk(false); setText(''); setMsg({ ok: true, text: tr('A question for this partner is ready as a draft above. Nothing was sent.') }); router.refresh();
  }
  async function pick(index: number, needsCurrency = false) {
    if (needsCurrency && !/^[A-Za-z]{3}$/.test(currency.trim())) return setMsg({ ok: false, text: tr('Set the currency first: type its three letters, for example USD.') });
    if (lanes.length > 1 && !pickLane) return setMsg({ ok: false, text: tr('Say which lane or lanes this price covers.') });
    setBusy(true); setMsg(null);
    const x = await send(`${base}/pick`, 'POST', { index, ...(lanes.length > 1 ? { laneIds: laneIdsOf(pickLane) } : {}), ...(needsCurrency ? { currency: currency.trim().toUpperCase() } : {}) }, down);
    setBusy(false);
    if (!x.ok) return setMsg({ ok: false, text: x.text });
    setMsg({ ok: true, text: tr('The quote was taken from the option you chose.') }); router.refresh();
  }
  const outcome = OUTCOME_WORDS[r.outcome];
  const opts = r.outcome === 'options' ? optionsOf(r.note) : null;
  const ambiguous = opts != null && opts.reason === 'ambiguous_figure' && opts.choices.length === 2;
  // two readings that disagree, or the breaks of an air table whose chargeable weight is not known: each option is a complete price a person can choose with one click
  const pickable = opts != null && (opts.reason === 'disagree' || opts.reason === 'needs_chargeable_weight' || opts.reason === 'needs_currency') && opts.items.length > 0;
  return (
    <article className="draft" data-testid="reply" data-partner={r.partner_name}>
      <p className="draft-to">
        <Icon name="mail" size={18} /><span><b dir="auto">{r.partner_name}</b> · <span className="muted small">{formatWhen(r.received_at, lang, zone)}</span></span>{' '}
        <StatusPill tone={r.outcome === 'quote' ? 'ok' : r.outcome === 'declined' ? 'neutral' : 'need'}>{outcome ? <TD>{outcome}</TD> : r.outcome}</StatusPill>
        <span className="chip">{r.source === 'pasted' ? <T>Pasted in</T> : <T>Mail</T>}</span>
      </p>
      {r.read_by && <p className="muted small" style={{ margin: 0 }} data-testid="read-by"><T vars={{ who: r.read_by }}>{'Read by: {who}'}</T></p>}
      {opts && canEdit && lanes.length > 1 && (pickable || ambiguous) && (
        <label className="field" data-testid="pick-lane"><span><T>Which lane does the price you choose cover?</T></span><LaneChoice lanes={lanes} value={pickLane} onChange={setPickLane} name="pickLane" /></label>
      )}
      {opts && !ambiguous && (
        <div className="stack" data-testid="reply-options" data-reason={opts.reason ?? ''}>
          {opts.reason === 'needs_currency'
            ? <p style={{ margin: 0 }} data-testid="options-why"><T>No currency is stated beside these figures. Set the currency, then choose the price. Spot never chooses it for you.</T></p>
            : opts.why && <p className="muted small" style={{ margin: 0 }} dir="auto" data-testid="options-why">{opts.why}</p>}
          {opts.seen && <div className="small muted evidence" data-testid="evidence-price"><q dir="auto">{opts.seen}</q></div>}
          {canEdit && pickable && opts.blank.some(Boolean) && (
            <label className="field"><span><T>Set the currency</T></span><input className="input" name="pickCurrency" data-testid="pick-currency" dir="ltr" maxLength={3} placeholder="" value={currency} onChange={(e) => setCurrency(e.target.value)} /></label>
          )}
          <ul className="plain-list">
            {opts.items.map((o, i) => (
              <li key={i}>
                <span dir="auto">{o}</span><AssumedCurrency from={opts.assumed[i]} />
                {opts.evidence[i] && <div className="small muted evidence" data-testid="option-evidence"><q dir="auto">{opts.evidence[i]}</q></div>}
                {canEdit && pickable && <button type="button" className="button small" disabled={busy} data-testid="pick-option" onClick={() => void pick(i, opts.blank[i])}><T>Use this one</T></button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {opts && ambiguous && (
        <div className="stack" data-testid="reply-options" data-reason="ambiguous_figure">
          <p style={{ margin: 0 }} data-testid="ambiguous-explanation"><T vars={{ figure: opts.choices[0]!.figure, small: lang === 'ar' ? opts.choices[0]!.amount : opts.choices[0]!.words, large: lang === 'ar' ? opts.choices[1]!.amount : opts.choices[1]!.words }}>{'Spot could not tell if {figure} means {small} or {large}. Nothing is taken until you choose.'}</T></p>
          {canEdit && (
            <div className="row-wrap">
              {opts.choices.map((c, i) => <button key={i} type="button" className="button" disabled={busy} data-testid="pick-option" onClick={() => void pick(i)}><T vars={{ figure: c.figure }}>{'Use {figure}'}</T></button>)}
            </div>
          )}
        </div>
      )}
      {!opts && r.note && <p className="muted" style={{ margin: 0 }} dir="auto" data-testid="reply-note">{r.note === CAP_NOTE ? trd(CAP_NOTE) : r.note}</p>}
      {r.note === CAP_NOTE && canEdit && <div><button type="button" className="button small" data-testid="enter-by-hand" onClick={openHandEntry}><Icon name="edit" size={16} /><T>Enter the price by hand</T></button></div>}
      {r.subject && <p style={{ margin: 0 }} dir="auto"><b>{r.subject}</b></p>}
      <details className="disclosure"><summary><T>Read the reply</T></summary><pre className="mail-text" dir="auto">{r.body}</pre>{r.truncated && <p className="muted small"><T>The reply was long: only the first part is kept.</T></p>}</details>
      {r.files.length > 0 && (
        <ul className="plain-list" data-testid="reply-files">
          {r.files.map((f) => (
            <li key={f.id} className="row-wrap">
              <Icon name="paperclip" size={16} />
              {f.status === 'stored'
                ? <a className="task-link" href={`/api/proxy${base}/files/${encodeURIComponent(f.id)}`} download={f.filename}><Latin>{f.filename}</Latin></a>
                : <Latin>{f.filename}</Latin>}
              <span className="small muted"><T vars={{ kb: Math.max(1, Math.round(f.bytes / 1024)) }}>{'{kb} KB'}</T></span>
              {f.status !== 'stored' && <span className="chip">{FILE_STATUS_WORDS[f.status] ? <TD>{FILE_STATUS_WORDS[f.status]!}</TD> : f.status}</span>}
              {f.read_status === 'not_read' && (
                <span className="small" data-testid="file-not-read"><span className="status-line bad"><Icon name="alert" size={16} /><T vars={{ reason: (f.read_note ?? '').replace(/^not read:\s*/i, '') }}>{'This file could not be read: {reason}'}</T></span>{' '}
                  {canEdit && <button type="button" className="button small" data-testid="enter-by-hand" onClick={openHandEntry}><Icon name="edit" size={16} /><T>Enter the price by hand</T></button>}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="row-wrap">
          <button type="button" className="button small" disabled={busy} data-testid="reread" onClick={() => void reread()}><Icon name="undo" size={16} /><T>Read again</T></button>
          <button type="button" className="button small" aria-expanded={ask} data-testid="ask-question" onClick={() => setAsk(!ask)}><Icon name="help" size={16} /><T>Ask a question</T></button>
        </div>
      )}
      {ask && (
        <div className="stack">
          <label className="field"><span><T>Your question (leave empty to ask for what is missing)</T></span><textarea name="followupText" dir="auto" rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
          <div><button type="button" className="button primary" disabled={busy} data-testid="followup-draft" onClick={() => void followup()}><T>Write the question as a draft</T></button></div>
        </div>
      )}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </article>
  );
}

function PartnerSelect({ partners, value, onChange, name }: { partners: Partner[]; value: string; onChange: (v: string) => void; name: string }) {
  const tr = useTr();
  return (
    <select className="input" name={name} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{tr('Choose a partner')}</option>
      {partners.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

/** A reply that came by phone, chat or another mail: paste its words and Spot reads it like a mail. */
function PasteReply({ rfqId, partners, lanes }: { rfqId: string; partners: Partner[]; lanes: SourcingLane[] }) {
  const tr = useTr();
  const router = useRouter();
  const [partnerId, setPartnerId] = useState('');
  const [text, setText] = useState('');
  const [pasteLane, setPasteLane] = useState('');
  const [busy, setBusy] = useState(false);
  // kept by the pane: the first price moves the work to "Compare prices" and the pane follows it; this answer stays on screen there
  const [msg, setMsg] = usePaneMessage<{ ok: boolean; text: string }>(`paste-reply:${rfqId}`);
  const [open, setOpen] = useState(!!msg);
  useEffect(() => { if (msg) setOpen(true); }, [msg]);
  async function paste(e: React.FormEvent) {
    e.preventDefault();
    if (!partnerId || !text.trim()) return setMsg({ ok: false, text: tr('Choose the partner and paste the reply.') });
    setBusy(true); setMsg(null);
    const r = await send<{ outcome?: string; duplicate?: boolean; needsLane?: boolean }>(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/replies`, 'POST', { partnerId, text: text.trim(), ...(lanes.length > 1 && pasteLane ? { laneIds: laneIdsOf(pasteLane) } : {}) }, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.text });
    const o = r.data?.outcome;
    setMsg({
      ok: true,
      text: r.data?.duplicate ? tr('That reply was already added.') : o === 'quote' && r.data?.needsLane ? tr('The reply was read and a price was found. Say below which lane it covers.') : o === 'quote' ? tr('The reply was read and a price was found. It is in the table below.')
        : o === 'options' ? tr('The partner gave several prices. Look at the reply above, then enter the one to use.') : o === 'declined' ? tr('The partner said no.')
        : o === 'question' ? tr('The partner asked a question. Look at the reply above.') : tr('No price could be found in that reply. You can enter it by hand.'),
    });
    setText(''); router.refresh();
  }
  return (
    <details className="fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} data-testid="paste-reply-fold">
    <summary><h4><T>Paste a reply</T></h4><Icon name="chevronDown" size={16} /></summary>
    <form className="form-stack" onSubmit={(e) => void paste(e)} noValidate data-testid="paste-reply">
      <p className="muted small" style={{ margin: 0 }}><T>A partner answered by phone message, chat or another mail? Paste what they wrote.</T></p>
      <label className="field"><span><T>Which partner</T></span><PartnerSelect partners={partners} value={partnerId} onChange={setPartnerId} name="pasteReplyPartner" /></label>
      {lanes.length > 1 && <label className="field"><span><T>Which lane does the price cover? (leave it to say later)</T></span><LaneChoice lanes={lanes} value={pasteLane} onChange={setPasteLane} name="pasteReplyLane" withNone={tr('Say later')} /></label>}
      <label className="field"><span><T>What they wrote</T></span><textarea name="pasteReplyText" dir="auto" rows={5} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="save-row">
        <button type="submit" className="button" disabled={busy} data-testid="paste-reply-add"><Icon name="plus" /><T>Add the reply</T></button>
        {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'} data-testid="paste-reply-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
      </div>
    </form>
    </details>
  );
}

/** The prices received, side by side. "Correct" changes one; "Enter a quote by hand" adds one. Comparing them is the next round. */
/** The note of a reply that says the daily limit for reading images was reached: shown in the reader's language. */
const CAP_NOTE = uiText('Today’s limit for reading images has been reached. Enter the figures by hand.');

/** Opens the existing hand-entry form (the "Enter a quote by hand" button of the prices table) and brings it into view. */
function openHandEntry() {
  const b = document.querySelector<HTMLButtonElement>('[data-testid="quote-enter"]');
  if (b) { if (b.getAttribute('aria-expanded') !== 'true') b.click(); setTimeout(() => document.querySelector('[data-testid="quote-form"]')?.scrollIntoView({ block: 'center' }), 50); }
}

/**
 * A price read from a page image (a scan, a photo, a screenshot). There is no text to check the figures against, so the amber label stays until a person has checked them against the attachment on "Review the price"
 * (the figures to check, and the tick that they were checked, are on that screen, beside the option; the one button there records it). Until then the price cannot be chosen. The sentences the model transcribed are shown next to the link to the attachment.
 */
function ImageRead({ rfqId, q }: { rfqId: string; q: SourcingQuote }) {
  const lang = useLang();
  const zone = useZone();
  const files = (q.image_files ?? []).filter((f) => f.id && q.reply_id);
  const lines = Object.entries(q.evidence ?? {}).filter(([k, v]) => k !== 'from_image' && k !== 'typed' && k !== 'currency_assumed' && k !== 'two_readings' && v);   // two_readings (round 4.0) is not a sentence
  if (!q.read_from_image) return null;
  const confirmed = !!q.image_confirmed_by;
  return (
    <div className="stack" data-testid="image-read" data-confirmed={confirmed ? 'yes' : 'no'}>
      {confirmed
        ? <div className="small" data-testid="image-confirmed"><StatusPill tone="ok" icon="check"><T vars={{ name: q.image_confirmed_by_name ?? '', when: q.image_confirmed_at ? formatWhen(q.image_confirmed_at, lang, zone) : '' }}>{'Read from an image, confirmed by {name} on {when}'}</T></StatusPill>{q.image_corrected && <span className="small muted"> <T>The figures were corrected.</T></span>}</div>
        : <div data-testid="image-label"><StatusPill tone="wait" icon="alert"><T>Read from an image: check it against the attachment</T></StatusPill></div>}
      {files.length > 0 && <div className="small" data-testid="image-files">{files.map((f) => <a key={f.id} className="task-link" data-testid="image-file" href={`/api/proxy/rfqs/${encodeURIComponent(rfqId)}/sourcing/replies/${encodeURIComponent(q.reply_id!)}/files/${encodeURIComponent(f.id!)}`} download={f.filename}><Icon name="paperclip" size={16} /> <Latin>{f.filename}</Latin></a>)}</div>}
      {lines.length > 0 && !confirmed && (
        <details className="small muted" data-testid="image-transcribed"><summary><T>What the model read from the image</T></summary>
          <ul className="plain-list">{lines.map(([k, v]) => <li key={k}><q dir="auto">{v}</q></li>)}</ul></details>
      )}
    </div>
  );
}

function Quotes({ rfqId, canEdit, quotes, partners, lanes, quoteCurrency }: { rfqId: string; canEdit: boolean; quotes: SourcingQuote[]; partners: Partner[]; lanes: SourcingLane[]; quoteCurrency: string }) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const [form, setForm] = useState<{ quote: SourcingQuote | null } | null>(null);
  const day = (d: string | null) => (d ? d : tr('Not stated'));
  return (
    <div className="stack" data-testid="quotes">
      <h3><T>Prices received</T></h3>
      {quotes.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No price yet.</T></p> : (
        <div className="table-wrap">
          <table className="stack-table" aria-label={tr('Partner prices')} data-testid="quote-table">
            <thead><tr><th><T>Partner</T></th>{lanes.length > 1 && <th><T>Lane</T></th>}<th><T>Price</T></th><th><T>Total</T></th><th><T>Transit time</T></th><th><T>Valid until</T></th><th><T>Route</T></th><th><T>Where the price stops</T></th><th><T>Where it came from</T></th><th><T>How sure</T></th>{canEdit && <th><span className="visually-hidden"><T>Actions</T></span></th>}</tr></thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id} data-testid="quote-row" data-partner={q.partner_name}>
                  <td data-label={tr('Partner')}>{q.sheet_name ? <SheetSource name={q.sheet_name} version={q.sheet_version ?? 1} lineNo={q.sheet_line_no ?? 0} /> : <b dir="auto">{q.partner_name}</b>}{q.carrier && <div className="small muted" dir="auto">{q.carrier}</div>}<Snippet q={q} k="carrier" /></td>
                  {lanes.length > 1 && <td data-label={tr('Lane')}><LaneCell rfqId={rfqId} q={q} lanes={lanes} canEdit={canEdit} /></td>}
                  <td data-label={tr('Price')}><Latin>{q.currency} {money(q.unit_amount)}</Latin><AssumedCurrency from={q.evidence?.currency_assumed} currency={q.currency} /> <span className="small muted">{UNIT_WORDS[q.unit] ? <TD>{UNIT_WORDS[q.unit]!}</TD> : q.unit}</span>
                    <Snippet q={q} k="price" also={['currency', 'unit', 'total', 'working']} />
                    <ImageRead rfqId={rfqId} q={q} />
                    {q.source === 'sheet' && <SheetBreakdown charges={q.charges} />}
                    {q.covers && <div className="small muted" data-testid="quote-covers-line"><T>Price covers</T>: {(['origin', 'freight', 'destination'] as const).filter((k) => q.covers![k]).map((k) => trd(COMPONENT_WORDS[k]!)).join(', ')}</div>}</td>
                  <td data-label={tr('Total')}>{q.total_amount != null ? <Latin>{q.currency} {money(q.total_amount)}</Latin> : <span className="muted"><T>Not worked out</T></span>}</td>
                  <td data-label={tr('Transit time')}>{q.transit_days != null ? <T vars={{ n: q.transit_days }}>{'{n|day}'}</T> : <span className="muted"><T>Not stated</T></span>}<Snippet q={q} k="transit" /></td>
                  <td data-label={tr('Valid until')}><Latin>{day(q.valid_until)}</Latin><Snippet q={q} k="validity" /></td>
                  <td data-label={tr('Route')}><span data-testid="quote-routing"><Said s={routingText(q)} /></span><Snippet q={q} k="routing" /></td>
                  <td data-label={tr('Where the price stops')}><span data-testid="quote-coverage"><Said s={coverageText(q.coverage)} /></span><Snippet q={q} k="coverage" /></td>
                  <td data-label={tr('Where it came from')}>{q.source === 'read' ? <T>Read from a reply</T> : q.source === 'sheet' ? <T>Your rate sheet</T> : <T>Typed in</T>}<div className="small muted">{formatWhen(q.received_at, lang, zone)}</div></td>
                  <td data-label={tr('How sure')}>{CONFIDENCE_WORDS[q.confidence] ? <TD>{CONFIDENCE_WORDS[q.confidence]!}</TD> : q.confidence}</td>
                  {canEdit && <td className="action-col">{q.source !== 'sheet' && <button type="button" className="button small" data-testid="quote-correct" onClick={() => setForm({ quote: q })}><Icon name="edit" size={16} /><T>Correct</T></button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canEdit && <div><button type="button" className="button" aria-expanded={!!form} data-testid="quote-enter" onClick={() => setForm(form ? null : { quote: null })}><Icon name={form ? 'x' : 'plus'} />{form ? <T>Close</T> : <T>Enter a quote by hand</T>}</button></div>}
      {canEdit && form && <QuoteForm key={form.quote?.id ?? 'new'} rfqId={rfqId} partners={partners} quote={form.quote} lanes={lanes} quoteCurrency={quoteCurrency} onClose={() => setForm(null)} />}
    </div>
  );
}

/** The lane(s) a quote prices, or (amber) the question a person must answer before the price is compared. */
function LaneCell({ rfqId, q, lanes, canEdit }: { rfqId: string; q: SourcingQuote; lanes: SourcingLane[]; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const w = laneWords(q, lanes);
  async function assign(ids: string[]) {
    setBusy(true); setErr(null);
    const r = await send(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/quotes/${encodeURIComponent(q.id)}/lanes`, 'POST', { laneIds: ids }, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) return setErr(r.text);
    router.refresh();
  }
  if (w.key === 'lane1' || w.key === 'lane2') return <span data-testid="quote-lane" data-lane={w.n}><T vars={{ n: w.n ?? 1 }}>{'Lane {n}'}</T></span>;
  if (w.key === 'both') return <span data-testid="quote-lane" data-lane="both"><T>Both lanes: through rate</T></span>;
  return (
    <div className="notice" style={{ margin: 0 }} data-testid="quote-needs-lane" role="group" aria-label={tr('Which lane does this price cover?')}>
      <p style={{ margin: '0 0 6px' }}><b><T>Which lane does this price cover?</T></b></p>
      <p className="small muted" style={{ margin: '0 0 6px' }}><T>It is not compared until you say.</T></p>
      {canEdit && (
        <div className="row-wrap">
          {lanes.map((l) => <button key={l.id} type="button" className="button small" disabled={busy} data-testid={`assign-lane-${l.seq}`} onClick={() => void assign([l.id])}><T vars={{ n: l.seq }}>{'Lane {n}'}</T></button>)}
          <button type="button" className="button small" disabled={busy} data-testid="assign-lane-both" onClick={() => void assign(lanes.map((l) => l.id))}><T>Both: through rate</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: '6px 0 0' }}>{err}</p>}
    </div>
  );
}

/** A quote typed in, or the same form to correct one that was read. */
function QuoteForm({ rfqId, partners, quote, lanes, quoteCurrency, onClose }: { rfqId: string; partners: Partner[]; quote: SourcingQuote | null; lanes: SourcingLane[]; /** The company's quotation currency: a new price starts on it (empty when none is set). */ quoteCurrency: string; onClose: () => void }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [partnerId, setPartnerId] = useState(quote?.partner_id ?? '');
  const [currency, setCurrency] = useState(quote?.currency ?? quoteCurrency);   // a new price starts on the company's quotation currency; nothing is guessed when none is set
  const [amount, setAmount] = useState(quote ? String(quote.unit_amount) : '');
  const [unit, setUnit] = useState<string>(quote?.unit ?? '');   // a new price: the person chooses what it is per (nothing is assumed)
  const [transit, setTransit] = useState(quote?.transit_days != null ? String(quote.transit_days) : '');
  const [etd, setEtd] = useState(quote?.etd ?? '');
  const [valid, setValid] = useState(quote?.valid_until ?? '');
  const [carrier, setCarrier] = useState(quote?.carrier ?? '');
  const [routing, setRouting] = useState<string>(quote?.routing ?? '');
  const [via, setVia] = useState(quote?.via_port ?? '');
  const [from, setFrom] = useState<string>(quote?.coverage?.from ?? '');
  const [to, setTo] = useState<string>(quote?.coverage?.to ?? '');
  const [stops, setStops] = useState(quote?.coverage?.covers_to ?? '');
  const [notes, setNotes] = useState(quote?.notes ?? '');
  // what the typed price covers (nothing is ticked to start with: the person chooses), and the charge lines a person typed (the ones read from a mail are not shown here and are left as they are)
  const [covers, setCovers] = useState<{ origin: boolean; freight: boolean; destination: boolean }>(quote?.covers ?? { origin: false, freight: false, destination: false });
  const [coversTouched, setCoversTouched] = useState(false);
  const [lines, setLines] = useState<LineForm[]>((quote?.charges ?? []).filter((c) => c.hand).map((c) => ({ section: c.section, label: c.label, amount: String(c.amount), currency: c.currency, basis: c.basis })));
  const [linesTouched, setLinesTouched] = useState(false);
  const [laneSel, setLaneSel] = useState<string>(quote?.lane_ids?.length ? quote.lane_ids.join(',') : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = parseAmount(amount);
    if (!quote && !partnerId) return setErr(tr('Choose a partner.'));
    if (!/^[A-Za-z]{3}$/.test(currency.trim())) return setErr(tr('The currency is three letters, for example USD.'));
    if (n === null || n <= 0) return setErr(tr('The price must be a number above zero.'));
    if (!unit) return setErr(tr('Choose what the price is per: container, cbm, kg, truck, pallet or the whole shipment.'));
    const days = transit.trim() ? Number(transit) : null;
    if (days !== null && (!Number.isInteger(days) || days <= 0)) return setErr(tr('The transit time is a whole number of days.'));
    if (!covers.origin && !covers.freight && !covers.destination) return setErr(tr('Tick at least one thing the price covers.'));
    if (lanes.length > 1 && !laneSel && !quote?.needs_lane) return setErr(tr('Say which lane or lanes this price covers.'));
    const handLines: Array<{ section: string; label: string; amount: number; currency: string; basis: string }> = [];
    for (const [i, l] of lines.entries()) {
      const a = parseAmount(l.amount);
      if (!l.label.trim()) return setErr(tr('Charge line {n}: give it a name.', { n: i + 1 }));
      if (a === null || a <= 0) return setErr(tr('Charge line {n}: the amount must be a number above zero.', { n: i + 1 }));
      if (!/^[A-Za-z]{3}$/.test(l.currency.trim())) return setErr(tr('Charge line {n}: the currency is three letters, for example USD.', { n: i + 1 }));
      handLines.push({ section: l.section, label: l.label.trim(), amount: a, currency: l.currency.trim().toUpperCase(), basis: l.basis });
    }
    setBusy(true); setErr(null);
    const coverage = from || to || stops.trim() || quote?.coverage?.text ? { from: (from || null) as 'port' | 'airport' | 'door' | null, to: (to || null) as 'port' | 'airport' | 'door' | null, covers_to: stops.trim() || null, text: quote?.coverage?.text ?? null } : null;
    const body = {
      currency: currency.trim().toUpperCase(), unit_amount: n, unit, transit_days: days, etd: etd || null, valid_until: valid || null, carrier: carrier.trim() || null, notes: notes.trim() || null,
      routing: routing || null, via_port: routing === 'via_hub' ? via.trim() || null : null, coverage,
      ...(lanes.length > 1 && laneSel ? { laneIds: laneIdsOf(laneSel) } : {}),
      ...(!quote || coversTouched ? { covers } : {}), ...(!quote ? (handLines.length ? { hand_charges: handLines } : {}) : linesTouched ? { hand_charges: handLines } : {}),
    };
    const base = `/rfqs/${encodeURIComponent(rfqId)}/sourcing/quotes`;
    const r = await send(quote ? `${base}/${encodeURIComponent(quote.id)}` : base, quote ? 'PATCH' : 'POST', quote ? body : { partnerId, ...body }, tr('The service is not answering. Try again in a moment.'));
    setBusy(false);
    if (!r.ok) return setErr(r.text);
    onClose(); router.refresh();
  }

  return (
    <form className="form-stack" onSubmit={(e) => void save(e)} noValidate data-testid="quote-form">
      <h4 style={{ margin: 0 }}>{quote ? <T vars={{ name: quote.partner_name }}>{'Correct the price from {name}'}</T> : <T>Enter a quote by hand</T>}</h4>
      {!quote && <label className="field"><span><T>Which partner</T></span><PartnerSelect partners={partners} value={partnerId} onChange={setPartnerId} name="quotePartner" /></label>}
      {lanes.length > 1 && <label className="field"><span><T>Which lane does this price cover?</T></span><LaneChoice lanes={lanes} value={laneSel} onChange={setLaneSel} name="quoteLane" /></label>}
      <div className="inline-form">
        <label className="field"><span><T>Currency</T></span><input className="input" name="quoteCurrency" dir="ltr" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value)} /></label>
        <label className="field"><span><T>Price</T></span><input className="input" name="quoteAmount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="field"><span><T>The price is</T></span>
          <select className="input" name="quoteUnit" value={unit} onChange={(e) => setUnit(e.target.value)}><option value="" disabled>{tr('Choose')}</option>{UNITS.map((u) => <option key={u} value={u}>{trd(UNIT_WORDS[u]!)}</option>)}</select></label>
      </div>
      <div className="inline-form">
        <label className="field"><span><T>Transit time (days)</T></span><input className="input" name="quoteTransit" dir="ltr" inputMode="numeric" value={transit} onChange={(e) => setTransit(e.target.value)} /></label>
        <label className="field"><span><T>Leaves on</T></span><input className="input" name="quoteEtd" type="date" dir="ltr" value={etd} onChange={(e) => setEtd(e.target.value)} /></label>
        <label className="field"><span><T>Valid until</T></span><input className="input" name="quoteValid" type="date" dir="ltr" value={valid} onChange={(e) => setValid(e.target.value)} /></label>
      </div>
      <label className="field"><span><T>Carrier</T></span><input className="input" name="quoteCarrier" dir="auto" value={carrier} onChange={(e) => setCarrier(e.target.value)} /></label>
      <div className="inline-form">
        <label className="field"><span><T>Route</T></span>
          <select className="input" name="quoteRouting" value={routing} onChange={(e) => setRouting(e.target.value)}>
            <option value="">{tr('Not stated')}</option><option value="direct">{tr('Direct')}</option><option value="via_hub">{tr('Via a hub')}</option>
          </select></label>
        {routing === 'via_hub' && <label className="field"><span><T>Hub port</T></span><input className="input" name="quoteVia" dir="auto" value={via} onChange={(e) => setVia(e.target.value)} /></label>}
      </div>
      <div className="inline-form">
        <label className="field"><span><T>The price starts at</T></span>
          <select className="input" name="quoteFrom" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">{tr('Not stated')}</option><option value="port">{tr('The port')}</option><option value="airport">{tr('The airport')}</option><option value="door">{tr('The door')}</option>
          </select></label>
        <label className="field"><span><T>The price stops at</T></span>
          <select className="input" name="quoteTo" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">{tr('Not stated')}</option><option value="port">{tr('The port')}</option><option value="airport">{tr('The airport')}</option><option value="door">{tr('The door')}</option>
          </select></label>
        <label className="field"><span><T>Stops at this place (if named)</T></span><input className="input" name="quoteStops" dir="auto" value={stops} onChange={(e) => setStops(e.target.value)} /></label>
      </div>
      <fieldset className="stack" style={{ gap: 6, border: 0, padding: 0, margin: 0 }} data-testid="quote-covers">
        <legend><b><T>The price covers</T></b></legend>
        <p className="muted small" style={{ margin: 0 }}><T>Tick what the price you typed already includes. Something that is ticked but has no charge line below is counted as included in this price. What is not ticked and has no line is not priced.</T></p>
        <div className="row-wrap">
          {(['origin', 'freight', 'destination'] as const).map((k) => (
            <label key={k} className="switch-row" style={{ gap: 6 }}>
              <input type="checkbox" name={`covers-${k}`} data-testid={`covers-${k}`} checked={covers[k]} onChange={(e) => { setCovers({ ...covers, [k]: e.target.checked }); setCoversTouched(true); }} />
              <span>{k === 'origin' ? <T>Origin charges</T> : k === 'freight' ? <T>Freight</T> : <T>Destination charges</T>}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="stack" style={{ gap: 6 }} data-testid="quote-lines">
        <b><T>Charge lines</T></b>
        <p className="muted small" style={{ margin: 0 }}><T>Optional. A charge on top of the price, by part of the journey. Origin and destination lines count for that part. Freight and other lines are added to the freight.</T></p>
        {lines.map((l, i) => (
          <div key={i} className="inline-form" data-testid="quote-line">
            <label className="field"><span><T>Part</T></span><select className="input" name={`lineSection${i}`} value={l.section} onChange={(e) => { setLines(lines.map((x, j) => (j === i ? { ...x, section: e.target.value } : x))); setLinesTouched(true); }}>{LINE_SECTIONS.map((o) => <option key={o.v} value={o.v}>{trd(o.label)}</option>)}</select></label>
            <label className="field"><span><T>Charge</T></span><input className="input" name={`lineLabel${i}`} dir="auto" value={l.label} onChange={(e) => { setLines(lines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x))); setLinesTouched(true); }} /></label>
            <label className="field"><span><T>Amount</T></span><input className="input" name={`lineAmount${i}`} dir="ltr" inputMode="decimal" value={l.amount} onChange={(e) => { setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x))); setLinesTouched(true); }} /></label>
            <label className="field"><span><T>Currency</T></span><input className="input" name={`lineCurrency${i}`} dir="ltr" maxLength={3} value={l.currency} onChange={(e) => { setLines(lines.map((x, j) => (j === i ? { ...x, currency: e.target.value } : x))); setLinesTouched(true); }} /></label>
            <label className="field"><span><T>Charged</T></span><select className="input" name={`lineBasis${i}`} value={l.basis} onChange={(e) => { setLines(lines.map((x, j) => (j === i ? { ...x, basis: e.target.value } : x))); setLinesTouched(true); }}>{LINE_BASES.map((o) => <option key={o.v} value={o.v}>{trd(o.label)}</option>)}</select></label>
            <div className="field"><span aria-hidden="true">&nbsp;</span><button type="button" className="button small danger" data-testid="line-remove" onClick={() => { setLines(lines.filter((_, j) => j !== i)); setLinesTouched(true); }}><Icon name="trash" size={16} /><T>Remove</T></button></div>
          </div>
        ))}
        <div><button type="button" className="button small" data-testid="line-add" onClick={() => { setLines([...lines, { section: 'destination', label: '', amount: '', currency: currency.trim().toUpperCase(), basis: 'flat' }]); setLinesTouched(true); }}><Icon name="plus" size={16} /><T>Add a charge line</T></button></div>
      </div>
      <label className="field"><span><T>Notes</T></span><textarea name="quoteNotes" dir="auto" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div className="save-row">
        <button type="submit" className="button primary" disabled={busy} data-testid="quote-save">{quote ? <T>Save the correction</T> : <T>Save the quote</T>}</button>
        <button type="button" className="button" onClick={onClose}><T>Cancel</T></button>
      </div>
    </form>
  );
}
