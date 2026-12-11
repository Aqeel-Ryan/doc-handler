'use client';
import { useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { countryName, flagEmoji, placeView, type PlaceKind } from '@/lib/rfq';
import type { PlaceHit, Resolution } from '@/lib/types';
import { Icon } from '@/components/ui';
import { T, useLang, useTr } from '@/components/T';

/** What the form holds for one place: the words typed, the code once a person (or a sure match) settled it, and what the API said. A code is never set by a guess. */
export interface PlaceValue { text: string; locode: string | null; resolution: Resolution | null }
export const emptyPlace: PlaceValue = { text: '', locode: null, resolution: null };
/** A resolution the reader returned (paste box) as the field's value. */
export function placeFromResolution(r: Resolution | null | undefined): PlaceValue {
  if (!r || r.status === 'empty') return { ...emptyPlace, text: r?.text ?? '' };
  if (r.status === 'known') return { text: r.text ?? r.name, locode: r.code, resolution: r };
  return { text: r.text ?? '', locode: null, resolution: r };
}

/**
 * A place the person types, confirmed in plain sight. Known: code, name and flag. Assumed: "taken as Doha, Qatar" with Change. In doubt: suggestions, one click each, and the choice is remembered
 * for the company (POST /places/confirm). A search box finds a place by name. It never picks a place for the person when there is doubt.
 */
export function PlaceField({ label, name, kind, value, onChange, country, confirmPath }: { label: string; name: string; kind: PlaceKind; value: PlaceValue; onChange: (v: PlaceValue) => void; country?: string; /** Where the confirmation is posted: the RFQ's (or its quote's) own route, so the server knows whose words these are. Default: the company-level `/places/confirm`. The body never carries an id. */ confirmPath?: string }) {
  const tr = useTr();
  const lang = useLang();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const seq = useRef(0);
  // After Change the box keeps the same words on purpose: leaving it must not look the place up again until the person types or presses Enter.
  const changing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // on an RFQ the words are looked up with what was already confirmed on THIS RFQ (asked once per RFQ); with no RFQ, as before
  const resolvePath = confirmPath ? confirmPath.replace(/^(\/rfqs\/[^/]+)(?:\/quotes\/[^/]+)?\/places\/confirm$/, '$1/places/resolve') : '/places/resolve';
  const view = placeView(value.resolution);
  const place = (n: string, c: string) => `${n}, ${countryName(c, lang) || c}`;

  async function check() {
    const text = value.text.trim();
    if (!text || value.resolution || changing.current) return;
    const mine = ++seq.current;
    setBusy(true); setErr(null); setNote(null);
    const r = await apiFetch(resolvePath, json('POST', { text, mode: kind, ...(country ? { country } : {}) })).catch(() => null);
    if (mine !== seq.current) return;
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    const res = (await r.json()) as Resolution;
    onChange({ text, locode: res.status === 'known' ? res.code : null, resolution: res });
  }

  async function choose(code: string, placeName: string, written?: string) {
    seq.current++;
    changing.current = false;
    setBusy(false);
    setErr(null); setNote(null);
    const text = placeName;
    onChange({ text, locode: code, resolution: { status: 'known', code, name: placeName, country: code.slice(0, 2), text } });
    setSearching(false); setHits(null); setQ('');
    const phrase = written?.trim();
    if (!phrase || /^[A-Za-z]{2}$/.test(phrase)) return;
    // On an RFQ the confirmation is kept for that RFQ and counted by what Spot learns (suggested for other requests after a few agreeing reviews); with no RFQ the company remembers it at once.
    const r = await apiFetch(confirmPath ?? '/places/confirm', json('POST', { written: phrase, locode: code })).catch(() => null);
    if (r?.ok && (await r.json()).remembered !== false) setNote(confirmPath ? tr('Noted for this request: "{text}" means {place}. Spot suggests it on other requests once it has seen it confirmed a few times.', { text: phrase, place: placeName }) : tr('Saved: next time "{text}" means {place}.', { text: phrase, place: placeName }));
    else if (r && !r.ok) setErr(await errorText(r));
  }

  function change() {
    seq.current++;
    changing.current = true;
    onChange({ text: value.text, locode: null, resolution: null });
    setNote(null);
    setTimeout(() => input.current?.focus(), 0);
  }

  async function search() {
    const term = q.trim();
    if (term.length < 2) return setHits([]);
    setErr(null);
    const r = await apiFetch(`/places/search?q=${encodeURIComponent(term)}&mode=${kind}${country ? `&country=${encodeURIComponent(country)}` : ''}`).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    setHits((await r.json()) as PlaceHit[]);
  }

  return (
    <div className="place-field" data-testid={`place-${name}`}>
      <label className="field">
        <span>{label}</span>
        <input ref={input} className="input" name={name} dir="auto" autoComplete="off" value={value.text} placeholder={tr('A port, airport or town')}
          onChange={(e) => { seq.current++; setBusy(false); changing.current = false; onChange({ text: e.target.value, locode: null, resolution: null }); setNote(null); }}
          onBlur={() => void check()}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); changing.current = false; void check(); } }} />
      </label>
      {busy && <p className="muted small place-line" role="status"><T>Checking the place...</T></p>}

      {view.kind === 'known' && (
        <p className="place-line place-ok" data-testid={`${name}-known`}>
          <Icon name="check" size={18} /><span className="flag" aria-hidden>{view.flag}</span><b className="mono" dir="ltr">{view.code}</b><span dir="auto">{place(view.name, view.country)}</span>
        </p>
      )}
      {view.kind === 'assumed' && (
        <p className="place-line place-assumed" data-testid={`${name}-assumed`}>
          <Icon name="info" size={18} /><span className="flag" aria-hidden>{view.flag}</span>
          <span dir="auto"><T vars={{ place: place(view.name, view.country) }}>{'taken as {place}'}</T></span> <b className="mono" dir="ltr">{view.code}</b>
          <button type="button" className="button small" onClick={change}><T>Change</T></button>
        </p>
      )}
      {view.kind === 'uncertain' && (
        <div className="place-doubt" data-testid={`${name}-suggestions`} role="group" aria-label={tr('Which place is it?')}>
          <p className="place-line" style={{ margin: 0 }}><Icon name="alert" size={18} /><b><T>Which place do you mean?</T></b></p>
          {view.options.length === 0 ? <p className="muted small" style={{ margin: 0 }}><T>Nothing close was found. Search by name below.</T></p> : (
            <ul className="place-options">
              {view.options.map((o) => (
                <li key={o.code}>
                  <button type="button" className="button" data-testid="place-option" data-code={o.code} onClick={() => void choose(o.code, o.name, value.text)}>
                    <span className="flag" aria-hidden>{o.flag}</span><b className="mono" dir="ltr">{o.code}</b><span dir="auto">{place(o.name, o.country)}</span>
                    {o.closest && <span className="chip"><T>closest match</T></span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {note && <p className="status-line ok small" role="status" style={{ margin: 0 }}><Icon name="check" size={16} />{note}</p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}

      <button type="button" className="button field-toggle" aria-expanded={searching} onClick={() => setSearching(!searching)}><Icon name="search" size={16} /><T>Search for a place</T></button>
      {searching && (
        <div className="place-search" data-testid={`${name}-search`}>
          <div className="inline-form">
            <label className="field"><span><T>Place name</T></span>
              <input className="input" dir="auto" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }} /></label>
            <button type="button" className="button" onClick={() => void search()}><Icon name="search" /><T>Search</T></button>
          </div>
          {hits && (hits.length === 0 ? <p className="muted small" style={{ margin: 0 }}><T>No place found by that name.</T></p> : (
            <ul className="place-options">
              {hits.map((h) => (
                <li key={h.code}>
                  <button type="button" className="button" data-testid="place-hit" data-code={h.code} onClick={() => void choose(h.code, h.name)}>
                    <span className="flag" aria-hidden>{flagEmoji(h.country)}</span><b className="mono" dir="ltr">{h.code}</b><span dir="auto">{place(h.name, h.country)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      )}
    </div>
  );
}
