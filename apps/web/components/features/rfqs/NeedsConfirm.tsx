'use client';
import { useState } from 'react';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { apiFetch, errorText, json } from '@/lib/client';
import { countryName, equipmentBody, flagEmoji, placeView } from '@/lib/rfq';
import type { RfqDetail, RfqLane } from '@/lib/types';
import { Icon } from '@/components/ui';
import { T, useLang, useTr } from '@/components/T';
import { toPlace } from './RfqEdit';

/**
 * What waits for a person's word, shown where it is seen, each with Confirm and Edit (decision 80): a place that several names answer to, a ready date or an Incoterm the mail only hints at. Nothing is set
 * until Confirm is pressed.
 */
export function NeedsConfirm({ rfq, lane, quotationSent, onEdit }: { rfq: RfqDetail['rfq']; lane: RfqLane | undefined; quotationSent: boolean; onEdit: () => void }) {
  const tr = useTr();
  const lang = useLang();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!rfq.canEdit) return null;

  async function patch(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}`, json('PATCH', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) { setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return false; }
    router.refresh();
    return true;
  }
  const rows: Array<{ key: string; ask: React.ReactNode; confirm: () => void }> = [];
  if (lane && !quotationSent) {
    for (const end of ['origin', 'dest'] as const) {
      const value = toPlace(lane[end]);
      const view = placeView(value.resolution);
      const top = view.kind === 'uncertain' ? view.options[0] : undefined;
      if (!top) continue;
      const other = toPlace(lane[end === 'origin' ? 'dest' : 'origin']);
      const mine = { text: top.name, locode: top.code };
      const o = end === 'origin' ? mine : other, d = end === 'dest' ? mine : other;
      rows.push({
        key: end,
        ask: <><span>{end === 'origin' ? <T>From</T> : <T>To</T>} “<bdi>{value.text}</bdi>”</span> <b><span aria-hidden>{flagEmoji(top.country)}</span> <bdi>{top.name}</bdi>, {countryName(top.country, lang)} <bdi dir="ltr">({top.code})</bdi></b></>,
        confirm: () => {
          void patch({ lane: { mode: lane.mode, originText: o.text, originLocode: o.locode ?? undefined, destText: d.text, destLocode: d.locode ?? undefined, equipment: equipmentBody(lane.mode, Object.fromEntries(Object.entries(lane.equipment ?? {}).map(([k, v]) => [k, String(v)]))) } }).then((ok) => { if (ok) apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}/places/confirm`, json('POST', { written: value.text, locode: top.code })).catch(() => null); });
        },
      });
    }
  }
  const suggested = (field: string) => (rfq.assumptions as Array<{ field: string; suggest?: string }>).find((a) => a.field === field)?.suggest;
  const ready = suggested('ready_date');
  if (ready && !rfq.cargo.readyDate) rows.push({ key: 'ready', ask: <><span><T>Cargo ready “next week”</T></span> <b dir="ltr">{ready}</b></>, confirm: () => void patch({ readyDate: ready }) });
  if (suggested('incoterm') && !rfq.cargo.incoterm) {
    const term = rfq.cargo.customerRole === 'seller' ? 'DAP' : 'EXW';
    rows.push({ key: 'incoterm', ask: <><span><T>Door to door asked. Incoterm, so that pickup, transport and delivery are all priced:</T></span> <b dir="ltr">{term}</b></>, confirm: () => void patch({ incoterm: term }) });
  }
  if (!rows.length) return null;
  return (
    <div className="notice stack" data-testid="needs-confirm">
      {rows.map((row) => (
        <div key={row.key} className="stack" style={{ gap: 6 }} data-testid={`confirm-${row.key}`}>
          <p style={{ margin: 0 }}>{row.ask}</p>
          <div className="row-wrap">
            <button type="button" className="button primary small" disabled={busy} onClick={row.confirm}><Icon name="check" size={16} /><T>Confirm</T></button>
            <button type="button" className="button small" onClick={onEdit}><Icon name="edit" size={16} /><T>Edit</T></button>
          </div>
        </div>
      ))}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
