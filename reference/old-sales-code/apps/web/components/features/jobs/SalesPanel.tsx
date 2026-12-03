'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { SalesMessage, SalesViewData } from '@/lib/types';
import { fmtInZone } from '@/lib/format';
import { Card, StatusPill } from '@/components/ui';
import { ReceivedQuotes, type ReceivedReply } from './ReceivedQuotes';
import { StepSection } from './StepSection';
import { salesProgress, type StepKey } from '@/lib/sales-progress';

const KIND: Record<SalesMessage['kind'], string> = {
  rfq: 'Rate request', customer_quote: 'Quotation to the customer', booking_confirmation: 'Booking confirmation', document_request: 'Request for documents', arrival_notice: 'Arrival notice',
  late_fee_notice: 'Amendment fee notice', quote_followup: 'Reply to a partner', delivery_request: 'Request for delivery details', truck_request: 'Truck request', truck_booking: 'Truck booking', invoice: 'Invoice', payment_reminder: 'Payment reminder', enquiry_clarification: 'Questions for the customer', status_update: 'Status update to the customer', amendment_request: 'Request to the carrier for a late change',
};
const FIELD: Record<string, string> = {
  origin_port: 'Port of loading', destination_port: 'Port of discharge', origin_country: 'Origin country', destination_country: 'Destination country', mode: 'FCL or LCL', commodity: 'Cargo', container_type: 'Container type',
  container_count: 'Containers', weight_kg: 'Weight', volume_cbm: 'Volume', incoterm: 'Incoterm', ready_date: 'Cargo ready', required_by: 'Needed by',
};
const shown = (f: string, v: unknown) => (v == null || v === '' ? 'not set' : f === 'weight_kg' ? `${Number(v).toLocaleString('en-US')} kg` : f === 'volume_cbm' ? `${v} cbm` : String(v));
const UNIT: Record<string, string> = { per_container: uiText('per container'), per_cbm: uiText('per cbm'), lump_sum: uiText('in total') };
const fmt = (n: number, c: string) => `${c} ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** What Sales does with a job: get partner quotes, compare, quote the customer, book. Everything that leaves is a draft until a person sends it. */
import { PortConfirm, type UncertainPort } from '@/components/features/rates/PortConfirm';
import { T, TD, useTr, useTrD } from '@/components/T';
import { uiText } from '@/lib/tr';
/** The Sales panel is in English: the port question uses the English words. */
const PT = { pt_title: 'Which port is this?', pt_note: 'MARSA does not guess a port. Choose one (or type its UN/LOCODE); it is saved as your company\'s name for it.', pt_choose: 'Choose a port', pt_confirm: 'Confirm' };
interface BuildResult { ports?: UncertainPort[]; created: number; notes: string[]; skipped: Array<{ sheetName: string; sheetLabel: string; reason: string }>; options: Array<{ partner: string; carrier: string | null; currency: string; total: number; valid_until: string | null; warnings: string[] }> }

export function SalesPanel({ jobId, v, replies = [], zone = 'Asia/Qatar', tab: tabProp }: { jobId: string; v: SalesViewData; replies?: ReceivedReply[]; zone?: string; /** The step shown, chosen in the step bar of the job page. Defaults to the one being worked on. */ tab?: StepKey }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // The company default is only where the field STARTS. Sales confirms the margin for this shipment (the button says which) and Accounts is told.
  const [margin, setMargin] = useState(String(v.margin.pct ?? v.settings.default_margin_pct));
  const [marginNote, setMarginNote] = useState(v.margin.note ?? '');
  const [clearance, setClearance] = useState(false);
  const [built, setBuilt] = useState<BuildResult | null>(null);
  const [picked, setPicked] = useState<StepKey | null>(null);
  const [lostReason, setLostReason] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // An editor on a message that is no longer a draft (it was just sent, or discarded elsewhere) can do nothing: close it.
  useEffect(() => {
    if (open && !v.messages.some((m) => m.id === open && (m.status === 'draft' || m.status === 'failed'))) setOpen(null);
  }, [v.messages, open]);

  async function call(key: string, path: string, body?: unknown, method = 'POST') {
    setBusy(key);
    setErr(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    setBusy(null);
    if (!r.ok) { setErr(await errorText(r)); router.refresh(); return null; }
    router.refresh();
    return r.json().catch(() => ({}));
  }

  const drafts = v.messages.filter((m) => m.status === 'draft' || m.status === 'failed');
  const rfqDrafts = drafts.filter((m) => m.kind === 'rfq');
  const canSend = v.mailbox.connected && v.mailbox.can_send;
  // Where the job stands: one reading, used for every step heading (and the page header). The step being worked on is open; finished ones are folded to a line.
  const progress = salesProgress(v);
  const nowTab: StepKey = progress.current === 'handover' ? 'booking' : progress.current;
  // The step shown is the one picked in the job's step bar (default: the one being worked on). Building quotes from sheets shows the Partner quotes tab.
  useEffect(() => { setPicked(null); }, [nowTab, tabProp]);
  useEffect(() => { if (built) setPicked('partners'); }, [built]);
  const tab: StepKey = picked ?? tabProp ?? nowTab;
  // Details that decide the partners' price are still open: the requests wait for the customer's answers, so asking the partners now is the less obvious thing to do.
  const blocked = v.missing.some((m) => m.blocking) || v.open_questions.length > 0;
  const chosenQuote = v.quotes.find((q) => q.id === v.selected_id) ?? null;
  const sec = (key: StepKey) => { const s = progress.steps.find((x) => x.key === key)!; return { number: s.number, title: <TD>{s.title}</TD>, status: s.status, tone: s.tone, chip: s.chip, summary: s.summary, open: tab === key, panel: true as const }; };
  const sendAll = async () => { for (const m of rfqDrafts) if (!(await call(`send-${m.id}`, `/job-messages/${m.id}/send`, { content_hash: m.content_hash }))) break; };

  return (
    <div className="stack">
      {v.can_work && !v.mailbox.connected && <p className="notice" role="note" style={{ margin: 0 }}><T>Connect your mailbox to send.</T> <Link href="/account"><T>Account → Your email</T></Link></p>}
      {v.can_work && v.mailbox.connected && !v.mailbox.can_send && <p className="notice" role="note" style={{ margin: 0 }}><T>Allow MARSA to send from your mailbox first.</T> <Link href="/account"><T>Account → Your email</T></Link></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}

      {v.pending_amendment && (
        <Card className="card-pad" id="amendment">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>The customer asks for changes</T></h2>
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>From</T> {v.pending_amendment.from}<T>. Nothing has been changed yet.</T>{v.pending_amendment.replaces_earlier ? tr(' This replaces their earlier request.') : ''}</p>
          {Object.keys(v.pending_amendment.changes).length > 0 && (
            <div className="table-wrap"><table>
              <thead><tr><th><T>Detail</T></th><th><T>Now</T></th><th><T>They want</T></th></tr></thead>
              <tbody>{Object.entries(v.pending_amendment.changes).map(([f, c]) => <tr key={f}><td>{FIELD[f] ?? f}</td><td>{shown(f, c.from)}</td><td><b>{shown(f, c.to)}</b></td></tr>)}</tbody>
            </table></div>
          )}
          {v.pending_amendment.ambiguities.length > 0 && <p className="notice" role="note" style={{ marginBlockEnd: 0 }}><T>Unclear in their mail:</T> {v.pending_amendment.ambiguities.map((a) => `${FIELD[a.field] ?? a.field} (“${a.said}”)`).join(', ')}<T>. They will be asked.</T></p>}
          {v.can_work && (
            <div className="actions" style={{ marginBlockStart: 12 }}>
              <button className="button primary" disabled={!!busy || !Object.keys(v.pending_amendment.changes).length} onClick={() => call('amend', `/jobs/${jobId}/amendment/apply`)}><T>Apply these changes</T></button>
              <button className="button" disabled={!!busy} onClick={() => call('amend-no', `/jobs/${jobId}/amendment/dismiss`)}><T>Dismiss</T></button>
            </div>
          )}
          {v.can_work && Object.keys(v.pending_amendment.changes).length > 0 && v.messages.some((m) => m.kind === 'rfq' && m.status === 'sent') && <p className="small muted" style={{ marginBlockEnd: 0 }}><T>Partners were already asked with the old details; check whether to ask them again after applying.</T></p>}
        </Card>
      )}

      {(v.open_questions.length > 0 || v.assumptions.length > 0 || v.missing.length > 0 || v.messages.some((m) => m.kind === 'enquiry_clarification' || m.kind === 'status_update')) && (
        <Card className="card-pad" id="questions">
          <h2 className="card-title" style={{ marginBlockEnd: 8 }}><T>Waiting on the customer</T></h2>
          {v.open_questions.length > 0 && (
            <>
              <p className="secondary" style={{ marginBlockStart: 0 }}><T>These could mean more than one thing, so MARSA left them blank rather than guess.</T>{v.stage === 'enquiry' ? tr(' The rate requests wait for any that affect the route.') : ''}</p>
              <ul className="small" style={{ marginBlockStart: 0 }}>{v.open_questions.map((q) => <li key={q.field}><b>{FIELD[q.field] ?? q.field}</b><T>: they wrote “</T>{q.said}”{q.options.length ? ` (${q.options.map((o) => o.label).join(' or ')})` : ''}</li>)}</ul>
            </>
          )}
          {v.assumptions.length > 0 && (
            <>
              <p className="secondary" style={{ marginBlockStart: 0 }}><T>MARSA took these readings so nothing waits. The reply to the customer states them; they are corrected if the customer says otherwise.</T></p>
              <ul className="small" style={{ marginBlockStart: 0 }}>{v.assumptions.map((a) => <li key={a.field}><b>{FIELD[a.field] ?? a.field}</b><T>: taken as</T> {a.taken.label}{a.alternatives.length ? tr(' (could also be {v0})', { v0: a.alternatives.map((o) => o.label).join(' or ') }) : ''}<T>, from “</T>{a.said}”</li>)}</ul>
            </>
          )}
          {v.missing.length > 0 && <p className="small muted" style={{ marginBlockStart: 0 }}><T>Still missing:</T> {v.missing.map((m) => `${m.label}${m.blocking ? ' (needed before the partners are asked)' : ''}`).join(', ')}.</p>}
          <MessageList messages={v.messages.filter((m) => m.kind === 'enquiry_clarification' || m.kind === 'status_update')} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
        </Card>
      )}

      <StepSection id="step-partners" {...sec('partners')}>
        {(() => {
          const sent = v.messages.filter((m) => m.kind === 'rfq').length > 0;
          const n = v.partners_on_route.length;
          const sheets = v.can_work && (
            <>
              <button className="button" data-testid="build-from-sheets" disabled={!!busy} onClick={async () => { const r = await call('build', `/jobs/${jobId}/quotes/build-from-sheets`) as BuildResult | null; if (r) setBuilt(r); }}>{busy === 'build' ? tr('Building…') : tr('Build quotes from your rate sheets')}</button>
              <Link className="small" href="/rates"><T>Rate sheets</T></Link>
            </>
          );
          const buildResult = built && (
            <div data-testid="build-result" className="small pq-result">
              <p style={{ margin: 0 }}><b>{built.created} <T>quote</T>{built.created === 1 ? '' : 's'} <T>built from your own sheets.</T></b> <T>Every number is from a line you imported; nothing here is a live rate.</T></p>
              {built.options.map((o, i) => <p key={i} style={{ margin: '4px 0 0' }}>{o.partner}: <b>{o.currency} {o.total.toLocaleString('en-US')}</b>{o.carrier ? ` (${o.carrier})` : ''}{o.valid_until ? tr(', valid until {valid_until}', { valid_until: o.valid_until }) : ''}. {o.warnings.join(' ')}</p>)}
              {built.skipped.map((s, i) => <p key={`s${i}`} className="muted" style={{ margin: '4px 0 0' }}><T>Not used:</T> {s.sheetName} ({s.sheetLabel}): {s.reason}</p>)}
              <PortConfirm ports={built.ports ?? []} t={PT} onDone={async () => { const r = await call('build', `/jobs/${jobId}/quotes/build-from-sheets`) as BuildResult | null; if (r) setBuilt(r); }} />
              {built.notes.map((n, i) => <p key={`n${i}`} className="muted" style={{ margin: '4px 0 0' }}>{n}</p>)}
            </div>
          );
          if (!sent) return (
            <>
              {blocked && <p className="notice" role="note" style={{ margin: 0 }}><T>The partners are asked once the customer has answered the questions above: their price depends on the answers.</T></p>}
              <div className="pq-options">
                <section className="pq-option">
                  <h3><T>Ask your freight partners</T></h3>
                  <p className="secondary">{n ? tr('{length} freight partner{v1} cover this route: {v2}.', { length: n, v1: n === 1 ? '' : 's', v2: v.partners_on_route.join(', ') }) : tr('No freight partner covers this route yet.')}</p>
                  {v.can_work && <div className="pq-actions">
                    <button className={blocked ? 'button' : 'button primary'} disabled={!!busy || !n} onClick={() => call('start', `/jobs/${jobId}/sourcing/start`)}><T>Prepare the rate requests</T></button>
                    <Link className="small" href="/partners"><T>Freight partners</T></Link>
                  </div>}
                </section>
                <section className="pq-option">
                  <h3><T>Use your rate sheets</T></h3>
                  <p className="secondary"><T>Build quotes from the rates you have imported.</T></p>
                  {v.can_work && <div className="pq-actions">{sheets}</div>}
                </section>
              </div>
              {buildResult}
            </>
          );
          return (
            <>
              <p className="secondary" style={{ margin: 0 }}>
                {v.deadline && v.stage === 'sourcing' ? tr('Collecting replies until {v0}. They are compared then, or as soon as everyone has answered.', { v0: fmtInZone(v.deadline) }) : tr('Replies are read as they arrive.')}
                {n > 0 && tr(' {length} more partner{v1} on this route {v2} no request yet.', { length: n, v1: n === 1 ? '' : 's', v2: n === 1 ? 'has' : 'have' })}
              </p>
              {v.can_work && (
                <div className="pq-actions">
                  {rfqDrafts.length > 0 && <button className="button primary" disabled={!!busy || !canSend} onClick={sendAll}>{busy?.startsWith('send-') ? tr('Sending…') : tr('Send {v0}', { v0: rfqDrafts.length === 1 ? 'the request' : `all ${rfqDrafts.length} requests` })}</button>}
                  {n > 0 && <button className="button" disabled={!!busy} onClick={() => call('start', `/jobs/${jobId}/sourcing/start`)}><T>Add the other partners</T></button>}
                  {v.stage === 'sourcing' && <button className="button" disabled={!!busy} onClick={() => call('compare', `/jobs/${jobId}/sourcing/compare`)}><T>Compare now</T></button>}
                  {(v.stage === 'compare' || v.stage === 'sourcing') && <button className="button" disabled={!!busy} onClick={() => call('extend', `/jobs/${jobId}/sourcing/extend`, { hours: 24 })}><T>Wait 24 hours more</T></button>}
                </div>
              )}
              <MessageList messages={v.messages.filter((m) => m.kind === 'rfq')} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
              <ReceivedQuotes embedded customerQuoted={!!v.customer_quote}
                jobId={jobId} replies={replies} canWork={v.can_work} canChoose={['compare', 'quote'].includes(v.stage)} selectedId={v.selected_id} call={call} busy={busy} zone={zone} unselectPath={`/jobs/${jobId}/quotes/unselect`}
                drafts={<MessageList messages={v.messages.filter((m) => m.kind === 'quote_followup')} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />}
              />
              {v.can_work && <div className="pq-actions pq-more"><span className="small muted"><T>Or use your rate sheets:</T></span>{sheets}</div>}
              {buildResult}
            </>
          );
        })()}
      </StepSection>

      <StepSection id="step-compare" {...sec('compare')}>
        {v.quotes.length === 0 ? <p className="secondary" style={{ margin: 0 }}><T>The quotes appear here once a partner has answered.</T></p> : (
        <>
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>Cheapest first, in</T> {v.settings.quote_currency}<T>, among the quotes that fit the dates. The tick is the suggestion.</T>{v.quotes[0]?.compared_rule ? tr(' Compared by the Incoterm: {compared_rule}. A quote that does not price a needed part is incomplete, never cheaper.', { compared_rule: v.quotes[0].compared_rule }) : ''} <T>Choose one, or open “Received quotes” above to read a partner’s email and reply before you decide.</T></p>
          <div className="table-wrap"><table>
            <thead><tr><th><T>Partner</T></th><th><T>Quoted</T></th><th><T>This job (</T>{v.settings.quote_currency})</th><th><T>Days</T></th><th><T>Sails</T></th><th><T>Valid until</T></th><th><span className="visually-hidden"><T>Choose</T></span></th></tr></thead>
            <tbody>
              {v.quotes.map((q) => (
                <tr key={q.id}>
                  <td><b>{q.partner_name}</b>{q.carrier && <div className="small muted">{q.carrier}</div>}{q.routing === 'via_hub' && <div className="small muted" data-testid="routing">{q.via_port ? tr('Via {port}', { port: q.via_port }) : tr('Via a transshipment port')}</div>}{q.routing === 'direct' && <div className="small muted" data-testid="routing"><T>Direct</T></div>}{q.id === v.suggested_id && <div className="small" style={{ color: 'var(--ok-text)' }}><T>✓ Suggested</T></div>}</td>
                  <td>{fmt(q.unit_amount, q.currency)} {q.unit_said ? tr('per {unit_said}', { unit_said: q.unit_said }) : trd(UNIT[q.unit]!)}</td>
                  <td>{q.converted != null ? ((q.incomplete ?? []).length ? <span>{fmt(q.converted, q.quote_currency)} <b style={{ color: 'var(--danger)' }}><T>so far: INCOMPLETE</T></b></span> : <b>{fmt(q.converted, q.quote_currency)}</b>) : (q.incomplete ?? []).length ? <b style={{ color: 'var(--danger)' }}><T>INCOMPLETE</T></b> : '—'}
                    {(q.incomplete ?? []).map((m) => <div key={m} className="small" style={{ color: 'var(--danger)' }}>{m}</div>)}
                    {q.reasons.map((r) => <div key={r} className="small" style={{ color: 'var(--danger)' }}>{r}</div>)}
                    {(q.warnings ?? []).map((w) => <div key={w} className="small" style={{ color: 'var(--danger)' }}><T>Partner warns:</T> {w}</div>)}
                    <details className="reply-more"><summary><T>How this was worked out</T></summary>
                    {(q.compared_parts ?? []).length > 1 && <div className="small muted">{(q.compared_parts ?? []).map((p) => `${p.component} ${p.amount != null ? fmt(p.amount, q.quote_currency) : 'not quoted'}${p.source === 'our tariff' ? ' (our tariff)' : ''}`).join(' + ')}</div>}
                    {q.flags.map((r) => <div key={r} className="small muted">{r}</div>)}
                    {(q.other_charges ?? []).filter((t) => !(q.compared_parts ?? []).some((p) => p.component === t.section && p.amount != null)).map((t) => <div key={`${t.section}${t.currency}`} className="small">+ {t.section === 'origin' ? tr('origin local charges') : t.section === 'destination' ? tr('destination charges') : tr('other charges')} {fmt(t.total, t.currency)} <T>(not in the compared price)</T></div>)}
                    {(q.charge_notes ?? []).map((n) => <div key={n} className="small"><b>{n}</b></div>)}
                    {q.notes && <div className="small muted">{q.notes}</div>}
                    </details></td>
                  <td>{q.transit_days ?? '—'}</td><td>{q.etd ?? '—'}</td><td>{q.valid_until ?? '—'}</td>
                  <td className="action-col">{q.selected ? <><StatusPill tone="ok"><T>Chosen</T></StatusPill>{v.can_work && ['compare', 'quote'].includes(v.stage) && <button className="button" disabled={!!busy} onClick={() => call('unsel', `/jobs/${jobId}/quotes/unselect`)}><T>Choose another</T></button>}</> : v.can_work && !v.selected_id && ['compare', 'quote'].includes(v.stage) && <button className="button" disabled={!!busy} onClick={() => call('sel', `/jobs/${jobId}/quotes/${q.id}/select`)}><T>Use this</T></button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
        )}
      </StepSection>

      <StepSection id="step-customer" {...sec('customer')}>
        {chosenQuote && (
          <div data-testid="based-on" className="based-on">
            <p className="small muted" style={{ margin: '0 0 6px' }}><T>Based on this partner quote</T></p>
            <dl className="facts">
              <div><dt><T>Partner</T></dt><dd><b>{chosenQuote.partner_name}</b></dd></div>
              <div><dt><T>Carrier</T></dt><dd>{chosenQuote.carrier ?? '—'}</dd></div>
              <div><dt><T>Rate</T></dt><dd>{fmt(chosenQuote.unit_amount, chosenQuote.currency)} {chosenQuote.unit_said ? tr('per {unit_said}', { unit_said: chosenQuote.unit_said }) : trd(UNIT[chosenQuote.unit]!)}</dd></div>
              <div><dt><T>Transit</T></dt><dd>{chosenQuote.transit_days ? tr('{transit_days} days', { transit_days: chosenQuote.transit_days }) : '—'}</dd></div>
              <div><dt><T>Sails</T></dt><dd>{chosenQuote.etd ?? '—'}</dd></div>
              <div><dt><T>Valid until</T></dt><dd>{chosenQuote.valid_until ?? '—'}</dd></div>
            </dl>
          </div>
        )}
        {!v.selected_id ? <p className="secondary" style={{ margin: 0 }}><T>Choose a partner quote first. The quotation to the customer is built on it.</T></p> : v.can_work && ['compare', 'quote', 'awaiting'].includes(v.stage) ? (
        <>
          {v.customer_quote && (
            <p className="secondary" style={{ marginBlockStart: 0 }}>
              <T>Quotation v</T>{v.customer_quote.version}: <b>{fmt(v.customer_quote.sell_amount, v.customer_quote.currency)}</b> <T>(cost</T> {fmt(v.customer_quote.cost_amount, v.customer_quote.currency)} + {v.customer_quote.margin_pct}<T>% margin)</T>{v.customer_quote.valid_until ? tr(', valid until {valid_until}', { valid_until: v.customer_quote.valid_until }) : ''}. <StatusPill tone={v.customer_quote.status === 'accepted' ? 'ok' : 'neutral'}>{v.customer_quote.status}</StatusPill>
            </p>
          )}
          {v.customer_quote && <p style={{ margin: '0 0 8px' }}><a className="button" data-testid="quote-pdf" href={`/api/proxy/jobs/${jobId}/quote.pdf`} target="_blank" rel="noreferrer"><T>Quotation PDF (English and Arabic)</T></a></p>}
          {v.customer_quote?.cost_basis && <p className="small" style={{ marginBlockStart: 0, color: v.customer_quote.cost_basis.startsWith('FREIGHT ONLY') ? 'var(--danger)' : undefined }}><b><T>Cost basis:</T></b> {v.customer_quote.cost_basis}</p>}
          {v.margin.confirmed && v.margin.pct != null && (
            <p className="small" style={{ marginBlockStart: 0 }}><b><T>Margin for this shipment:</T> {v.margin.pct}%</b> {v.margin.pct === v.margin.default_pct ? tr('(the company default, confirmed by you)') : tr('(custom; the company default is {default_pct}%)', { default_pct: v.margin.default_pct })}<T>. Accounts can see it.</T>{v.margin.note ? tr(' Note for Accounts: {note}', { note: v.margin.note }) : ''}</p>
          )}
          {(!v.customer_quote || v.customer_quote.status === 'draft' || v.stage === 'compare') && (() => {
            const m = Number(margin);
            const valid = margin.trim() !== '' && Number.isFinite(m) && m >= 0 && m < 100;
            const sel = v.quotes.find((q) => q.id === v.selected_id);
            const partial = (sel?.incomplete ?? []).length > 0;
            const price = valid && sel?.converted != null ? sel.converted * (1 + m / 100) : null;
            const unchanged = v.margin.confirmed && valid && m === v.margin.pct && marginNote.trim() === (v.margin.note ?? '');
            return (
              <div className="form-stack" style={{ maxInlineSize: 'none', marginBlockStart: 8 }}>
                <p className="small" style={{ margin: 0 }}><b><T>Your margin for this shipment.</T></b> <T>The company default is</T> {v.margin.default_pct}<T>%; it is only where this starts. You decide the margin for this shipment, and Accounts is told what you chose.</T></p>
                {v.margin.pct != null && !v.margin.confirmed && <p className="notice" role="note" style={{ margin: 0 }}><T>You chose a different partner quote since you confirmed</T> {v.margin.pct}<T>%. That was for the other quote: confirm the margin again for this one.</T></p>}
                <div className="actions" style={{ alignItems: 'end' }}>
                  <label className="field" style={{ inlineSize: 140 }}><span><T>Margin %</T></span><input className="input" type="number" min={0} max={99} step="0.5" value={margin} onChange={(e) => setMargin(e.target.value)} aria-invalid={!valid} /></label>
                  <div className="small" aria-live="polite">
                    {!valid ? <span style={{ color: 'var(--danger)' }}><T>Enter a margin from 0 to under 100.</T></span> : price != null && sel?.converted != null
                      ? <><T>Cost</T> {fmt(sel.converted, sel.quote_currency)}{partial ? tr(' (freight only so far)') : ''} + {m}<T>% = customer price</T> <b>{fmt(price, sel.quote_currency)}</b></>
                      : <><T>The customer price is worked out when the quotation is drafted.</T></>}
                    {valid && m !== v.margin.default_pct && <div className="muted"><T>Custom:</T> {m > v.margin.default_pct ? tr('above') : tr('below')} <T>the company default of</T> {v.margin.default_pct}%.</div>}
                  </div>
                </div>
                {v.margin_suggestion && (
                  <p className="small" data-testid="margin-suggestion" style={{ margin: 0 }}>{v.margin_suggestion.why}. <button type="button" className="button" onClick={() => setMargin(String(v.margin_suggestion!.pct))}><T>Use</T> {v.margin_suggestion.pct}%</button> <span className="muted"><T>A suggestion only: you confirm the margin.</T></span></p>
                )}
                <label className="field"><span><T>Note for Accounts (optional)</T></span><input className="input" maxLength={500} value={marginNote} onChange={(e) => setMarginNote(e.target.value)} placeholder={tr('Why this margin, if it is not the usual one')} /></label>
                <label className="check"><input type="checkbox" checked={clearance} onChange={(e) => setClearance(e.target.checked)} data-testid="clearance-included" /> <T>Clearance is included: show duties and taxes (at cost, without margin)</T></label>
                <div className="actions">
                  <button className="button primary" disabled={!!busy || !valid} onClick={() => call('cq', `/jobs/${jobId}/customer-quote`, { margin_pct: m, ...(marginNote.trim() ? { note: marginNote.trim() } : {}), ...(clearance ? { clearance_included: true } : {}) })}>
                    {unchanged && v.customer_quote ? tr('Redraft the quotation') : valid ? tr('Confirm {m}% and {v1} the quotation', { m, v1: v.customer_quote ? 'redraft' : 'draft' }) : tr('Draft the quotation')}
                  </button>
                </div>
              </div>
            );
          })()}
          {v.stage === 'awaiting' && v.customer_quote?.status === 'sent' && (
            <div className="actions" style={{ marginBlockStart: 12 }}>
              <button className="button" disabled={!!busy} onClick={() => call('acc', `/jobs/${jobId}/customer-accepted`)}><T>The customer accepted (by phone or other)</T></button>
              <input className="input" name="lost-reason" aria-label={tr('Why they declined (optional)')} placeholder={tr('Why they declined (optional, kept for the win rate)')} maxLength={300} value={lostReason} onChange={(e) => setLostReason(e.target.value)} style={{ maxInlineSize: 320 }} />
              <button className="button" data-testid="declined" disabled={!!busy} onClick={() => call('dec', `/jobs/${jobId}/customer-declined`, lostReason.trim() ? { reason: lostReason.trim() } : {})}><T>The customer declined</T></button>
            </div>
          )}
        </>
        ) : null}
        <MessageList messages={v.messages.filter((m) => m.kind === 'customer_quote')} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} answer={v.customer_quote?.status === 'accepted' ? 'accepted' : v.customer_quote?.status === 'rejected' ? 'rejected' : null} />
      </StepSection>

      <StepSection id="step-booking" {...sec('booking')}>
        {!v.messages.some((m) => m.kind === 'booking_confirmation') ? <p className="secondary" style={{ margin: 0 }}><T>When the customer accepts, the booking confirmation for the chosen partner is drafted here.</T></p> : null}
          <MessageList messages={v.messages.filter((m) => m.kind !== 'rfq' && m.kind !== 'customer_quote' && m.kind !== 'enquiry_clarification' && m.kind !== 'status_update' && m.kind !== 'quote_followup')} canWork={v.can_work} open={open} setOpen={setOpen} call={call} busy={busy} canSend={canSend} />
      </StepSection>
    </div>
  );
}

export function MessageList({ messages, canWork, open, setOpen, call, busy, canSend, answer = null }: {
  /** For the quotation: what the customer's answer was, when it was read as accept or decline. A bare reply says nothing about which. */
  answer?: 'accepted' | 'rejected' | null; messages: SalesMessage[]; canWork: boolean; open: string | null; setOpen: (id: string | null) => void;
  call: (key: string, path: string, body?: unknown, method?: string) => Promise<unknown>; busy: string | null; canSend: boolean;
}) {
  const tr = useTr();
  // The editor holds edits that are not saved yet. Send sends what is SAVED, so it waits until they are saved or closed.
  const [dirty, setDirty] = useState<string | null>(null);
  return (
    <ul className="people-list" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 12 }}>
      {messages.map((m) => (
        <li key={m.id} style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 12 }}>
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <span><b>{KIND[m.kind]}{m.partner_name ? `: ${m.partner_name}` : ''}{m.channel === 'whatsapp' ? tr(' (WhatsApp)') : ''}</b><div className="small muted" dir="auto">{m.channel === 'whatsapp' ? tr('WhatsApp to {v0}', { v0: m.to_whatsapp ?? 'no number' }) : tr('To {v0}', { v0: m.to_addrs.join(', ') || 'nobody yet' })}</div></span>
            <span className="actions">
              {m.status === 'sent' && <StatusPill tone={m.replied_at ? (m.kind === 'customer_quote' ? (answer === 'accepted' ? 'ok' : answer === 'rejected' ? 'need' : 'need') : 'ok') : 'wait'}>{m.replied_at ? (m.kind === 'customer_quote' ? (answer === 'accepted' ? tr('Customer accepted') : answer === 'rejected' ? tr('Customer declined') : tr('Customer replied: read it, not yet accepted')) : tr('Replied')) : tr('Sent{v0}', { v0: m.sent_at ? ` ${fmtInZone(m.sent_at)}` : '' })}</StatusPill>}
              {m.status === 'failed' && <StatusPill tone="need"><T>Not sent: try again</T></StatusPill>}
              {m.status === 'sending' && <StatusPill tone="wait"><T>Sending…</T></StatusPill>}
              {(m.status === 'draft' || m.status === 'failed') && canWork && (
                <>
                  <button className="button" onClick={() => { if (open === m.id) setDirty(null); setOpen(open === m.id ? null : m.id); }}>{open === m.id ? tr('Close') : m.channel === 'whatsapp' ? tr('Read') : tr('Read and edit')}</button>
                  <button className="button primary" disabled={!!busy || !canSend || dirty === m.id || !!m.spec?.blocked_fields?.length} title={m.spec?.blocked_fields?.length ? tr('A field its template needs is empty. Edit the text to fill it in first.') : dirty === m.id ? tr('You have changes that are not saved. Save them first, or close without saving.') : undefined} onClick={() => call(`send-${m.id}`, m.channel === 'whatsapp' ? `/job-messages/${m.id}/send-whatsapp` : `/job-messages/${m.id}/send`, { content_hash: m.content_hash })}>{busy === `send-${m.id}` ? tr('Sending…') : tr('Send')}</button>
                </>
              )}
            </span>
          </div>
          {dirty === m.id && open === m.id && <p className="small muted" style={{ margin: '8px 0 0' }}><T>You have changes that are not saved. Save them to send the edited version.</T></p>}
          {m.status === 'draft' && (m.spec?.template ?? []).flatMap((u) => u.warnings ?? []).map((w) => <p key={w} className="notice" role="note" data-testid="template-warning" dir="auto">{w}</p>)}
          {m.status === 'draft' && !!m.spec?.blocked_fields?.length && <p className="form-error" role="alert" data-testid="blocked-fields">{tr('This email cannot be sent yet: a field its template needs is empty ({v0}). Edit the text to fill it in, then send.', { v0: m.spec.blocked_fields.map((f) => `{{${f}}}`).join(', ') })}</p>}
          {open === m.id && m.channel === 'whatsapp' && (<div style={{ marginBlockStart: 8 }}><pre className="small" dir="auto" data-testid="wa-body" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{m.body}</pre><p className="small muted"><T>Goes as written if the customer wrote to us in the last 24 hours; otherwise only as our approved message template. Nothing is sent until you press Send, and sending to customers by WhatsApp stays off until Meta business verification is done.</T></p></div>)}
          {open === m.id && m.channel !== 'whatsapp' && (m.status === 'draft' || m.status === 'failed') && <DraftEditor key={`${m.id}:${m.language ?? ''}:${m.content_hash}`} m={m} onDone={() => { setDirty(null); setOpen(null); }} onDirty={(d) => setDirty(d ? m.id : null)} call={call} busy={busy} />}
          {open !== m.id && m.status === 'draft' && <pre className="small" dir="auto" style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0', color: 'var(--ink-secondary)', fontFamily: 'inherit', maxBlockSize: 120, overflow: 'hidden' }}>{m.channel === 'whatsapp' ? m.body : m.subject}</pre>}
        </li>
      ))}
    </ul>
  );
}

export function DraftEditor({ m, onDone, onDirty, call, busy }: { m: SalesMessage; onDone: () => void; onDirty?: (dirty: boolean) => void; call: (key: string, path: string, body?: unknown, method?: string) => Promise<unknown>; busy: string | null }) {
  const tr = useTr();
  const [to, setTo] = useState(m.to_addrs.join(', '));
  const [subject, setSubject] = useState(m.subject);
  const [body, setBody] = useState(m.body);
  const changed = to !== m.to_addrs.join(', ') || subject !== m.subject || body !== m.body;
  useEffect(() => { onDirty?.(changed); return () => onDirty?.(false); }, [changed]);
  return (
    <div className="form-stack" style={{ marginBlockStart: 12, maxInlineSize: 'none' }}>
      {m.spec?.kind && m.job_id && (
        <label className="field"><span><T>Language of this draft</T></span>
          <select className="input" name={`draft-language-${m.id}`} value={m.language ?? 'en'} disabled={!!busy || changed} onChange={async (e) => { await call(`lang-${m.id}`, `/jobs/${m.job_id}/messages/${m.id}/language`, { language: e.target.value }); }}>
            <option value="en">{tr('English')}</option><option value="ar">{tr('Arabic')}</option><option value="both">{tr('English and Arabic')}</option>
          </select>
          <span className="hint-text"><T>Choosing a language writes the draft again: any edits you made to the text are replaced.</T></span></label>
      )}
      {m.job_id && (['document_request', 'doc_followup', 'handover_intro', 'chase'].includes(m.kind) || (m.kind === 'status_update' && m.channel !== 'whatsapp')) && (
        <label className="field"><span><T>Template</T></span>
          <select className="input" name={`draft-template-${m.id}`} value={m.spec?.template?.[0]?.source === 'code' || !m.spec?.template?.length ? 'default' : (m.spec!.template![0]!.source as string)} disabled={!!busy || changed}
            onChange={async (e) => { await call(`tpl-${m.id}`, `/job-messages/${m.id}/template`, { layer: e.target.value }); }}>
            <option value="user">{tr('Yours')}</option><option value="company">{tr('Company')}</option><option value="default">{tr('Default')}</option>
          </select>
          <span className="hint-text"><T>Choosing a template writes the draft again: any edits you made to the text are replaced.</T></span></label>
      )}
      <label className="field"><span><T>To</T></span><input className="input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <label className="field"><span><T>Subject</T></span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="field"><span><T>Message</T></span><textarea className="input" rows={14} value={body} onChange={(e) => setBody(e.target.value)} style={{ fontFamily: 'inherit' }} /></label>
      <div className="actions">
        <button className="button primary" disabled={!!busy} onClick={async () => {
          const ok = await call(`edit-${m.id}`, `/job-messages/${m.id}`, { to: to.split(/[,;\s]+/).filter(Boolean), subject, body }, 'PATCH');
          if (ok) onDone();
        }}><T>Save changes</T></button>
        <button className="button danger" disabled={!!busy} onClick={async () => { if (await call(`del-${m.id}`, `/job-messages/${m.id}/discard`)) onDone(); }}><T>Discard this draft</T></button>
      </div>
    </div>
  );
}
