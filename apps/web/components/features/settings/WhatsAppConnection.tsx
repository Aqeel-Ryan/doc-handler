'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { uiText } from '@/lib/tr';
import { Card, Icon } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';

/** What GET /settings/whatsapp answers (round 4.5): each line's state, never a secret (only whether each one is set). */
export interface WaTemplateView { name: string; category: string | null; status: string; quality: string | null; held: boolean; heldReason: string | null; sendable: boolean }
export interface WaLineView {
  purpose: 'customer' | 'staff'; status: string; enabled: boolean; templatesAllowed: boolean; phoneNumberId: string; wabaId: string | null; lastFour: string | null; verifiedName: string | null;
  numberQuality: string | null; messagingLimit: string | null; tokenSet: boolean; appSecretSet: boolean; verifyTokenSet: boolean; webhookUrl: string | null; webhookMissing: 'no_public_address' | null;
  lastWebhookAt: string | null; lastAccountUpdateAt: string | null; syncedAt: string | null; health: 'off' | 'no_webhook_yet' | 'quiet' | 'ok'; templates: WaTemplateView[];
}
/** Round 5.0: whether a line may be switched on at all yet (the owner: "Neither line can be switched on until the sign-off fix has passed"), and why not. */
export interface WaGate { open: boolean; code: 'signoff_rule_missing' | 'signoff_not_passed' | null; message: string | null }
export interface WaSettings { lines: { customer: WaLineView | null; staff: WaLineView | null }; retentionDays: number; quietMinutes: number; gate?: WaGate }
const GATE_WORDS: Record<'signoff_rule_missing' | 'signoff_not_passed', string> = {
  signoff_rule_missing: uiText('A WhatsApp line cannot be switched on yet: the name shield does not hide a name in a sign-off ("Regards, ...") yet.'),
  signoff_not_passed: uiText('A WhatsApp line cannot be switched on yet: the check that names in sign-offs are hidden from the model has not passed yet.'),
};

const STATUS_WORDS: Record<string, string> = {
  pending: uiText('Waiting for the first sync with Meta'), connected: uiText('Connected'), restricted: uiText('Restricted by Meta'), disconnected: uiText('Disconnected'),
};
const HEALTH_WORDS: Record<WaLineView['health'], string> = {
  off: uiText('The line is switched off: nothing is received or sent.'), no_webhook_yet: uiText('No webhook from Meta yet.'), quiet: uiText('No webhook from Meta for more than a day: check the connection in Meta.'), ok: uiText('Meta is delivering webhooks.'),
};
const CATEGORY_WORDS: Record<string, string> = { utility: uiText('Utility'), marketing: uiText('Marketing'), authentication: uiText('Authentication') };
const TEMPLATE_STATUS_WORDS: Record<string, string> = {
  approved: uiText('Approved'), pending: uiText('Pending'), rejected: uiText('Rejected'), paused: uiText('Paused'), disabled: uiText('Disabled'), missing: uiText('Not at Meta yet'),
};
const QUALITY_WORDS: Record<string, string> = { green: uiText('High (green)'), yellow: uiText('Medium (yellow)'), red: uiText('Low (red)'), unknown: uiText('Not rated yet') };
const HELD_WORDS: Record<string, string> = {
  reclassified: uiText('Held: Meta re-classified it away from Utility'), paused: uiText('Held: Meta paused or disabled it'), red: uiText('Held: Meta rated it low (red)'),
};
const LINE_TITLE: Record<'customer' | 'staff', string> = { customer: uiText('Customer line'), staff: uiText('Staff line') };
const LINE_LEAD: Record<'customer' | 'staff', string> = {
  customer: uiText('Customers’ WhatsApp messages come into the inbox. Every message to a customer is sent by a person.'),
  staff: uiText('Coordinators and managers link their own number to get the updates they switch on and to use Aqeel. It never writes to a customer.'),
};
const when = (iso: string | null): string => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '—');

