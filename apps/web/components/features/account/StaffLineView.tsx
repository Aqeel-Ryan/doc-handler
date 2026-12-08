'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Card, Icon, Latin } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { uiText } from '@/lib/tr';

/** The person's own staff line (round 4.4, decision 67), as GET /me/whatsapp gives it. */
export interface StaffLineState {
  line: { ready: boolean; lastFour: string | null } | null;
  linked: { number: string; linkedAt: string; stopped: boolean } | null;
  /** Round 5.0 (decision 51): the updates are switched here ONLY while Aqeel is off for the company; while it is on they are changed by asking Aqeel and no switch is shown (alerts is then empty). */
  changeHere: boolean;
  alerts: Array<{ kind: string; on: boolean }>;
}

/** The words for each update a person can switch on (the alert kinds of docs/records/ALERTS-QUIET.md that reach them). */
const KIND_LABEL: Record<string, string> = {
  rfq_new: uiText('An RFQ is given to you'), rfq_unclaimed: uiText('An RFQ waits unclaimed'), mail_on_rfq: uiText('A new mail on your RFQ'), partner_replied: uiText('A partner replied'),
  customer_answered: uiText('The customer answered'), review_open: uiText('A reading needs your check'), draft_ready: uiText('A draft is ready for you'), chase_exhausted: uiText('A partner did not reply after the last reminder'),
  mail_unhandled: uiText('A mail could not be read'), approval_decided: uiText('Your manager decided a request'), approval_withdrawn: uiText('An approval request no longer stands'),
  colleague_answered: uiText('A colleague answered your question'), lcl_digest_ready: uiText('Your weekly LCL list is ready'), approval_needed: uiText('A request needs your approval'), approval_reminder: uiText('A request still waits for your approval'),
};

type Msg = { ok: boolean; text: string } | null;

/**
 * Link my WhatsApp (decision 67): a one-time code, sent from the person's phone to the company's staff number. The updates they want there are asked once on WhatsApp right after the link (round 5.0,
 * decision 51), kind by kind (off until answered); they are switched here only while Aqeel is off, otherwise changed by asking Aqeel. And Unlink.
 * Shown only to a person who may have a staff line (the API answers 404 to anyone else: a plain Owner and the Admin never see it).
 */
export function StaffLineView({ s }: { s: StaffLineState }) {
  const tr = useTr();
  const router = useRouter();
  const [state, setState] = useState(s);
  const [code, setCode] = useState<{ code: string; expiresAt: string; lineLastFour: string | null } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);

  async function makeCode() {
    setBusy(true); setMsg(null);
    const r = await apiFetch('/me/whatsapp/link-code', json('POST', {}));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setCode(await r.json());
  }
  async function unlink() {
    setBusy(true); setMsg(null);
    const r = await apiFetch('/me/whatsapp', json('DELETE', {}));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setState({ ...state, linked: null }); setCode(null);
    setMsg({ ok: true, text: tr('Your number is unlinked.') });
    router.refresh();
  }
  async function toggle(kind: string, on: boolean) {
    setMsg(null);
    const r = await apiFetch('/me/whatsapp/alerts', json('PUT', { kind, on }));
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    setState(await r.json());
  }

  return (
    <Card as="section" className="section-card" aria-labelledby="a-wa" data-testid="staff-line">
      <h2 id="a-wa"><T>WhatsApp</T></h2>
      {!state.line?.ready ? (
        <p className="muted" style={{ margin: 0 }} data-testid="staff-line-not-ready"><T>The company's staff WhatsApp number is not set up yet. Ask the Admin.</T></p>
      ) : state.linked ? (
        <div className="stack">
          <p style={{ margin: 0 }} data-testid="staff-line-linked"><Icon name="check" size={18} /> <T>Linked to your number</T> <Latin>{state.linked.number}</Latin></p>
          {state.linked.stopped && <p className="muted" style={{ margin: 0 }}><T>Updates are paused: send START from your phone to have them again.</T></p>}
          {state.changeHere ? (
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }} data-testid="staff-line-alerts">
              <legend className="lead"><T>Updates on WhatsApp (only when someone is waiting on you, in working hours)</T></legend>
              {state.alerts.map((a) => (
                <label key={a.kind} className="switch-row">
                  <span className="switch"><input type="checkbox" role="switch" name={`wa-${a.kind}`} checked={a.on} onChange={(e) => void toggle(a.kind, e.target.checked)} /><i /></span>
                  <span className="switch-text"><b><TD>{KIND_LABEL[a.kind] ?? a.kind}</TD></b></span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="muted" style={{ margin: 0 }} data-testid="staff-line-alerts-ask"><T>You chose your updates on WhatsApp when you linked your number. To change them, ask Aqeel.</T></p>
          )}
          <p style={{ margin: 0 }}><button type="button" className="button" disabled={busy} onClick={() => void unlink()} data-testid="staff-line-unlink"><T>Unlink my number</T></button></p>
        </div>
      ) : (
        <div className="stack">
          <p className="lead" style={{ margin: 0 }}><T>Link your own WhatsApp number to ask Aqeel about your work and to get the updates you choose. Only you can link your account.</T></p>
          {code ? (
            <div className="note-box" role="status" data-testid="staff-line-code">
              <Icon name="info" size={18} />
              <span>
                <T>From your phone, send this code to the company's staff WhatsApp number</T>{state.line.lastFour ? <> (<Latin>{`••${state.line.lastFour}`}</Latin>)</> : null}: <b><Latin>{code.code}</Latin></b>{' '}
                <T>It works once, for 10 minutes.</T>
              </span>
            </div>
          ) : null}
          <p style={{ margin: 0 }}><button type="button" className="button primary" disabled={busy} onClick={() => void makeCode()} data-testid="staff-line-link"><Icon name="plus" />{code ? <T>Make a new code</T> : <T>Link my WhatsApp</T>}</button></p>
        </div>
      )}
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </Card>
  );
}
