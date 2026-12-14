'use client';
import { useEffect, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { uiText } from '@/lib/tr';
import { Card, Icon } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';

const FIELDS = [
  { key: 'priceNote', label: uiText('Beside the price'), hint: uiText('For example: Including DO'), rows: 1, max: 200 },
  { key: 'conditions', label: uiText('Surcharges and conditions'), hint: uiText('One per line: overlength, overweight, palletising'), rows: 6, max: 3000 },
  { key: 'excluded', label: uiText('Not included in the rate'), hint: uiText('For example: port handling, insurance, customs duty, storage'), rows: 4, max: 2000 },
  { key: 'note', label: uiText('Please note'), hint: uiText('For example: the rate differs if weight or volume changes'), rows: 2, max: 1000 },
  { key: 'closing', label: uiText('Closing line'), hint: uiText('For example: We look forward to your confirmation'), rows: 2, max: 500 },
] as const;
type Words = Record<(typeof FIELDS)[number]['key'], string>;

/** "Quotation PDF" on the Templates page (decision 82): the person's own words, printed on every quotation they make from now on. */
export function QuoteTemplateCard() {
  const tr = useTr();
  const trd = useTrD();
  const [words, setWords] = useState<Words | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void apiFetch('/me/footer/quote-template').then(async (r) => { if (r.ok) setWords((await r.json()) as Words); }).catch(() => null); }, []);
  async function save() {
    setBusy(true); setMsg(null);
    const r = await apiFetch('/me/footer/quote-template', json('PUT', words)).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : tr('The service is not answering. Try again in a moment.') });
    setWords((await r.json()) as Words);
    setMsg({ ok: true, text: tr('Saved') });
  }
  if (!words) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby="f-quote" data-testid="quote-template">
      <h2 id="f-quote"><T>Quotation PDF</T></h2>
      <p className="hint-text" style={{ margin: 0 }}><T>The shipment details and the price are filled in from the RFQ. These are your own words under them. Quotations you have already made do not change.</T></p>
      <div className="form-stack">
        {FIELDS.map((f) => (
          <label key={f.key} className="field"><span>{trd(f.label)}</span>
            <textarea className="input" dir="auto" rows={f.rows} maxLength={f.max} placeholder={trd(f.hint)} value={words[f.key]} data-testid={`quote-template-${f.key}`} onChange={(e) => setWords({ ...words, [f.key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="save-row">
        <button type="button" className="button primary" disabled={busy} onClick={() => void save()} data-testid="quote-template-save"><T>Save the quotation words</T></button>
        {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
      </div>
    </Card>
  );
}