type Msg = { ok: boolean; text: string } | null;
function Result({ r }: { r: Msg }) {
  if (!r) return null;
  return <span className={`status-line ${r.ok ? 'ok' : 'bad'}`} role={r.ok ? 'status' : 'alert'}><Icon name={r.ok ? 'check' : 'alert'} size={18} />{r.text}</span>;
}

/**
 * THE ADMIN'S WHATSAPP CONNECTION SCREEN (round 4.5; decision 67: two lines, direct connection only; the Admin holds "mail and WhatsApp integration"). Per line: the ids and the secrets go in (the token, the
 * app secret and the verify token are never shown back, only "set"), the webhook address to give Meta, the line's on/off switch (off until the Admin turns it on, after a sync), "Sync with Meta" (the
 * templates with their status, category and quality, and the number), and the holds (K1: a template Meta re-classified, paused or rated red, and an account restriction, wait for the Admin here).
 */
export function WhatsAppConnection({ s }: { s: WaSettings }) {
  return (
    <div className="stack" data-testid="wa-connection">
      {s.gate && !s.gate.open && s.gate.code && <p className="notice" role="status" style={{ margin: 0 }} data-testid="wa-gate-closed"><TD>{GATE_WORDS[s.gate.code]}</TD></p>}
      <LineCard purpose="customer" line={s.lines.customer} gateOpen={s.gate?.open !== false} />
      <LineCard purpose="staff" line={s.lines.staff} gateOpen={s.gate?.open !== false} />
      <Retention days={s.retentionDays} />
    </div>
  );
}

