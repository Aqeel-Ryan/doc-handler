'use client';
import { useId } from 'react';
import { T, useTr } from '@/components/T';

/** Every field a shipment has. Only the reference is required. */
export interface ShipmentValues {
  reference: string; direction: string; mode: string; origin_country: string; destination_country: string;
  booking_no: string; bl_no: string; is_free_zone: boolean; is_retrospective: boolean;
}
export const EMPTY_SHIPMENT: ShipmentValues = { reference: '', direction: '', mode: '', origin_country: '', destination_country: '', booking_no: '', bl_no: '', is_free_zone: false, is_retrospective: false };

type Source = { reference: string; direction: string | null; mode: string | null; origin_country: string | null; destination_country: string | null; booking_no: string | null; bl_no: string | null; is_free_zone?: boolean; is_retrospective: boolean };
export const valuesOf = (s: Source): ShipmentValues => ({
  reference: s.reference, direction: s.direction ?? '', mode: s.mode ?? '', origin_country: s.origin_country ?? '', destination_country: s.destination_country ?? '',
  booking_no: s.booking_no ?? '', bl_no: s.bl_no ?? '', is_free_zone: !!s.is_free_zone, is_retrospective: s.is_retrospective,
});

const nul = (v: string) => (v.trim() ? v.trim() : null);
export const payloadOf = (v: ShipmentValues) => ({
  reference: v.reference.trim(), direction: nul(v.direction), mode: nul(v.mode),
  origin_country: nul(v.origin_country.toUpperCase()), destination_country: nul(v.destination_country.toUpperCase()),
  booking_no: nul(v.booking_no), bl_no: nul(v.bl_no), is_free_zone: v.is_free_zone, is_retrospective: v.is_retrospective,
});

/** Plain problems with the form, before anything is sent. */
export function problemsIn(v: ShipmentValues): string | null {
  if (!v.reference.trim()) return 'Enter a shipment reference.';
  for (const [label, c] of [['Origin country', v.origin_country], ['Destination country', v.destination_country]] as const) {
    if (c.trim() && !/^[A-Za-z]{2}$/.test(c.trim())) return `${label} is a two-letter code, for example AE, QA or IN.`;
  }
  return null;
}

export function ShipmentFields({ v, onChange, autoFocus }: { v: ShipmentValues; onChange: (v: ShipmentValues) => void; autoFocus?: boolean }) {
  const tr = useTr();
  const id = useId();
  const set = <K extends keyof ShipmentValues>(k: K, val: ShipmentValues[K]) => onChange({ ...v, [k]: val });
  return (
    <div className="shipment-fields">
      <label className="field wide"><span><T>Shipment reference</T></span>
        <input id={`${id}-ref`} value={v.reference} onChange={(e) => set('reference', e.target.value)} autoFocus={autoFocus} maxLength={64} placeholder={tr('For example SH-2041')} />
      </label>
      <label className="field"><span><T>Direction</T></span>
        <select value={v.direction} onChange={(e) => set('direction', e.target.value)}>
          <option value=""><T>Not set</T></option><option value="import"><T>Import</T></option><option value="export"><T>Export</T></option><option value="transit"><T>Transit</T></option>
        </select>
      </label>
      <label className="field"><span><T>Mode</T></span>
        <select value={v.mode} onChange={(e) => set('mode', e.target.value)}>
          <option value=""><T>Not set</T></option><option value="FCL"><T>FCL</T></option><option value="LCL"><T>LCL</T></option><option value="AIR"><T>AIR</T></option><option value="FTL"><T>FTL</T></option><option value="LTL"><T>LTL</T></option>
        </select>
      </label>
      <label className="field"><span><T>Origin country</T></span>
        <input value={v.origin_country} onChange={(e) => set('origin_country', e.target.value.toUpperCase().slice(0, 2))} placeholder={tr('AE')} className="mono" title={tr('Two-letter ISO code, for example AE, QA, IN')} maxLength={2} />
      </label>
      <label className="field"><span><T>Destination country</T></span>
        <input value={v.destination_country} onChange={(e) => set('destination_country', e.target.value.toUpperCase().slice(0, 2))} placeholder={tr('QA')} className="mono" title={tr('Two-letter ISO code, for example AE, QA, IN')} maxLength={2} />
      </label>
      <label className="field"><span><T>Booking no.</T></span><input value={v.booking_no} onChange={(e) => set('booking_no', e.target.value)} className="mono" maxLength={64} /></label>
      <label className="field"><span><T>Bill of lading no.</T></span><input value={v.bl_no} onChange={(e) => set('bl_no', e.target.value)} className="mono" maxLength={64} /></label>
      <label className="check-row wide"><input type="checkbox" checked={v.is_free_zone} onChange={(e) => set('is_free_zone', e.target.checked)} /><span><T>Free zone shipment</T></span></label>
      <label className="check-row wide"><input type="checkbox" checked={v.is_retrospective} onChange={(e) => set('is_retrospective', e.target.checked)} /><span><T>Retrospective audit (never messages anyone)</T></span></label>
    </div>
  );
}

/** The same values as text. */
export function ShipmentSummary({ v }: { v: ShipmentValues }) {
  const dash = <span className="muted"><T>Not set</T></span>;
  const row = (label: string, val: React.ReactNode) => <><dt>{label}</dt><dd>{val}</dd></>;
  const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
  return (
    <dl className="confirm-grid" style={{ gridTemplateColumns: '170px minmax(0, 1fr)' }}>
      {row('Shipment reference', <b className="mono">{v.reference}</b>)}
      {row('Direction', cap(v.direction) || dash)}
      {row('Mode', v.mode || dash)}
      {row('Origin country', v.origin_country || dash)}
      {row('Destination country', v.destination_country || dash)}
      {row('Booking no.', v.booking_no ? <span className="mono">{v.booking_no}</span> : dash)}
      {row('Bill of lading no.', v.bl_no ? <span className="mono">{v.bl_no}</span> : dash)}
      {row('Free zone', v.is_free_zone ? 'Yes' : 'No')}
      {row('Retrospective audit', v.is_retrospective ? 'Yes' : 'No')}
    </dl>
  );
}
