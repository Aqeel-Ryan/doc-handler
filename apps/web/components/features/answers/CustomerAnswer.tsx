'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Button, Card, Latin, StatusPill } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { FIELD_LABEL, INTENT_LINE, type AnswersData, type ProposalItem } from './answers';
import type { PendingAnswer, PendingChoice } from '@/lib/choices';
import { AskOnce } from '@/components/features/choices/AskOnce';

/**
 * The "Customer answer" card of an RFQ page: what the customer's mail was read as (never the mail itself: it is not stored), what needs a person, the changes the customer asks for
 * beside the current values with Apply and Dismiss, and the cancellation banner. Shown only when the customer has answered. `canEdit` is a hint; the API's answer also counts.
 */
export function CustomerAnswer({ rfqId, canEdit }: { rfqId: string; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [data, setData] = useState<AnswersData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ drafts: number } | null>(null);
  const base = `/rfqs/${encodeURIComponent(rfqId)}`;
  const load = useCallback(async () => {
    const r = await apiFetch(`${base}/answers`).catch(() => null);
    if (r?.ok) setData((await r.json()) as AnswersData);
  }, [base]);
  useEffect(() => { void load(); }, [load]);
  // ask-once choice 3 (decision 18): the first time a customer's plain yes comes in on an RFQ of this person, they say whether such a yes is recorded as won at once or shown to them first
  const [ask, setAsk] = useState<PendingChoice[] | null>(null);
  const plainYes = !!data?.answers.some((a) => a.plainYes);
  useEffect(() => {
    if (!canEdit || !plainYes) return;
    let live = true;
    void (async () => {
      const r = await apiFetch('/me/choices/pending?keys=plain_yes_from_customer').catch(() => null);
      if (live && r?.ok) { const p = (await r.json()) as PendingAnswer; if (p.choices.length) setAsk(p.choices); }
    })();
    return () => { live = false; };
  }, [canEdit, plainYes]);

  async function act(key: string, path: string, then?: (j: Record<string, unknown>) => void) {
    setBusy(key); setErr(null);
    const r = await apiFetch(`${base}${path}`, json('POST', {})).catch(() => null);
    setBusy(null);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    then?.((await r.json().catch(() => ({}))) as Record<string, unknown>);
    await load(); router.refresh();
  }

  if (!data || (!data.answers.length && !data.proposals.length)) return null;
  const cancel = data.proposals.find((p) => p.kind === 'cancel');
  const changes = data.proposals.filter((p) => p.kind === 'change');
  const show = (field: string, v: string | number | null) => (v === null || v === '' ? tr('not set') : field === 'transshipment' && v === 'direct_only' ? tr('Direct only') : field === 'transshipment' && v === 'acceptable' ? tr('Transshipment is acceptable') : String(v));
  return (
    <Card as="section" className="section-card" aria-labelledby="ans-h" data-testid="customer-answer">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <h2 id="ans-h"><T>Customer answer</T></h2>
        {data.answers.some((a) => a.needsPerson) && <StatusPill tone="need" icon="alert"><span data-testid="answer-needs-you"><T>Needs you</T></span></StatusPill>}
      </div>
      <p className="muted small" style={{ margin: 0 }}><T>Spot keeps what the mail was read as, not the mail. Open the mail in the mailbox to read it.</T></p>
      {ask && <AskOnce inline choices={ask} onDone={() => setAsk(null)} />}
      {cancel && (
        <div className="notice" role="status" data-testid="cancellation-banner">
          <p style={{ margin: 0 }}><T>The customer asked to cancel. The RFQ is paused until you decide.</T></p>
          {canEdit && (
            <div className="row-wrap" style={{ marginBlockStart: 8 }}>
              <Button variant="danger" icon="ban" disabled={!!busy} onClick={() => void act('cc', '/cancellation/confirm')} data-testid="cancellation-confirm"><T>Confirm cancellation</T></Button>
              <Button icon="check" disabled={!!busy} onClick={() => void act('cr', '/cancellation/resume')} data-testid="cancellation-resume"><T>Resume</T></Button>
            </div>
          )}
        </div>
      )}
      {changes.map((p) => <Proposal key={p.id} p={p} show={show} canEdit={canEdit} busy={busy} onApply={() => void act(p.id, `/amendments/${p.id}/apply`, (j) => setDone({ drafts: Number(j.newDrafts ?? 0) }))} onDismiss={() => void act(`d${p.id}`, `/amendments/${p.id}/dismiss`)} />)}
      {(done || data.revised) && (
        <p className="notice" role="status" data-testid="amendment-applied">
          {done ? <T vars={{ n: done.drafts }}>{'The change was applied. Partner prices were set aside and {n} new partner request drafts were written. Nothing was sent. A new comparison and a new quotation are needed.'}</T>
            : <T>The RFQ was changed after the customer asked. Partners must be asked again and a new comparison and quotation are needed.</T>}
        </p>
      )}
      {data.revision && (
        <p className="notice" role="status" data-testid="revision-open">
          <T vars={{ n: data.revision.standingVersion }}>{'Version {n} of the quotation stays valid for the customer until you send the new version. The old one stays on record, marked as replaced.'}</T>
        </p>
      )}
      <ul className="plain-list" data-testid="answer-list">
        {data.answers.map((a) => (
          <li key={a.id} data-testid="answer-row" data-intent={a.intent} data-needs={a.needsPerson ? 'yes' : 'no'}>
            <span dir="auto">{a.intent === 'accept' && a.needsPerson ? <T>The customer said yes, but Spot did not accept it by itself</T> : <TD>{INTENT_LINE[a.intent] ?? INTENT_LINE.other!}</TD>}</span>{' '}
            {a.needsPerson ? <span className="chip"><T>Needs you</T></span> : <span className="chip"><T>Looked at</T></span>}
            {a.answersVersion != null && <span className="notice" role="status" data-testid="answer-old-version" style={{ display: 'block' }}><T vars={{ old: a.answersVersion, latest: a.latestVersion ?? '' }}>{'This answers version {old}; version {latest} was sent after. Spot did not accept it by itself: decide yourself.'}</T></span>}
            {a.needsPerson && canEdit && <>{' '}<Button variant="link" disabled={!!busy} onClick={() => void act(a.id, `/answers/${a.id}/handled`)} data-testid="answer-handled"><T>I have looked at it</T></Button></>}
          </li>
        ))}
      </ul>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="answer-error">{err}</p>}
    </Card>
  );
}

function Proposal({ p, show, canEdit, busy, onApply, onDismiss }: { p: ProposalItem; show: (f: string, v: string | number | null) => string; canEdit: boolean; busy: string | null; onApply: () => void; onDismiss: () => void }) {
  return (
    <div className="stack" data-testid="amendment" style={{ borderBlockStart: '1px solid var(--line, #ddd)', paddingBlockStart: 12 }}>
      <p style={{ margin: 0 }}><b><T>The customer asks for</T>:</b></p>
      <ul className="plain-list">
        {Object.entries(p.changes).map(([f, c]) => (
          <li key={f} data-testid="amendment-field" data-field={f}>
            <b>{FIELD_LABEL[f] ? <TD>{FIELD_LABEL[f]!}</TD> : f}</b>{': '}<span dir="auto">{show(f, c.from)}</span> <span aria-hidden>→</span> <span dir="auto"><Latin>{show(f, c.to)}</Latin></span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="row-wrap">
          <Button icon="check" disabled={!!busy} onClick={onApply} data-testid="amendment-apply"><T>Apply</T></Button>
          <Button variant="link" disabled={!!busy} onClick={onDismiss} data-testid="amendment-dismiss"><T>Dismiss</T></Button>
        </div>
      )}
    </div>
  );
}
