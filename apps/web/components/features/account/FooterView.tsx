'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, errorText, json } from '@/lib/client';
import { REMOVED_LABELS, SAMPLE_AR, SAMPLE_EN, previewDoc, type CleanReport, type FooterData, type FooterPreview } from '@/lib/footer';
import { Card, Icon, Segmented } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { QuoteTemplateCard } from './QuoteTemplateCard';

type Msg = { ok: boolean; text: string } | null;
const Line = ({ m, testId }: { m: Msg; testId?: string }) => m ? <p className={`status-line ${m.ok ? 'ok' : 'bad'}`} role={m.ok ? 'status' : 'alert'} style={{ margin: 0 }} data-testid={testId}><Icon name={m.ok ? 'check' : 'alert'} size={18} />{m.text}</p> : null;
const MIN_LINES = 5;

/**
 * "My footer" (decision 36): the person's own email footer. Three parts: the lines (or the HTML footer they already use), the logo, and a live preview of the mail in two layouts. Nothing is saved until
 * "Save"; the preview asks the server (POST /me/footer/preview) which cleans exactly as Save will. The page changes only THIS person's footer: there is no id in any call.
 */
export function FooterView({ initial }: { initial: FooterData }) {
  const tr = useTr();
  const router = useRouter();
  const [data, setData] = useState<FooterData>(initial);
  const [mode, setMode] = useState<'lines' | 'html'>(initial.mode);
  const [lines, setLines] = useState<string[]>(() => [...initial.lines, ...Array(Math.max(0, MIN_LINES - initial.lines.length)).fill('')]);
  const [html, setHtml] = useState(initial.html);
  // The HTML footer is shown as a chip (the file's name, or "Your HTML footer" when it is a saved or pasted one) with a cross, not as code: the live preview below is what the person checks.
  const [htmlName, setHtmlName] = useState<string | null>(null);
  const [htmlChip, setHtmlChip] = useState(!!initial.html.trim());
  // The logo is staged like the footer: a picture chosen, or the logo taken away, shows at once and is kept only when Save is pressed.
  const [pendingLogo, setPendingLogo] = useState<{ name: string; data: string; url: string } | null>(null);
  const [logoDropped, setLogoDropped] = useState(false);
  const [preview, setPreview] = useState<FooterPreview | null>(null);
  const [removed, setRemoved] = useState<CleanReport | null>(null);
  const [saveMsg, setSaveMsg] = useState<Msg>(null);
  const [logoMsg, setLogoMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const caps = data.caps;
  const typed = useMemo(() => lines.map((l) => l.trim()).filter(Boolean), [lines]);

  // the live preview: the server cleans and renders exactly what Save would keep (a short pause after typing)
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    const r = await apiFetch('/me/footer/preview', json('POST', { mode, lines: typed, html, ...(pendingLogo ? { logoData: pendingLogo.data } : logoDropped ? { dropLogo: true } : {}) }));
    if (n !== seq.current) return;
    if (!r.ok) {
      const text = await errorText(r);
      if (pendingLogo) { setPendingLogo(null); setLogoMsg({ ok: false, text }); return; }   // a picture the server cannot use is not kept on the page
      setPreview(null); setSaveMsg({ ok: false, text }); return;
    }
    const p = (await r.json()) as FooterPreview;
    setPreview(p);
    setRemoved(mode === 'html' ? p.report : null);
  }, [mode, typed, html, pendingLogo, logoDropped]);
  useEffect(() => { const t = setTimeout(() => { void refresh(); }, 350); return () => clearTimeout(t); }, [refresh, data.logo?.dataUrl]);
  const shownLogo = pendingLogo ? pendingLogo.url : logoDropped ? null : (preview?.logoDataUrl ?? data.logo?.dataUrl ?? null);

  const setLine = (i: number, v: string) => setLines((xs) => xs.map((x, k) => (k === i ? v : x)));
  const SAMPLE_HINT = [tr('Your name'), tr('Your role'), tr('Phone'), tr('Company name'), tr('Company details')];

  async function save() {
    setBusy(true); setSaveMsg(null); setLogoMsg(null);
    // an HTML footer with nothing in it is no HTML footer: the lines are kept as the footer
    const saveMode = mode === 'html' && !html.trim() ? 'lines' : mode;
    const r = await apiFetch('/me/footer', json('PUT', saveMode === 'html' ? { mode: saveMode, html } : { mode: saveMode, lines: typed }));
    if (!r.ok) { setBusy(false); return setSaveMsg({ ok: false, text: await errorText(r) }); }
    let b = (await r.json()) as FooterData & { changed: boolean; cleaned: { report: CleanReport; total: number } | null };
    let changed = b.changed;
    // then the logo the person staged (a picture chosen, or the logo taken away; a picture inside the HTML is already kept by the call above)
    if (pendingLogo || logoDropped) {
      const lr = await apiFetch('/me/footer/logo', pendingLogo ? json('POST', { name: pendingLogo.name.slice(0, 200), data: pendingLogo.data }) : json('DELETE'));
      if (!lr.ok) { setBusy(false); setData(b); return setLogoMsg({ ok: false, text: await errorText(lr) }); }
      b = { ...(await lr.json()) as FooterData, changed: true, cleaned: b.cleaned }; changed = true;
    }
    setBusy(false);
    setData(b); setPendingLogo(null); setLogoDropped(false);
    if (saveMode !== mode) setMode(saveMode);
    if (saveMode === 'html') { setHtml(b.html); setHtmlName(null); setHtmlChip(true); setRemoved(b.cleaned?.report ?? null); }
    setSaveMsg({ ok: true, text: changed ? tr('Saved') : tr('Nothing changed') });
    router.refresh();
  }

  async function pickLogo(file: File | undefined) {
    setLogoMsg(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) return setLogoMsg({ ok: false, text: tr('Only a PNG or JPEG picture can be used as the logo.') });
    if (file.size > caps.logoBytes) return setLogoMsg({ ok: false, text: tr('The logo is larger than 150 KB. Make it smaller, then add it again.') });
    const url = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onerror = () => rej(new Error('read')); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(file); }).catch(() => '');
    if (!url) return setLogoMsg({ ok: false, text: tr('That picture could not be read. Use a PNG or JPEG file.') });
    setPendingLogo({ name: file.name, data: url.replace(/^data:[^,]*,/, ''), url }); setLogoDropped(false); setSaveMsg(null);
  }
  function dropLogo() { setPendingLogo(null); setLogoDropped(true); setLogoMsg(null); setSaveMsg(null); }
  async function removeFooter() {
    setBusy(true); setSaveMsg(null); setConfirmRemove(false);
    const r = await apiFetch('/me/footer', json('DELETE'));
    setBusy(false);
    if (!r.ok) return setSaveMsg({ ok: false, text: await errorText(r) });
    const b = (await r.json()) as FooterData;
    setData(b); setMode('lines'); setLines(Array(MIN_LINES).fill('')); setHtml(''); setHtmlName(null); setHtmlChip(false); setPendingLogo(null); setLogoDropped(false); setRemoved(null);
    setSaveMsg({ ok: true, text: tr('Your footer was removed') });
    router.refresh();
  }
  async function pickHtmlFile(file: File | undefined) {
    if (!file) return;
    if (file.size > caps.htmlInputChars) return setSaveMsg({ ok: false, text: tr('That footer is too long to read. Paste a shorter one.') });
    setHtml(await file.text()); setHtmlName(file.name); setHtmlChip(true); setSaveMsg(null);
  }

  const frame = (dir: 'ltr' | 'rtl') => previewDoc({ dir, sample: dir === 'rtl' ? SAMPLE_AR : SAMPLE_EN, footerHtml: preview?.html ?? '' });
  const items = removed ? REMOVED_LABELS.filter((l) => Number(removed[l.key]) > 0) : [];

  return (
    <div className="stack" data-testid="footer-page">

      <Card as="section" className="section-card" aria-labelledby="f-what">
        <h2 id="f-what"><T>What your footer says</T></h2>
        <Segmented label={tr('How you write your footer')} value={mode} onChange={(v) => { setMode(v); setSaveMsg(null); }} testId="footer-mode"
          options={[{ value: 'lines', label: <T>Write the lines</T> }, { value: 'html', label: <T>Use my own HTML footer</T> }]} />
        {mode === 'lines' ? (
          <div className="form-stack" data-testid="footer-lines">
            <p className="hint-text" style={{ margin: 0 }}><T>One line in each box. Empty boxes are left out.</T></p>
            {lines.map((l, i) => (
              <div key={i} className="footer-line">
                <label className="field" style={{ flex: 1 }}>
                  <span><T vars={{ n: i + 1 }}>{'Line {n}'}</T></span>
                  <input className="input" dir="auto" value={l} maxLength={caps.lineChars} placeholder={i < SAMPLE_HINT.length ? SAMPLE_HINT[i] : tr('Another line')}
                    data-testid={`footer-line-${i}`} onChange={(e) => setLine(i, e.target.value)} />
                </label>
                {i >= MIN_LINES && <button type="button" className="button" onClick={() => setLines((xs) => xs.filter((_, k) => k !== i))} data-testid={`footer-line-remove-${i}`}><Icon name="x" size={16} /><T>Remove line</T></button>}
              </div>
            ))}
            {lines.length < caps.lines && <div><button type="button" className="button" onClick={() => setLines((xs) => [...xs, ''])} data-testid="footer-line-add"><Icon name="plus" size={16} /><T>Add a footer line</T></button></div>}
          </div>
        ) : (
          <div className="form-stack" data-testid="footer-html">
            <p className="hint-text" style={{ margin: 0 }}><T>Paste the HTML of the footer you already use, or choose a .html file. Spot cleans it: scripts, forms, pictures from the web and tracking are taken out, and a picture inside it becomes your logo.</T></p>
            {htmlChip ? (
              <div className="field"><span><T>Your HTML footer</T></span>
                <span className="chip-row" data-testid="footer-html-chip"><span className="chip-name" dir="auto">{htmlName ?? tr('Your HTML footer')}</span>
                  <button type="button" className="icon-button" aria-label={tr('Remove')} title={tr('Remove')} data-testid="footer-html-clear" onClick={() => { setHtml(''); setHtmlName(null); setHtmlChip(false); setSaveMsg(null); }}><Icon name="x" size={16} /></button></span>
              </div>
            ) : (<>
              <label className="field"><span><T>Your HTML footer</T></span>
                <textarea className="input" dir="ltr" rows={9} value={html} onChange={(e) => setHtml(e.target.value)} data-testid="footer-html-text" spellCheck={false} />
              </label>
              <label className="field"><span><T>Or choose a .html file</T></span>
                <input type="file" accept=".html,.htm,text/html" data-testid="footer-html-file" onChange={(e) => { void pickHtmlFile(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            </>)}
            <div data-testid="footer-removed" aria-live="polite">
              {removed && items.length === 0 && !removed.logoTaken && <p className="status-line ok" style={{ margin: 0 }}><Icon name="check" size={18} /><T>Nothing had to be removed.</T></p>}
              {removed && (items.length > 0 || removed.logoTaken) && (
                <div className="stack" style={{ gap: 6 }}>
                  <p className="field-label" style={{ margin: 0 }}><T>What was removed from your HTML</T></p>
                  <ul className="footer-removed-list">
                    {items.map((l) => <li key={l.key} data-testid={`removed-${l.key}`}><TD vars={{ n: Number(removed[l.key]) }}>{l.label}</TD></li>)}
                    {removed.logoTaken && <li data-testid="removed-logo-taken"><T>The picture inside your footer is now your logo.</T></li>}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="f-logo">
        <h2 id="f-logo"><T>Your logo</T></h2>
        <p className="hint-text" style={{ margin: 0 }}><T>A PNG or JPEG picture, up to 150 KB and 600 by 200 pixels. It travels inside your mail, never as a link.</T></p>
        {shownLogo && <p className="chip-row" style={{ margin: 0 }}><img src={shownLogo} alt={tr('Your logo')} style={{ maxInlineSize: 300, maxBlockSize: 100, blockSize: 'auto', border: '1px solid var(--hairline)', borderRadius: 6 }} data-testid="footer-logo-img" />
          <button type="button" className="icon-button" aria-label={tr('Remove the logo')} title={tr('Remove the logo')} onClick={dropLogo} disabled={busy} data-testid="footer-logo-remove"><Icon name="x" size={16} /></button></p>}
        <div className="save-row">
          <label className="button" style={{ cursor: 'pointer' }}><Icon name="plus" size={16} />{shownLogo ? <T>Change the logo</T> : <T>Add a logo</T>}
            <input type="file" accept="image/png,image/jpeg" hidden data-testid="footer-logo-input" disabled={busy} onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <Line m={logoMsg} testId="footer-logo-msg" />
        </div>
        {mode === 'html' && shownLogo && !preview?.usesLogo && <p className="hint-text" style={{ margin: 0 }}><T>Your HTML footer does not use the logo: it is shown only where your HTML has a picture.</T></p>}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="f-prev">
        <h2 id="f-prev"><T>What the reader gets</T></h2>
        <p className="hint-text" style={{ margin: 0 }}><T>Your footer under a sample message, in an English mail and in an Arabic one. Nothing is saved until you press Save.</T></p>
        <div className="footer-panes">
          <div data-testid="preview-en">
            <p className="field-label"><T>English mail (left to right)</T></p>
            <iframe title={tr('English mail (left to right)')} className="footer-frame" srcDoc={frame('ltr')} sandbox="allow-same-origin" referrerPolicy="no-referrer" data-testid="preview-frame-en" />
          </div>
          <div data-testid="preview-ar">
            <p className="field-label"><T>Arabic mail (right to left)</T></p>
            <iframe title={tr('Arabic mail (right to left)')} className="footer-frame" srcDoc={frame('rtl')} sandbox="allow-same-origin" referrerPolicy="no-referrer" data-testid="preview-frame-ar" />
          </div>
        </div>
        <div>
          <p className="field-label"><T>The plain-text part</T></p>
          <pre className="footer-text" dir="auto" data-testid="preview-text">{preview ? (preview.empty ? tr('No footer yet.') : preview.text) : ''}</pre>
        </div>
      </Card>

      <div className="save-row">
        <button type="button" className="button primary" onClick={save} disabled={busy} data-testid="footer-save"><T>Save</T></button>
        {!confirmRemove && <button type="button" className="button" onClick={() => setConfirmRemove(true)} disabled={busy || !data.exists} data-testid="footer-remove"><T>Remove footer</T></button>}
        {confirmRemove && <span className="save-row" data-testid="footer-remove-confirm"><span><T>Remove your whole footer?</T></span><button type="button" className="button" onClick={removeFooter} data-testid="footer-remove-yes"><T>Yes, remove it</T></button><button type="button" className="button" onClick={() => setConfirmRemove(false)}><T>No, keep it</T></button></span>}
        <Line m={saveMsg} testId="footer-save-msg" />
      </div>

      <QuoteTemplateCard />
    </div>
  );
}
