'use client';
import { equipmentFields, INCOTERMS, type PlaceKind, type TransPref } from '@/lib/rfq';
import { PlaceField, emptyPlace, type PlaceValue } from '@/components/features/places/PlaceField';
import type { Mode } from '@/lib/types';
import { T, TD, useTr } from '@/components/T';

/** The state of the cargo part of the form, shared by the New RFQ form and the edit form on the RFQ page. All typed as text; numbers are made when sending. */
export interface CargoState {
  goods: string; weightKg: string; volumeCbm: string; pieces: string; dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean;
  incoterm: string; customerRole: 'buyer' | 'seller'; readyDate: string; neededBy: string; pref: TransPref; viaHub: PlaceValue;
}
export const emptyCargo: CargoState = {
  goods: '', weightKg: '', volumeCbm: '', pieces: '', dangerousGoods: false, reefer: false, outOfGauge: false,
  incoterm: '', customerRole: 'buyer', readyDate: '', neededBy: '', pref: 'acceptable', viaHub: emptyPlace,
};
const num = (s: string): number | undefined => { const n = Number(s.trim()); return s.trim() && Number.isFinite(n) ? n : undefined; };
/** The API's cargo body from the typed state: blanks are left out, not sent as empty. */
export function cargoBody(c: CargoState): Record<string, unknown> {
  const o: Record<string, unknown> = {
    goods: c.goods.trim() || undefined, weightKg: num(c.weightKg), volumeCbm: num(c.volumeCbm), pieces: c.pieces.trim() || undefined,
    dangerousGoods: c.dangerousGoods, reefer: c.reefer, outOfGauge: c.outOfGauge, incoterm: c.incoterm || undefined, customerRole: c.customerRole,
    readyDate: c.readyDate || undefined, neededBy: c.neededBy || undefined, transshipmentPref: c.pref, viaHub: c.pref === 'via' ? (c.viaHub.locode ?? (c.viaHub.text.trim() || undefined)) : undefined,   // the code once a person settled it; else the words, which the server resolves or refuses
  };
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** Equipment of the chosen mode (container type and count, cbm and kg, pieces and chargeable kg, trucks and type, pallets). */
export function EquipmentFields({ mode, value, onChange }: { mode: Mode; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const tr = useTr();
  return (
    <div className="row-2" data-testid="equipment">
      {equipmentFields(mode, value).map((f) => (
        <label key={f.key} className="field"><span><TD>{f.label}</TD></span>
          {f.kind === 'select' ? (
            <select className="input" name={`eq-${f.key}`} value={value[f.key] ?? ''} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}>
              <option value="">{tr('Choose')}</option>
              {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : <input className="input" name={`eq-${f.key}`} inputMode="decimal" dir="ltr" value={value[f.key] ?? ''} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })} />}
        </label>
      ))}
    </div>
  );
}

