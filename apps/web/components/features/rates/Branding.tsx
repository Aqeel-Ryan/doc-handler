'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export function Branding({ t, b }: { t: Record<string, string>; b: { brand_color: string | null; brand_name_ar: string | null; brand_contact: string | null; quote_terms_en: string | null; quote_terms_ar: string | null; has_logo: boolean } }) {
  const router = useRouter();
  const [f, setF] = useState({ brand_color: b.brand_color ?? '#0b5d66', brand_name_ar: b.brand_name_ar ?? '', brand_contact: b.brand_contact ?? '', quote_terms_en: b.quote_terms_en ?? '', quote_terms_ar: b.quote_terms_ar ?? '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card className="card-pad">
      <div className="form-stack" style={{ maxInlineSize: 640 }}>
        <label className="field"><span>{t.br_color}</span><input className="input" name="brand-color" type="color" value={f.brand_color} onChange={(e) => setF({ ...f, brand_color: e.target.value })} /></label>
        <label className="field"><span>{t.br_name_ar}</span><input className="input" name="brand-name-ar" dir="rtl" value={f.brand_name_ar} onChange={(e) => setF({ ...f, brand_name_ar: e.target.value })} /></label>
        <label className="field"><span>{t.br_contact}</span><input className="input" name="brand-contact" dir="auto" value={f.brand_contact} onChange={(e) => setF({ ...f, brand_contact: e.target.value })} /></label>
        <label className="field"><span>{t.br_terms_en}</span><textarea className="input" name="terms-en" rows={4} value={f.quote_terms_en} onChange={(e) => setF({ ...f, quote_terms_en: e.target.value })} /></label>
        <label className="field"><span>{t.br_terms_ar}</span><textarea className="input" name="terms-ar" dir="rtl" rows={4} value={f.quote_terms_ar} onChange={(e) => setF({ ...f, quote_terms_ar: e.target.value })} /></label>
        <div className="actions"><button className="button primary" data-testid="save-branding" onClick={async () => {
          setErr(null); setMsg(null);
          const r = await apiFetch('/settings/branding', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...f, brand_name_ar: f.brand_name_ar || null, brand_contact: f.brand_contact || null, quote_terms_en: f.quote_terms_en || null, quote_terms_ar: f.quote_terms_ar || null }) });
          if (!r.ok) return setErr(await errorText(r));
          setMsg(t.br_saved!); router.refresh();
        }}>{t.br_save}</button></div>
        <label className="field"><span>{t.br_logo} {b.has_logo ? `· ${t.br_logo_set}` : ''}</span><input className="input" data-testid="logo-file" type="file" accept="image/png,image/jpeg" onChange={async (e) => {
          const file = e.target.files?.[0]; if (!file) return;
          setErr(null); const form = new FormData(); form.set('file', file);
          const r = await apiFetch('/settings/branding/logo', { method: 'POST', body: form });
          if (!r.ok) return setErr(await errorText(r));
          setMsg(t.br_saved!); router.refresh();
        }} /></label>
        {msg && <p role="status" data-testid="branding-message">{msg}</p>}{err && <p className="form-error" role="alert">{err}</p>}
      </div>
    </Card>
  );
}
