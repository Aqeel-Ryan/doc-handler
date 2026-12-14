'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { equipmentBody, MODE_META, piecesLines, transPref } from '@/lib/rfq';
import type { LanePlace, Mode, RfqDetail } from '@/lib/types';
import { Card, Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';
import { ModePicker } from '@/components/features/rfqs/ModePicker';
import { CargoFields, EquipmentFields, cargoBody, type CargoState } from '@/components/features/rfqs/CargoFields';

export const toPlace = (p: LanePlace | undefined): PlaceValue => {
  if (!p) return emptyPlace;
  if (p.status === 'known' && p.locode) return { text: p.text ?? p.name ?? p.locode, locode: p.locode, resolution: { status: 'known', code: p.locode, name: p.name ?? p.locode, country: p.locode.slice(0, 2) } };
  if (p.status === 'uncertain') return { text: p.text ?? '', locode: null, resolution: { status: 'uncertain', suggestions: p.suggestions ?? [] } };
  return { text: p.text ?? '', locode: null, resolution: null };
};
const hubPlace = (code: string | null, name?: string | null): PlaceValue => (code ? { text: name ?? code, locode: code, resolution: { status: 'known', code, name: name ?? code, country: code.slice(0, 2) } } : emptyPlace);
const s = (x: unknown) => (x === null || x === undefined ? '' : String(x));

/** Edit details: the cargo facts and the one lane. Saves with PATCH /rfqs/:id; places that stay in doubt keep their words and no code. */
export function RfqEdit({ detail, open, onToggle }: { detail: RfqDetail; open: boolean; onToggle: () => void }) {
  const tr = useTr();
  const router = useRouter();
  const { rfq, lanes } = detail;
  const lane = lanes[0];
  const [mode, setMode] = useState<Mode | null>(lane?.mode ?? null);
  const [origin, setOrigin] = useState<PlaceValue>(() => toPlace(lane?.origin));
  const [dest, setDest] = useState<PlaceValue>(() => toPlace(lane?.dest));
  const [equip, setEquip] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(lane?.equipment ?? {}).map(([k, v]) => [k, s(v)])));
  const c = rfq.cargo;
  const [cargo, setCargo] = useState<CargoState>({
    goods: s(c.goods), weightKg: s(c.weightKg), volumeCbm: s(c.volumeCbm), pieces: piecesLines(c.pieces).join('\n'), dangerousGoods: c.dangerousGoods, reefer: c.reefer, outOfGauge: c.outOfGauge,
    incoterm: s(c.incoterm), customerRole: c.customerRole ?? 'buyer', readyDate: c.readyDate ?? '', neededBy: c.neededBy ?? '',
    pref: transPref(rfq.transshipment.pref), viaHub: hubPlace(rfq.transshipment.viaHub, rfq.transshipment.viaHubName),
  });
  const [alsoNext, setAlsoNext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const body: Record<string, unknown> = { ...cargoBody(cargo) };
    for (const date of ['readyDate', 'neededBy'] as const) {
      if (cargo[date] === (c[date] ?? '')) delete body[date];
      else body[date] = cargo[date] || null;
    }
    if (mode && !detail.quotationSent) body.lane = { mode, originText: origin.text.trim(), originLocode: origin.locode ?? undefined, destText: dest.text.trim(), destLocode: dest.locode ?? undefined, equipment: equipmentBody(mode, equip) };
    if (lanes.length > 1 && alsoNext) body.alsoUpdateNext = true;
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfq.id)}`, json('PATCH', body)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setMsg({ ok: true, text: tr('Saved') });
    router.refresh();
  }

  if (!rfq.canEdit) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby="edit-h">
      <div className="section-header" style={{ margin: 0 }}>
        <h2 id="edit-h"><T>Edit details</T></h2>
        <button type="button" className="button" aria-expanded={open} data-testid="edit-toggle" onClick={onToggle}><Icon name="edit" />{open ? tr('Close') : tr('Edit details')}</button>
      </div>
      {open && (
        <form className="form-stack" onSubmit={save} noValidate data-testid="edit-form">
          <ModePicker value={mode} onChange={(m) => { setMode(m); setEquip({}); }} />
          <div className="row-2">
            <PlaceField label={tr('From')} name="origin" kind={mode ? MODE_META[mode].place : 'sea'} value={origin} onChange={setOrigin} confirmPath={`/rfqs/${encodeURIComponent(rfq.id)}/places/confirm`} />
            <PlaceField label={tr('To')} name="dest" kind={mode ? MODE_META[mode].place : 'sea'} value={dest} onChange={setDest} confirmPath={`/rfqs/${encodeURIComponent(rfq.id)}/places/confirm`} />
          </div>
          {mode && <EquipmentFields mode={mode} value={equip} onChange={setEquip} />}
          {lanes.length > 1 && !detail.quotationSent && <label className="check" data-testid="also-next"><input type="checkbox" name="alsoUpdateNext" checked={alsoNext} onChange={(e) => setAlsoNext(e.target.checked)} /> <T>If this lane ends somewhere new, the second lane starts there too (the lanes must join)</T></label>}
          {detail.quotationSent && <p className="muted small" style={{ margin: 0 }}><T>A quotation was sent, so the lane is not saved here. The other details are.</T></p>}
          <CargoFields value={cargo} onChange={setCargo} hubKind={mode ? MODE_META[mode].place : 'sea'} confirmPath={`/rfqs/${encodeURIComponent(rfq.id)}/places/confirm`} />
          <div className="save-row">
            <button type="submit" className="button primary" disabled={busy} data-testid="edit-save"><T>Save</T></button>
            {msg && <span className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</span>}
          </div>
        </form>
      )}
    </Card>
  );
}
