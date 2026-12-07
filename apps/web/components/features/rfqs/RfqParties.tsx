'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { uiText } from '@/lib/tr';
import type { RfqParty } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';

export const PARTY_ROLES = ['consignee', 'shipper', 'notify'] as const;
export type PartyRoleKey = (typeof PARTY_ROLES)[number];
export const PARTY_LABELS: Record<PartyRoleKey, string> = { consignee: uiText('Consignee'), shipper: uiText('Shipper'), notify: uiText('Notify party') };
export type PartyDraft = Record<PartyRoleKey, { name: string; country: string }>;
export const emptyParties = (): PartyDraft => ({ consignee: { name: '', country: '' }, shipper: { name: '', country: '' }, notify: { name: '', country: '' } });
export const draftOf = (list: RfqParty[]): PartyDraft => {
  const d = emptyParties();
  for (const p of list) d[p.role] = { name: p.name, country: p.country ?? '' };
  return d;
};

/** The three optional parties as fields: a name and a two-letter country each. Used on the RFQ page and on the new RFQ form. */
export function PartyFields({ value, onChange }: { value: PartyDraft; onChange: (v: PartyDraft) => void }) {
  return (
    <div className="stack" data-testid="party-fields">
      {PARTY_ROLES.map((role) => (
        <div className="row-2" key={role}>
          <label className="field"><span><TD>{PARTY_LABELS[role]}</TD> <span className="muted small"><T>(optional)</T></span></span>
            <input className="input" name={`party_${role}`} dir="auto" maxLength={200} value={value[role].name} data-testid={`party-${role}`}
              onChange={(e) => onChange({ ...value, [role]: { ...value[role], name: e.target.value } })} /></label>
          <label className="field"><span><T>Country (two letters, optional)</T></span>
            <input className="input" name={`party_${role}_country`} dir="ltr" maxLength={2} value={value[role].country} data-testid={`party-${role}-country`}
              onChange={(e) => onChange({ ...value, [role]: { ...value[role], country: e.target.value.toUpperCase() } })} /></label>
        </div>
      ))}
    </div>
  );
}

/** The parties body for PUT /rfqs/:id/parties and POST /rfqs: an empty name is null (clears it). */
export const partiesBody = (d: PartyDraft): Record<PartyRoleKey, { name: string; country: string | null } | null> =>
  Object.fromEntries(PARTY_ROLES.map((r) => [r, d[r].name.trim() ? { name: d[r].name.trim(), country: d[r].country.trim() ? d[r].country.trim().toUpperCase() : null } : null])) as never;

/** "Parties named on the shipment": the consignee, shipper and notify party, all optional. Read from the mail when the mail stated them; a person can add, change or clear them (the RFQ is screened again). */
export function RfqParties({ rfqId, parties, canEdit }: { rfqId: string; parties: RfqParty[]; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PartyDraft>(() => draftOf(parties));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/parties`, json('PUT', partiesBody(draft))).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    const out = (await r.json()) as { screening: { open: number } | null };
    setMsg({ ok: true, text: out.screening && out.screening.open > 0 ? tr('Saved. A possible sanctions match is waiting for review below.') : tr('Saved') });
    setOpen(false);
    router.refresh();
  }

  if (!canEdit && parties.length === 0) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby="parties-h" data-testid="rfq-parties">
      <div className="section-header" style={{ margin: 0 }}>
        <h2 id="parties-h"><T>Parties named on the shipment</T></h2>
        {canEdit && <button type="button" className="button" aria-expanded={open} data-testid="parties-toggle" onClick={() => { setOpen(!open); setDraft(draftOf(parties)); setMsg(null); }}><Icon name="edit" />{open ? tr('Close') : tr('Edit')}</button>}
      </div>
      {!open && (parties.length === 0
        ? <p className="muted" style={{ margin: 0 }} data-testid="parties-none"><T>No consignee, shipper or notify party is named. They are optional.</T></p>
        : (
          <dl className="facts" data-testid="parties-list">
            {parties.map((p) => (
              <div key={p.role} data-role={p.role}>
                <dt><TD>{PARTY_LABELS[p.role]}</TD></dt>
                <dd><span dir="auto" data-testid={`party-name-${p.role}`}>{p.name}</span>{p.country && <> <Latin>{p.country}</Latin></>}{' '}
                  <span className="muted small">{p.source === 'mail' ? <T>read from the mail</T> : <T>entered by a person</T>}</span></dd>
              </div>
            ))}
          </dl>
        ))}
      {!open && msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'} data-testid="parties-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
      {open && (
        <form className="form-stack" onSubmit={save} noValidate data-testid="parties-form">
          <p className="muted small" style={{ margin: 0 }}><T>All three are optional. Each name is checked against your sanctions lists, and a country on your blocked list opens a review. Leave a name empty to remove it.</T></p>
          <PartyFields value={draft} onChange={setDraft} />
          <div className="save-row">
            <button type="submit" className="button primary" disabled={busy} data-testid="parties-save"><T>Save</T></button>
            {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
          </div>
        </form>
      )}
    </Card>
  );
}
