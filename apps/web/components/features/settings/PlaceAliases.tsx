'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { PlaceAlias } from '@/lib/types';
import { uiText } from '@/lib/tr';
import { Card, Icon, StatusPill } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';

const SOURCE = {
  starter: { label: uiText('Starter'), icon: 'info', tone: 'neutral' },
  confirmed: { label: uiText('Confirmed'), icon: 'check', tone: 'ok' },
  manual: { label: uiText('Added by hand'), icon: 'edit', tone: 'wait' },
} as const;

/** What people write for a place, and the place it means. Everyone reads; the Owner removes and adds. A coordinator confirms one on an RFQ instead. */
export function PlaceAliases({ aliases, canEdit }: { aliases: PlaceAlias[]; canEdit: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [written, setWritten] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (written.trim().length < 2) return setMsg({ ok: false, text: tr('Type the words people write for the place.') });
    if (!/^[A-Za-z]{2}[A-Za-z2-9]{3}$/.test(code.trim())) return setMsg({ ok: false, text: tr('A place code is two letters then three, for example QAHMD.') });
    setMsg(null);
    const r = await apiFetch('/settings/aliases', json('POST', { written: written.trim(), locode: code.trim().toUpperCase() })).catch(() => null);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setWritten(''); setCode(''); setMsg({ ok: true, text: tr('Added') }); router.refresh();
  }
  async function remove(id: string) {
    setMsg(null);
    const r = await apiFetch(`/settings/aliases/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    router.refresh();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="s-alias" data-testid="aliases">
      <h2 id="s-alias"><T>Place names</T></h2>
      <p className="lead"><T>The words your people write for a place, and the place each one means. A place confirmed on an RFQ is added here by itself.</T></p>
      {aliases.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No place names yet.</T></p> : (
        <div className="data-table"><div className="table-wrap">
          <table className="stack-table">
            <thead><tr><th><T>Written as</T></th><th><T>Means</T></th><th><T>Where it came from</T></th>{canEdit && <th><span className="visually-hidden"><T>Remove</T></span></th>}</tr></thead>
            <tbody>
              {aliases.map((a) => {
                const s = SOURCE[a.source] ?? SOURCE.manual;
                return (
                  <tr key={a.id} data-testid="alias-row">
                    <td data-label={tr('Written as')}><b dir="auto">{a.aliasNorm}</b></td>
                    <td data-label={tr('Means')}><b className="mono" dir="ltr">{a.locode}</b> <span dir="auto">{a.placeName ?? ''}</span></td>
                    <td data-label={tr('Where it came from')}><StatusPill tone={s.tone} icon={s.icon}><TD>{s.label}</TD></StatusPill></td>
                    {canEdit && <td className="action-col"><button type="button" className="button small danger" aria-label={tr('Remove {name}', { name: a.aliasNorm })} onClick={() => void remove(a.id)}><Icon name="trash" size={16} /><T>Remove</T></button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></div>
      )}
      {canEdit ? (
        <form className="inline-form" onSubmit={add} noValidate>
          <label className="field"><span><T>Written as</T></span><input className="input" name="aliasWritten" dir="auto" value={written} onChange={(e) => setWritten(e.target.value)} /></label>
          <label className="field" style={{ flex: '0 1 180px' }}><span><T>Place code</T></span><input className="input" name="aliasCode" dir="ltr" maxLength={5} value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <button className="button" type="submit"><Icon name="plus" /><T>Add place name</T></button>
        </form>
      ) : <p className="muted small" style={{ margin: 0 }}><T>Only the Owner can change these.</T></p>}
      {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
    </Card>
  );
}
