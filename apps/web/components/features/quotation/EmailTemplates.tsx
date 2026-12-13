'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { InfoTip } from '@/components/ui/Notice';
import { TEMPLATE_KIND_LABELS, type TemplateRow } from '@/lib/quotation';
import { Card, Icon, Latin } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';

const KINDS = ['quotation', 'customer_questions', 'customer_reminder', 'partner_request', 'partner_reminder', 'partner_followup'];

/** The company's wording per kind and language. Edit, preview with made-up data, or restore the built-in wording. Partner kinds can never carry the customer. */
export function EmailTemplates({ items }: { items: TemplateRow[] }) {
  const [kind, setKind] = useState('quotation');
  const [lang, setLang] = useState<'en' | 'ar'>('en');
  const row = items.find((i) => i.kind === kind && i.language === lang)!;
  const tr = useTr();
  const trd = useTrD();
  return (
    <Card as="section" className="section-card" aria-labelledby="et-h" data-testid="email-templates">
      <h2 id="et-h"><T>Wording of each email</T></h2>
      <div className="inline-form">
        <label className="field" style={{ maxInlineSize: 320 }}><span><T>Which email</T></span>
          <select className="input" name="templateKind" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="template-kind">
            {KINDS.map((k) => <option key={k} value={k}>{trd(TEMPLATE_KIND_LABELS[k]!)}</option>)}
          </select></label>
        <label className="field" style={{ maxInlineSize: 200 }}><span><T>Language</T></span>
          <select className="input" name="templateLang" value={lang} onChange={(e) => setLang(e.target.value as 'en' | 'ar')} data-testid="template-lang">
            <option value="en">{tr('English')}</option><option value="ar">{tr('Arabic')}</option>
          </select></label>
      </div>
      <ul className="tag-list" data-testid="template-status">
        {items.filter((i) => i.kind === kind).map((i) => <li key={i.language}><Latin>{i.language.toUpperCase()}</Latin>: {i.custom ? <T>your wording</T> : <T>built-in wording</T>}</li>)}
      </ul>
      <Editor key={`${row.kind}-${row.language}-${row.updatedAt ?? 'built-in'}`} row={row} />
    </Card>
  );
}

function Editor({ row }: { row: TemplateRow }) {
  const tr = useTr();
  const router = useRouter();
  const [subject, setSubject] = useState(row.subject);
  const [body, setBody] = useState(row.body);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<{ subject: string; body: string } | null>(null);
  const partner = row.kind.startsWith('partner_');
  const path = `/email-templates/${encodeURIComponent(row.kind)}/${row.language}`;
  const down = tr('The service is not answering. Try again in a moment.');
  const done = async (r: Response | null, ok: string) => {
    setBusy(false);
    if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : down });
    setMsg({ ok: true, text: ok }); router.refresh();
  };
  return (
    <div className="stack" data-testid="template-editor" data-kind={row.kind} data-lang={row.language}>
      <p className="muted small" style={{ margin: 0 }}><T>You can use:</T> <Latin>{row.placeholders.map((p) => `{{${p}}}`).join('  ')}</Latin>{partner && <> <InfoTip><T>A message to a partner can never use the customer’s name, contact or email: a partner never sees the customer.</T></InfoTip></>}</p>
      <label className="field"><span><T>Subject</T></span><input className="input" name="templateSubject" dir="auto" value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="template-subject" /></label>
      <label className="field"><span><T>Text</T></span><textarea className="input" name="templateBody" dir="auto" rows={12} value={body} onChange={(e) => setBody(e.target.value)} data-testid="template-body" /></label>
      <div className="row-wrap">
        <button type="button" className="button primary" disabled={busy} data-testid="template-save" onClick={async () => { setBusy(true); setMsg(null); await done(await apiFetch(path, json('PATCH', { subject, body })).catch(() => null), tr('Saved')); }}><T>Save</T></button>
        <button type="button" className="button" disabled={busy} data-testid="template-preview" onClick={async () => {
          setBusy(true); setMsg(null);
          const r = await apiFetch('/email-templates/preview', json('POST', { kind: row.kind, language: row.language, subject, body })).catch(() => null);
          setBusy(false);
          if (!r || !r.ok) return setMsg({ ok: false, text: r ? await errorText(r) : down });
          setPreview((await r.json()) as { subject: string; body: string });
        }}><Icon name="eye" /><T>Preview with sample data</T></button>
        <button type="button" className="button" disabled={busy || !row.custom} data-testid="template-restore" onClick={async () => { setBusy(true); setMsg(null); setPreview(null); await done(await apiFetch(path, { method: 'DELETE' }).catch(() => null), tr('The built-in wording is back.')); }}><Icon name="undo" /><T>Restore the built-in wording</T></button>
      </div>
      {msg && <p className={msg.ok ? 'muted' : 'form-error'} role={msg.ok ? 'status' : 'alert'} data-testid="template-msg">{msg.text}</p>}
      {preview && (
        <div className="note-box" data-testid="template-preview-box" dir={row.language === 'ar' ? 'rtl' : 'ltr'}>
          <div className="stack"><b dir="auto" data-testid="template-preview-subject">{preview.subject}</b><div style={{ whiteSpace: 'pre-wrap' }} dir="auto" data-testid="template-preview-body">{preview.body}</div></div>
        </div>
      )}
    </div>
  );
}