function LineCard({ purpose, line, gateOpen }: { purpose: 'customer' | 'staff'; line: WaLineView | null; gateOpen: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [f, setF] = useState({ phoneNumberId: line?.phoneNumberId ?? '', wabaId: line?.wabaId ?? '', accessToken: '', appSecret: '', verifyToken: '' });
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function call(what: string, path: string, method: 'PUT' | 'POST' | 'PATCH', body: Record<string, unknown>, done: string) {
    setBusy(what); setMsg(null);
    const r = await apiFetch(path, json(method, body)).catch(() => null);
    setBusy(null);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: done });
    router.refresh();
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { line: purpose };
    for (const k of ['phoneNumberId', 'wabaId'] as const) if (f[k].trim() && f[k].trim() !== (line?.[k] ?? '')) body[k] = f[k].trim();
    for (const k of ['accessToken', 'appSecret', 'verifyToken'] as const) if (f[k].trim()) body[k] = f[k].trim();
    if (Object.keys(body).length === 1) return setMsg({ ok: false, text: tr('Nothing to save: type what changed.') });
    await call('save', '/settings/whatsapp/line', 'PUT', body, tr('Saved'));
    setF((x) => ({ ...x, accessToken: '', appSecret: '', verifyToken: '' }));   // a secret leaves the page once it is sent
  }
  const secret = (k: 'accessToken' | 'appSecret' | 'verifyToken', isSet: boolean | undefined, label: string) => (
    <label className="field"><span>{label}</span>
      <input className="input" name={k} type="password" autoComplete="off" dir="ltr" value={f[k]} onChange={(e) => set(k, e.target.value)}
        placeholder={isSet ? tr('Set. Type a new one to replace it.') : tr('Not set')} data-testid={`wa-${k}`} data-set={isSet ? 'true' : 'false'} />
    </label>
  );
  const ready = !!line && line.tokenSet && line.appSecretSet && line.verifyTokenSet;

  return (
    <Card as="section" className="section-card" aria-labelledby={`wa-${purpose}-h`} data-testid={`wa-line-${purpose}`}>
      <h2 id={`wa-${purpose}-h`}><TD>{LINE_TITLE[purpose]}</TD></h2>
      <p className="lead"><TD>{LINE_LEAD[purpose]}</TD></p>
      <p className="small" style={{ margin: 0 }} data-testid="wa-line-status" data-status={line?.status ?? 'none'}>
        <b>{line ? <TD>{STATUS_WORDS[line.status] ?? line.status}</TD> : <T>Not connected</T>}</b>
        {line && <> · <TD>{HEALTH_WORDS[line.health]}</TD></>}
      </p>

      <form className="stack" noValidate onSubmit={save} data-testid="wa-line-form">
        <div className="row-2">
          <label className="field"><span><T>Phone number ID</T></span><input className="input" name="phoneNumberId" inputMode="numeric" dir="ltr" value={f.phoneNumberId} onChange={(e) => set('phoneNumberId', e.target.value)} /></label>
          <label className="field"><span><T>WhatsApp Business Account ID</T></span><input className="input" name="wabaId" inputMode="numeric" dir="ltr" value={f.wabaId} onChange={(e) => set('wabaId', e.target.value)} /></label>
        </div>
        <div className="row-2">
          {secret('accessToken', line?.tokenSet, tr('Access token'))}
          {secret('appSecret', line?.appSecretSet, tr('App secret'))}
        </div>
        {secret('verifyToken', line?.verifyTokenSet, tr('Webhook verify token'))}
        <span className="hint-text"><T>The token and the secrets are kept sealed and are never shown again. To change one, type the new one.</T></span>
        <div className="save-row"><button className="button primary" type="submit" disabled={busy !== null}>{busy === 'save' ? tr('Saving…') : line ? tr('Save') : tr('Connect the line')}</button></div>
      </form>

      {line?.webhookUrl && (
        <label className="field"><span><T>Webhook address for Meta</T></span>
          <input className="input" readOnly dir="ltr" value={line.webhookUrl} data-testid="wa-webhook-url" onFocus={(e) => e.currentTarget.select()} />
          <span className="hint-text"><T>Give Meta this address and the verify token in the app’s WhatsApp webhook settings.</T></span>
        </label>
      )}

      {line?.webhookMissing === 'no_public_address' && <p className="notice" role="status" style={{ margin: 0 }} data-testid="wa-webhook-missing"><T>No webhook address can be shown: the server’s public address (WA_WEBHOOK_BASE) is not set. Ask the developer to set it.</T></p>}
      {line && (
        <>
          <label className="switch-row">
            <span className="switch"><input type="checkbox" role="switch" name={`wa-${purpose}-enabled`} checked={line.enabled} disabled={busy !== null || (!line.enabled && (!ready || line.status === 'pending' || !gateOpen))}
              onChange={(e) => void call('enabled', '/settings/whatsapp', 'PATCH', { line: purpose, enabled: e.target.checked }, e.target.checked ? tr('The line is on.') : tr('The line is off.'))} data-testid="wa-line-enabled" /><i /></span>
            <span className="switch-text"><b>{tr('Line on')}</b><span>{line.status === 'pending' ? tr('Sync with Meta first: the line goes on once Meta has answered for its number.') : tr('Off by default. While it is off, nothing is received or sent on this line.')}</span></span>
          </label>
          <div className="save-row">
            <button className="button" type="button" disabled={busy !== null || !line.tokenSet || !line.wabaId} onClick={() => void call('sync', '/settings/whatsapp/sync', 'POST', { line: purpose }, tr('Synced with Meta.'))} data-testid="wa-sync">
              <Icon name="undo" />{busy === 'sync' ? tr('Asking Meta…') : tr('Sync with Meta')}
            </button>
            {!line.templatesAllowed && (
              <button className="button" type="button" disabled={busy !== null} onClick={() => void call('allow', '/settings/whatsapp', 'PATCH', { line: purpose, allowTemplates: true }, tr('Templates are allowed again.'))} data-testid="wa-allow-templates">
                <T>Allow templates again</T>
              </button>
            )}
          </div>
          {!line.templatesAllowed && <p className="notice" role="status" style={{ margin: 0 }} data-testid="wa-templates-off"><T>Meta restricted this account, so no template is sent on this line until you have looked at it in Meta and allowed templates again here.</T></p>}
          <dl className="facts" data-testid="wa-number">
            <div><dt><T>Display name</T></dt><dd>{line.verifiedName ?? '—'}</dd></div>
            <div><dt><T>Number</T></dt><dd dir="ltr">{line.lastFour ? `+••• ${line.lastFour}` : '—'}</dd></div>
            <div><dt><T>Quality</T></dt><dd>{line.numberQuality ? <TD>{QUALITY_WORDS[line.numberQuality] ?? line.numberQuality}</TD> : '—'}</dd></div>
            <div><dt><T>Messaging limit</T></dt><dd dir="ltr">{line.messagingLimit ?? '—'}</dd></div>
            <div><dt><T>Last webhook</T></dt><dd dir="ltr">{when(line.lastWebhookAt)}</dd></div>
            <div><dt><T>Last sync</T></dt><dd dir="ltr">{when(line.syncedAt)}</dd></div>
          </dl>
          <div className="table-wrap">
            <table className="stack-table" data-testid="wa-templates">
              <caption className="visually-hidden"><T>Templates</T></caption>
              <thead><tr><th><T>Template</T></th><th><T>Category</T></th><th><T>Status</T></th><th><T>Quality</T></th><th><T>Sent?</T></th></tr></thead>
              <tbody>
                {line.templates.map((t) => (
                  <tr key={t.name} data-testid="wa-template" data-name={t.name} data-sendable={t.sendable ? 'true' : 'false'}>
                    <td dir="ltr"><code>{t.name}</code></td>
                    <td>{t.category ? <TD>{CATEGORY_WORDS[t.category] ?? t.category}</TD> : '—'}</td>
                    <td><TD>{TEMPLATE_STATUS_WORDS[t.status] ?? t.status}</TD></td>
                    <td>{t.quality ? <TD>{QUALITY_WORDS[t.quality] ?? t.quality}</TD> : '—'}</td>
                    <td>
                      {t.held ? (
                        <span className="stack" style={{ gap: 4 }}>
                          <span className="small" data-testid="wa-held"><TD>{HELD_WORDS[t.heldReason ?? ''] ?? HELD_WORDS.paused!}</TD></span>
                          <button className="button" type="button" disabled={busy !== null} onClick={() => void call('release', '/settings/whatsapp', 'PATCH', { line: purpose, release: [t.name] }, tr('Released. It is sent again only while Meta has it approved, as Utility and not rated red.'))} data-testid="wa-release"><T>Release</T></button>
                        </span>
                      ) : t.sendable ? <T>Yes</T> : <T>No</T>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Result r={msg} />
    </Card>
  );
}

function Retention({ days }: { days: number }) {
  const tr = useTr();
  const router = useRouter();
  const [n, setN] = useState(days);
  const [msg, setMsg] = useState<Msg>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!Number.isInteger(n) || n < 7 || n > 90) return setMsg({ ok: false, text: tr('Give a whole number of days from 7 to 90.') });
    const r = await apiFetch('/settings/whatsapp', json('PATCH', { retentionDays: n })).catch(() => null);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: tr('Saved') });
    router.refresh();
  }
  return (
    <form className="stack" noValidate onSubmit={save}>
      <Card as="section" className="section-card" aria-labelledby="wa-keep-h" data-testid="wa-retention">
        <h2 id="wa-keep-h"><T>How long WhatsApp messages are kept</T></h2>
        <p className="lead"><T>Customers’ WhatsApp messages and files are kept sealed for this many days, then deleted (7 to 90; 30 by default).</T></p>
        <label className="field"><span><T>Days</T></span><input className="input" type="number" min={7} max={90} step={1} name="retentionDays" dir="ltr" value={n} onChange={(e) => setN(Number(e.target.value))} /></label>
        <div className="save-row"><button className="button primary" type="submit"><T>Save</T></button><Result r={msg} /></div>
      </Card>
    </form>
  );
}
