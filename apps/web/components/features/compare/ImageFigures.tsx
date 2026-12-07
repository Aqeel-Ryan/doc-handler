'use client';
import { parseAmount, UNITS, UNIT_WORDS } from '@/lib/sourcing';
import type { SourcingQuote } from '@/lib/types';
import { Latin } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';

/** The figures of a partner's price read from an image, as the person has them in the fields, and whether they ticked that they checked them against the attachment. */
export interface Figures { currency: string; amount: string; unit: string; transit: string; valid: string; routing: string; stops: string; ticked: boolean }
export const figuresFrom = (q: SourcingQuote): Figures => ({ currency: q.currency, amount: String(q.unit_amount), unit: q.unit, transit: q.transit_days != null ? String(q.transit_days) : '', valid: q.valid_until ?? '', routing: q.routing ?? '', stops: q.coverage?.to ?? '', ticked: false });

/** The figures to post for a quote: only what the person changed (none: the fields are confirmed as read). An error is a sentence key for the screen to show. */
export function figuresToPost(q: SourcingQuote, v: Figures): { figures: Record<string, unknown> | null } | { error: 'currency' | 'amount' | 'transit' } {
  const n = parseAmount(v.amount);
  if (!/^[A-Za-z]{3}$/.test(v.currency.trim())) return { error: 'currency' };
  if (n === null || n <= 0) return { error: 'amount' };
  const days = v.transit.trim() ? Number(v.transit) : null;
  if (days !== null && (!Number.isInteger(days) || days <= 0)) return { error: 'transit' };
  const f: Record<string, unknown> = {};
  if (v.currency.trim().toUpperCase() !== q.currency.trim()) f.currency = v.currency.trim().toUpperCase();
  if (n !== q.unit_amount) f.unit_amount = n;
  if (v.unit !== q.unit) f.unit = v.unit;
  if (days !== q.transit_days) f.transit_days = days;
  if ((v.valid || null) !== q.valid_until) f.valid_until = v.valid || null;
  if ((v.routing || null) !== q.routing) { f.routing = v.routing || null; if (v.routing !== 'via_hub') f.via_port = null; }
  if ((v.stops || null) !== (q.coverage?.to ?? null)) f.coverage = { from: q.coverage?.from ?? null, to: (v.stops || null) as 'port' | 'airport' | 'door' | null, covers_to: q.coverage?.covers_to ?? null, text: q.coverage?.text ?? null };
  return { figures: Object.keys(f).length ? f : null };
}

/** The figures read from ONE partner image, with the fields to correct them and the tick "I checked these against the attachment" (the tick is the person's act; the one button of the screen records it). */
export function ImageFigures({ q, value, onChange, error }: { q: SourcingQuote; value: Figures; onChange: (v: Figures) => void; error: string | null }) {
  const tr = useTr();
  const trd = useTrD();
  const lines = Object.entries(q.evidence ?? {}).filter(([k, v]) => k !== 'from_image' && k !== 'typed' && k !== 'currency_assumed' && v);
  const set = (p: Partial<Figures>) => onChange({ ...value, ...p });
  return (
    <div className="stack" data-testid="image-confirm-panel" data-quote={q.id}>
      <b><T vars={{ partner: q.partner_name }}>{'Figures read from an image: {partner}'}</T></b>
      {lines.length > 0 && <ul className="plain-list small muted">{lines.map(([k, v]) => <li key={k}><q dir="auto">{v}</q></li>)}</ul>}
      <div className="inline-form">
        <label className="field"><span><T>Currency</T></span><input className="input" name="imgCurrency" dir="ltr" maxLength={3} value={value.currency} onChange={(e) => set({ currency: e.target.value })} /></label>
        <label className="field"><span><T>Price</T></span><input className="input" name="imgAmount" dir="ltr" inputMode="decimal" value={value.amount} onChange={(e) => set({ amount: e.target.value })} /></label>
        <label className="field"><span><T>The price is</T></span><select className="input" name="imgUnit" value={value.unit} onChange={(e) => set({ unit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{trd(UNIT_WORDS[u]!)}</option>)}</select></label>
      </div>
      <div className="inline-form">
        <label className="field"><span><T>Transit time (days)</T></span><input className="input" name="imgTransit" dir="ltr" inputMode="numeric" value={value.transit} onChange={(e) => set({ transit: e.target.value })} /></label>
        <label className="field"><span><T>Valid until</T></span><input className="input" name="imgValid" type="date" dir="ltr" value={value.valid} onChange={(e) => set({ valid: e.target.value })} /></label>
        <label className="field"><span><T>Route</T></span><select className="input" name="imgRouting" value={value.routing} onChange={(e) => set({ routing: e.target.value })}><option value="">{tr('Not stated')}</option><option value="direct">{tr('Direct')}</option><option value="via_hub">{tr('Via a hub')}</option></select></label>
        <label className="field"><span><T>Where the price stops</T></span><select className="input" name="imgStops" value={value.stops} onChange={(e) => set({ stops: e.target.value })}><option value="">{tr('Not stated')}</option><option value="port">{tr('Port')}</option><option value="airport">{tr('Airport')}</option><option value="door">{tr('Door')}</option></select></label>
      </div>
      {q.image_files && q.image_files.length > 0 && <p className="small muted" style={{ margin: 0 }}><T>Attachment:</T> {q.image_files.map((f, i) => <span key={f.filename}>{i ? ', ' : ''}<Latin>{f.filename}</Latin></span>)}</p>}
      <label className="check-row"><input type="checkbox" name={`imageChecked-${q.id}`} data-testid="image-confirm" checked={value.ticked} onChange={(e) => set({ ticked: e.target.checked })} /><span><T>I checked these against the attachment</T></span></label>
      {error && <p className="form-error" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
