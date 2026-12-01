'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

export interface NoticeState { telegram: boolean; email: boolean; kinds: string[]; lang: 'en' | 'ar'; digest: boolean; digestHour: number; telegramLinked: boolean; emailVerified: boolean; kinds_available: string[]; email_to: string | null }

export function NoticePrefs({ s, t }: { s: NoticeState; t: Record<string, string> }) {
  const router = useRouter();
  const [v, setV] = useState({ telegram: s.telegram, email: s.email, kinds: s.kinds, lang: s.lang, digest: s.digest, digest_hour: s.digestHour });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toggleKind = (k: string) => setV({ ...v, kinds: v.kinds.includes(k) ? v.kinds.filter((x) => x !== k) : [...v.kinds, k] });
  return (
    <div data-testid="notice-prefs">
      <p className="small muted" dir="auto">{t.np_intro}</p>
      <label className="check"><input type="checkbox" name="notice-telegram" checked={v.telegram} disabled={!s.telegramLinked} onChange={(e) => setV({ ...v, telegram: e.target.checked })} /> {t.np_telegram} {!s.telegramLinked && <span className="small muted">({t.np_telegram_off})</span>}</label>
      <label className="check"><input type="checkbox" name="notice-email" checked={v.email} disabled={!s.emailVerified} onChange={(e) => setV({ ...v, email: e.target.checked })} /> {t.np_email}{s.email_to ? ` (${s.email_to})` : ''} {!s.emailVerified && <span className="small muted">({t.np_email_off})</span>}</label>
      <fieldset style={{ border: 0, padding: 0, margin: '8px 0' }}><legend className="small"><b>{t.np_kinds}</b></legend>
        {s.kinds_available.map((k) => <label className="check" key={k}><input type="checkbox" name={`notice-kind-${k}`} checked={v.kinds.includes(k)} onChange={() => toggleKind(k)} /> {t[`np_k_${k}`] ?? k}</label>)}
      </fieldset>
      <label className="field"><span>{t.np_lang}</span><select className="input" name="notice-lang" value={v.lang} onChange={(e) => setV({ ...v, lang: e.target.value as 'en' | 'ar' })}><option value="en"><T>English</T></option><option value="ar"><T>العربية</T></option></select></label>
      <label className="check"><input type="checkbox" name="notice-digest" checked={v.digest} onChange={(e) => setV({ ...v, digest: e.target.checked })} /> {t.np_digest} {t.np_digest_hour}
        <select className="input" name="notice-digest-hour" value={v.digest_hour} onChange={(e) => setV({ ...v, digest_hour: Number(e.target.value) })} style={{ inlineSize: 80, marginInlineStart: 6 }}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></label>
      <div className="actions" style={{ marginBlockStart: 10 }}>
        <button className="button primary" data-testid="save-notices" onClick={async () => {
          setErr(null); setMsg(null);
          const r = await apiFetch('/account/notices', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) });
          if (!r.ok) return setErr(await errorText(r));
          setMsg(t.np_saved!); router.refresh();
        }}>{t.np_save}</button>
      </div>
      {msg && <p role="status" data-testid="notices-saved">{msg}</p>}{err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
