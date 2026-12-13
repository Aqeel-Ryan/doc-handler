'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { Card, Icon, Latin } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';

/** One remembered margin of the signed-in coordinator for this customer (GET /customers/:id/margins). */
export interface CustomerMarginItem { id: string; mode: string; originLocode: string; originName: string | null; destLocode: string; destName: string | null; marginPct: number; setHow: 'quoted' | 'edited'; updatedAt: string }
type Saved = { ok: boolean; text: string } | null;

/**
 * The "Margins" card (decision 77): the margins THIS coordinator remembered for the customer, one per lane (set when a quotation was sent, or typed here). They are only suggested on "Set the price" for the next quotation;
 * the person still confirms the margin each time. Only the signed-in coordinator's own entries are listed: nobody else (a manager, the Owner, the Admin) sees or changes them.
 */
export function CustomerMargins({ customerId, items }: { customerId: string; items: CustomerMarginItem[] }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const router = useRouter();
  const [text, setText] = useState<Record<string, string>>(Object.fromEntries(items.map((m) => [m.id, String(m.marginPct)])));
  const [msg, setMsg] = useState<Record<string, Saved>>({});
  const place = (code: string, name: string | null) => (name ? `${name} (${code})` : code || tr('Not stated'));
  async function save(m: CustomerMarginItem) {
    const raw = (text[m.id] ?? '').trim().replace(',', '.');
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || n < 0 || n >= 100) return setMsg((x) => ({ ...x, [m.id]: { ok: false, text: tr('Give a margin on cost from 0 up to (not including) 100 percent.') } }));
    const r = await apiFetch(`/customers/${encodeURIComponent(customerId)}/margins/${encodeURIComponent(m.id)}`, json('PUT', { marginPct: n })).catch(() => null);
    if (!r || !r.ok) { const t = r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'); return setMsg((x) => ({ ...x, [m.id]: { ok: false, text: t } })); }
    setMsg((x) => ({ ...x, [m.id]: { ok: true, text: tr('Saved') } }));
    router.refresh();
  }
  async function remove(m: CustomerMarginItem) {
    const r = await apiFetch(`/customers/${encodeURIComponent(customerId)}/margins/${encodeURIComponent(m.id)}`, { method: 'DELETE' }).catch(() => null);
    if (!r || !r.ok) { const t = r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'); return setMsg((x) => ({ ...x, [m.id]: { ok: false, text: t } })); }
    router.refresh();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="cm-h" data-testid="customer-margins">
      <h2 id="cm-h"><T>Margins</T></h2>
      <p className="lead"><T>The margin on cost you last quoted this customer, for each lane. On the next quotation it is suggested after the partners reply: you still confirm it each time. Only you see this.</T></p>
      {items.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="customer-margins-empty"><T>Nothing is remembered yet. After you send a quotation to this customer, its margin is remembered here.</T></p> : (
        <ul className="plain-list stack" data-testid="customer-margins-list">
          {items.map((m) => (
            <li key={m.id} className="stack" style={{ gap: 6 }} data-testid="customer-margin" data-margin-id={m.id}>
              <span><b><Latin>{place(m.originLocode, m.originName)}</Latin> → <Latin>{place(m.destLocode, m.destName)}</Latin></b> <span className="muted"><Latin>{m.mode}</Latin></span></span>
              <span className="small muted">{m.setHow === 'edited' ? <T>Typed by you</T> : <T>Set when you sent a quotation</T>}: {formatWhen(m.updatedAt, lang, zone)}</span>
              <div className="row-wrap">
                <label className="field" style={{ maxInlineSize: 200 }}><span><T>Margin on cost (%)</T></span>
                  <input className="input" name={`margin-${m.id}`} inputMode="decimal" dir="ltr" value={text[m.id] ?? ''} onChange={(e) => setText((x) => ({ ...x, [m.id]: e.target.value }))} data-testid="customer-margin-input" /></label>
                <button type="button" className="button" onClick={() => void save(m)} data-testid="customer-margin-save"><Icon name="check" /><T>Save</T></button>
                <button type="button" className="button" onClick={() => void remove(m)} data-testid="customer-margin-remove"><T>Remove</T></button>
              </div>
              {msg[m.id] && <span className={`status-line ${msg[m.id]!.ok ? 'ok' : 'bad'}`} role={msg[m.id]!.ok ? 'status' : 'alert'}><Icon name={msg[m.id]!.ok ? 'check' : 'alert'} size={18} />{msg[m.id]!.text}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
