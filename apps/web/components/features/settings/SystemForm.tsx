'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Settings } from '@/lib/types';
import { Icon, Card } from '@/components/ui';
import { T, useTr } from '@/components/T';

type Saved = { ok: boolean; text: string } | null;
export type SystemSection = 'domains' | 'integrations' | 'security' | 'caps';

function Result({ r }: { r: Saved }) {
  if (!r) return null;
  return <span className={`status-line ${r.ok ? 'ok' : 'bad'}`} role={r.ok ? 'status' : 'alert'}><Icon name={r.ok ? 'check' : 'alert'} size={18} />{r.text}</span>;
}

/**
 * The Admin's system settings, one page for each part: company domains, integrations (the common mailbox address, the mail gateway), security (two-step sign-in), and the caps (image reads, sends per hour,
 * the sanctions-list age). Aqeel's switch and caps are their own card on the Caps page (AqeelSettings). Everything saves through PATCH /settings/system, which holds only the Admin's fields.
 */
export function SystemForm({ s, section }: { s: Settings; section: SystemSection }) {
  const tr = useTr();
  const router = useRouter();
  const [f, setF] = useState({
    commonMailboxAddress: s.commonMailboxAddress ?? '', mfaRequired: s.mfaRequired === true, mailViaGateway: s.mailViaGateway === true,
    imageReadsPerDay: s.imageReadsPerDay ?? 50, sendHourlyCap: s.sendHourlyCap ?? 30, sanctionsMaxAgeDays: s.sanctionsMaxAgeDays ?? 7,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [saved, setSaved] = useState<Saved>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent, body: Record<string, unknown>) {
    e.preventDefault();
    setBusy(true); setSaved(null);
    const r = await apiFetch('/settings/system', json('PATCH', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setSaved({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setSaved({ ok: true, text: tr('Saved') });
    router.refresh();
  }
  const saveRow = (
    <div className="save-row">
      <button className="button primary" type="submit" disabled={busy}>{busy ? tr('Saving…') : tr('Save')}</button>
      <Result r={saved} />
    </div>
  );

  const [domain, setDomain] = useState('');
  const [domainMsg, setDomainMsg] = useState<Saved>(null);
  async function addDomain(e: React.FormEvent) {
    e.preventDefault();
    const d = domain.trim().toLowerCase();
    if (!d) return setDomainMsg({ ok: false, text: tr('Type a company domain, for example yourcompany.com.') });
    setDomainMsg(null);
    const r = await apiFetch('/settings/domains', json('POST', { domain: d }));
    if (r.status === 422) return setDomainMsg({ ok: false, text: tr('That is a public webmail domain, not a company one. Add your own company domain.') });
    if (!r.ok) return setDomainMsg({ ok: false, text: await errorText(r) });
    setDomain(''); setDomainMsg({ ok: true, text: tr('Added') });
    router.refresh();
  }
  async function removeDomain(id: string) {
    const r = await apiFetch(`/settings/domains/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!r.ok) return setDomainMsg({ ok: false, text: await errorText(r) });
    router.refresh();
  }

  if (section === 'domains') return (
    <Card as="section" className="section-card" aria-labelledby="s-dom">
      <h2 id="s-dom"><T>Company domains</T></h2>
      <p className="lead"><T>Mail from these domains counts as mail from inside your company. A public webmail domain such as gmail.com is refused.</T></p>
      {(s.domains ?? []).length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No company domains yet.</T></p> : (
        <ul className="tag-list" data-testid="domains">
          {(s.domains ?? []).map((d) => (
            <li key={d.id}><span dir="ltr">{d.domain}</span>
              <button type="button" className="button" aria-label={tr('Remove {domain}', { domain: d.domain })} onClick={() => removeDomain(d.id)}><Icon name="x" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={addDomain} noValidate>
        <label className="field"><span><T>Add a domain</T></span><input className="input" name="domain" dir="ltr" value={domain} placeholder={tr('yourcompany.com')} onChange={(e) => setDomain(e.target.value)} /></label>
        <button className="button" type="submit"><Icon name="plus" /><T>Add domain</T></button>
      </form>
      <Result r={domainMsg} />
    </Card>
  );

  if (section === 'integrations') return (
    <form className="stack" noValidate onSubmit={(e) => save(e, { commonMailboxAddress: f.commonMailboxAddress.trim() === '' ? null : f.commonMailboxAddress.trim().toLowerCase(), mailViaGateway: f.mailViaGateway })}>
      <Card as="section" className="section-card" aria-labelledby="s-mail">
        <h2 id="s-mail"><T>Mail</T></h2>
        <label className="field"><span><T>Common mailbox address</T></span>
          <input className="input" name="commonMailboxAddress" type="email" dir="ltr" value={f.commonMailboxAddress} placeholder={tr('rfq@yourcompany.com')} onChange={(e) => set('commonMailboxAddress', e.target.value)} />
          <span className="hint-text"><T>The shared address customers write to. Connect its mailbox on the Mailboxes page. Spot only reads it and never sends from it.</T></span>
        </label>
        <label className="check-row">
          <input type="checkbox" name="mailViaGateway" checked={f.mailViaGateway} onChange={(e) => set('mailViaGateway', e.target.checked)} />
          <span><b><T>Our mail arrives through a mail gateway</T></b><br /><span className="small muted"><T>Tick this if a gateway sits in front of your mailboxes. Spot then cannot tell who really sent a mail, so mail from inside the company goes to a person.</T></span></span>
        </label>
        <p className="muted small" style={{ margin: 0 }}><T>WhatsApp comes later.</T></p>
        {saveRow}
      </Card>
    </form>
  );

  if (section === 'security') return (
    <form className="stack" noValidate onSubmit={(e) => save(e, { mfaRequired: f.mfaRequired })}>
      <Card as="section" className="section-card" aria-labelledby="s-sign">
        <h2 id="s-sign"><T>Sign-in</T></h2>
        <p className="lead"><T>Two-step sign-in is always required of the Admin and the Owner. This switch asks everyone else to set it up too.</T></p>
        <label className="switch-row">
          <span className="switch"><input type="checkbox" name="mfaRequired" role="switch" checked={f.mfaRequired} onChange={(e) => set('mfaRequired', e.target.checked)} /><i /></span>
          <span className="switch-text"><b>{tr('Ask everyone for two-step sign-in')}</b><span>{tr('Each person is asked on their Account page to set it up. Nobody is stopped from signing in.')}</span></span>
        </label>
        {saveRow}
      </Card>
    </form>
  );

  return (
    <form className="stack" noValidate onSubmit={(e) => {
      const n = [f.imageReadsPerDay, f.sendHourlyCap, f.sanctionsMaxAgeDays];
      if (n.some((x) => !Number.isInteger(x))) { e.preventDefault(); return setSaved({ ok: false, text: tr('Give whole numbers.') }); }
      return save(e, { imageReadsPerDay: f.imageReadsPerDay, sendHourlyCap: f.sendHourlyCap, sanctionsMaxAgeDays: f.sanctionsMaxAgeDays });
    }}>
      <Card as="section" className="section-card" aria-labelledby="s-caps">
        <h2 id="s-caps"><T>Limits</T></h2>
        <div className="row-2">
          <label className="field"><span><T>Image reads allowed per day; 0 switches reading images off</T></span><input className="input" type="number" min={0} max={1000} step={1} name="imageReadsPerDay" dir="ltr" value={f.imageReadsPerDay} onChange={(e) => set('imageReadsPerDay', Number(e.target.value))} /></label>
          <label className="field"><span><T>Most mails Spot sends in an hour (every one is sent by a person)</T></span><input className="input" type="number" min={1} max={500} step={1} name="sendHourlyCap" dir="ltr" value={f.sendHourlyCap} onChange={(e) => set('sendHourlyCap', Number(e.target.value))} /></label>
          <label className="field"><span><T>Sanctions lists are too old after (days)</T></span><input className="input" type="number" min={1} max={365} name="sanctionsMaxAgeDays" value={f.sanctionsMaxAgeDays} onChange={(e) => set('sanctionsMaxAgeDays', Number(e.target.value))} /></label>
        </div>
        {saveRow}
      </Card>
    </form>
  );
}
