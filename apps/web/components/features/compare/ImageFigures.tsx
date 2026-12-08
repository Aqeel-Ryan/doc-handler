'use client';
import { parseAmount, UNITS, UNIT_WORDS } from '@/lib/sourcing';
import type { SourcingQuote } from '@/lib/types';
import { Icon, Latin } from '@/components/ui';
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

/** Evidence keys that are not sentences (shown elsewhere or not at all). */
const NOT_SENTENCES = new Set(['from_image', 'typed', 'currency_assumed', 'two_readings']);

/**
 * The figures read from ONE partner image, with the fields to correct them and the tick "I checked these against the attachment" (the tick is the person's act; the one button of the screen records it).
 * Round 4.0, the reading checks the server sends (`image_checks`), on image-read figures only: the rate proved by arithmetic inside the image goes in "Confirmed by arithmetic" with the sum shown (collapsed, one
 * click away); a sum that does not add up is said; a field the second reading gave otherwise is marked "Two readings differ"; a rate far from the earlier confirmed quotes on this lane is flagged. They only group
 * and flag: no figure is suggested or changed, the selling price and the comparison are untouched, and the one tick confirms every group.
 */
export function ImageFigures({ q, value, onChange, error }: { q: SourcingQuote; value: Figures; onChange: (v: Figures) => void; error: string | null }) {
  const tr = useTr();
  const trd = useTrD();
  const lines = Object.entries(q.evidence ?? {}).filter(([k, v]) => !NOT_SENTENCES.has(k) && v);
  const set = (p: Partial<Figures>) => onChange({ ...value, ...p });
  const checks = q.image_checks ?? null;
  const differ = new Set(checks?.readingsDiffer ?? []);
  const twoReadings = (f: string) => (differ.has(f) ? <span className="chip flag-chip small" data-testid={`image-two-readings-${f}`}><T>Two readings differ</T></span> : null);
  const proved = checks?.arithmetic.rate ?? null;
  const sums = checks?.arithmetic.lines ?? [];
  const broken = checks?.arithmetic.broken ?? [];
  const grouped = !!proved || sums.length > 0;
  const price = <label className="field"><span><T>Price</T></span><input className="input" name="imgAmount" dir="ltr" inputMode="decimal" value={value.amount} onChange={(e) => set({ amount: e.target.value })} />{twoReadings('unit_amount')}</label>;
  return (
    <div className="stack" data-testid="image-confirm-panel" data-quote={q.id}>
      <b><T vars={{ partner: q.partner_name }}>{'Figures read from an image: {partner}'}</T></b>
      {lines.length > 0 && <ul className="plain-list small muted">{lines.map(([k, v]) => <li key={k}><q dir="auto">{v}</q></li>)}</ul>}
      {checks?.far && (
        <p className="notice" role="status" data-testid="image-far" style={{ margin: 0 }}><Icon name="alert" size={16} /> <T>Far from earlier confirmed quotes on this lane.</T> <T>Check the figure against the attachment.</T></p>
      )}
      {broken.map((b, i) => (
        <p key={`b${i}`} className="notice" role="status" data-testid="image-arithmetic-broken" style={{ margin: 0 }}><Icon name="alert" size={16} /> <T>Does not add up:</T> {b.label && <span dir="auto">{b.label} </span>}<Latin>{b.sum}</Latin> <T vars={{ stated: b.stated }}>{'(the image states {stated})'}</T></p>
      ))}
      {grouped && (
        <details className="image-group" data-testid="image-group-arithmetic">
          <summary><T vars={{ n: (proved ? 1 : 0) + sums.length }}>{'Confirmed by arithmetic ({n})'}</T></summary>
          <p className="muted small" style={{ margin: 0 }}><T>The image’s own figures add up, in the sums shown. Your tick below confirms them with the rest.</T></p>
          <ul className="plain-list small">
            {proved && <li data-testid="image-arithmetic-rate"><T>Price</T>: <Latin>{proved.sum}</Latin></li>}
            {sums.map((l, i) => <li key={`s${i}`} data-testid="image-arithmetic-line">{l.label && <span dir="auto">{l.label}: </span>}<Latin>{l.sum}</Latin></li>)}
          </ul>
        </details>
      )}
      {grouped && <h3 className="small" data-testid="image-group-need-h" style={{ margin: 0 }}><T>Still need you</T></h3>}
      <div className="inline-form">
        <label className="field"><span><T>Currency</T></span><input className="input" name="imgCurrency" dir="ltr" maxLength={3} value={value.currency} onChange={(e) => set({ currency: e.target.value })} /></label>
        {price /* always in the main row, editable; a rate proved by arithmetic shows only its sum line in the group above (round 4.0 W3 review) */}
        <label className="field"><span><T>The price is</T></span><select className="input" name="imgUnit" value={value.unit} onChange={(e) => set({ unit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{trd(UNIT_WORDS[u]!)}</option>)}</select></label>
      </div>
      <div className="inline-form">
        <label className="field"><span><T>Transit time (days)</T></span><input className="input" name="imgTransit" dir="ltr" inputMode="numeric" value={value.transit} onChange={(e) => set({ transit: e.target.value })} />{twoReadings('transit_days')}</label>
        <label className="field"><span><T>Valid until</T></span><input className="input" name="imgValid" type="date" dir="ltr" value={value.valid} onChange={(e) => set({ valid: e.target.value })} />{twoReadings('valid_until')}</label>
        <label className="field"><span><T>Route</T></span><select className="input" name="imgRouting" value={value.routing} onChange={(e) => set({ routing: e.target.value })}><option value="">{tr('Not stated')}</option><option value="direct">{tr('Direct')}</option><option value="via_hub">{tr('Via a hub')}</option></select></label>
        <label className="field"><span><T>Where the price stops</T></span><select className="input" name="imgStops" value={value.stops} onChange={(e) => set({ stops: e.target.value })}><option value="">{tr('Not stated')}</option><option value="port">{tr('Port')}</option><option value="airport">{tr('Airport')}</option><option value="door">{tr('Door')}</option></select></label>
      </div>
      {q.image_files && q.image_files.length > 0 && <p className="small muted" style={{ margin: 0 }}><T>Attachment:</T> {q.image_files.map((f, i) => <span key={f.filename}>{i ? ', ' : ''}<Latin>{f.filename}</Latin></span>)}</p>}
      <label className="check-row"><input type="checkbox" name={`imageChecked-${q.id}`} data-testid="image-confirm" checked={value.ticked} onChange={(e) => set({ ticked: e.target.checked })} /><span><T>I checked these against the attachment</T></span></label>
      {grouped && <p className="muted small" style={{ margin: 0 }} data-testid="image-groups-note"><T>The tick confirms all the groups above, as shown.</T></p>}
      {error && <p className="form-error" role="alert" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