/** Cargo, Incoterm, who our customer is, dates and the transshipment preference. */
export function CargoFields({ value, onChange, roleSuggested, hubKind = 'sea', confirmPath }: { value: CargoState; onChange: (v: CargoState) => void; roleSuggested?: boolean; hubKind?: PlaceKind; /** the RFQ's own place-confirm route (see PlaceField) */ confirmPath?: string }) {
  const tr = useTr();
  const set = <K extends keyof CargoState>(k: K, v: CargoState[K]) => onChange({ ...value, [k]: v });
  return (
    <>
      <section className="form-block" aria-labelledby="cargo-h">
        <h2 id="cargo-h"><T>Cargo</T></h2>
        <label className="field"><span><T>Goods</T></span><input className="input" name="goods" dir="auto" value={value.goods} onChange={(e) => set('goods', e.target.value)} /></label>
        <div className="row-2">
          <label className="field"><span><T>Total weight (kg)</T></span><input className="input" name="weightKg" inputMode="decimal" dir="ltr" value={value.weightKg} onChange={(e) => set('weightKg', e.target.value)} /></label>
          <label className="field"><span><T>Total volume (cbm)</T></span><input className="input" name="volumeCbm" inputMode="decimal" dir="ltr" value={value.volumeCbm} onChange={(e) => set('volumeCbm', e.target.value)} /></label>
        </div>
        <label className="field"><span><T>Pieces, one line per size</T></span>
          <textarea name="pieces" dir="auto" rows={3} value={value.pieces} placeholder={tr('3 x 120 x 80 x 100 cm, 150 kg each')} onChange={(e) => set('pieces', e.target.value)} />
          <span className="hint-text"><T>For example: 3 x 120 x 80 x 100 cm, 150 kg each. Leave it empty if you do not know.</T></span>
        </label>
        <div className="check-group" role="group" aria-label={tr('Check before sending')}>
          <label className="check-row"><input type="checkbox" name="dangerousGoods" checked={value.dangerousGoods} onChange={(e) => set('dangerousGoods', e.target.checked)} /><span><T>Dangerous goods</T></span></label>
          <label className="check-row"><input type="checkbox" name="reefer" checked={value.reefer} onChange={(e) => set('reefer', e.target.checked)} /><span><T>Needs a reefer (temperature controlled)</T></span></label>
          <label className="check-row"><input type="checkbox" name="outOfGauge" checked={value.outOfGauge} onChange={(e) => set('outOfGauge', e.target.checked)} /><span><T>Out of gauge (too big for a normal container)</T></span></label>
        </div>
      </section>

      <section className="form-block" aria-labelledby="terms-h">
        <h2 id="terms-h"><T>Terms and dates</T></h2>
        <label className="field"><span><T>Incoterm</T></span>
          <select className="input" name="incoterm" value={value.incoterm} onChange={(e) => set('incoterm', e.target.value)}>
            <option value="">{tr('Not stated')}</option>
            {INCOTERMS.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>
        </label>
        <fieldset className="field role-fieldset">
          <legend className="field-label"><T>Our customer is the</T></legend>
          <div className="row-wrap">
            <label className="check-row"><input type="radio" name="customerRole" value="buyer" checked={value.customerRole === 'buyer'} onChange={() => set('customerRole', 'buyer')} /><span><T>Buyer</T></span></label>
            <label className="check-row"><input type="radio" name="customerRole" value="seller" checked={value.customerRole === 'seller'} onChange={() => set('customerRole', 'seller')} /><span><T>Seller</T></span></label>
          </div>
          <span className="hint-text" data-testid="role-help">
            {roleSuggested && <><b><T>Suggested from the lane.</T></b>{' '}</>}
            <T>Buyer means they pay for the goods and ask us to bring them in. Seller means they sell the goods and ask us to send them out. It decides who pays which charges.</T>
          </span>
        </fieldset>
        <div className="row-2">
          <label className="field"><span><T>Cargo ready</T></span><input className="input" type="date" name="readyDate" value={value.readyDate} onChange={(e) => set('readyDate', e.target.value)} />{!value.readyDate && <span className="small muted"><T>Not stated</T></span>}</label>
          <label className="field"><span><T>Needed by</T></span><input className="input" type="date" name="neededBy" value={value.neededBy} onChange={(e) => set('neededBy', e.target.value)} />{!value.neededBy && <span className="small muted"><T>Not stated</T></span>}</label>
        </div>
        <fieldset className="field role-fieldset">
          <legend className="field-label"><T>Transshipment</T></legend>
          <label className="check-row"><input type="radio" name="pref" value="direct" checked={value.pref === 'direct'} onChange={() => set('pref', 'direct')} /><span><T>Direct only</T></span></label>
          <label className="check-row"><input type="radio" name="pref" value="acceptable" checked={value.pref === 'acceptable'} onChange={() => set('pref', 'acceptable')} /><span><T>Transshipment is acceptable</T></span></label>
          <label className="check-row"><input type="radio" name="pref" value="via" checked={value.pref === 'via'} onChange={() => set('pref', 'via')} /><span><T>Via a named hub</T></span></label>
          {value.pref === 'via' && <PlaceField label={tr('Which hub')} name="viaHub" kind={hubKind} value={value.viaHub} onChange={(v) => set('viaHub', v)} {...(confirmPath ? { confirmPath } : {})} />}
        </fieldset>
      </section>
    </>
  );
}
